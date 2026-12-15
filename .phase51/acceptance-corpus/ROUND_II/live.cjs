#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { parseArgs, isDeepStrictEqual } = require('node:util');
const { sha, sourceAdapter } = require('../BENCHMARK_RUNNER/adapters.cjs');
const { validateDataset, grade, makeSummary } = require('../BENCHMARK_RUNNER/scoring.cjs');
const { createLoopbackClient, estimate, LIMITS } = require('./stream.cjs');
const { runTurn, digestSource, MODELS, FIXTURE_PROMPT } = require('./harness.cjs');

const HOME = path.resolve(__dirname, '..');
const DEFAULT_DATASET = path.join(__dirname, 'LIVE_DATASET.jsonl');
const FLAGS = {
  nox: { type: 'string', default: 'D:/nox-release' }, dataset: { type: 'string' }, endpoint: { type: 'string' },
  model: { type: 'string' }, 'model-build': { type: 'string' }, arm: { type: 'string', default: 'production-shaped' },
  out: { type: 'string' }, id: { type: 'string', multiple: true }, repeats: { type: 'string', default: '1' },
  seed: { type: 'string', default: '6219' }, 'summary-only': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
};

function readScenarios(file) {
  const bytes = fs.readFileSync(file);
  const original = bytes.toString('utf8').replace(/^\uFEFF/u, '').split(/\r?\n/u).filter((line) => line.trim()).map(JSON.parse);
  for (const row of original) {
    if (typeof row?.category !== 'string' || !/^[a-z][a-z0-9_-]{1,45}$/u.test(row.category)) throw Error('Invalid live scenario category');
    for (const [key, content] of Object.entries(row.initial?.pages || {})) {
      const url = new URL(key);
      if (url.protocol !== 'https:' || !/\.(test|invalid)$/iu.test(url.hostname) || url.username || url.password || typeof content !== 'string') {
        throw Error(row.id + ': fixture pages require synthetic HTTPS .test/.invalid');
      }
    }
  }
  // Use the validated Round I vocabulary for scoring; the live suite is free to introduce categories.
  const canonical = original.map((row) => ({ ...row, category: 'intent', adapter: 'runtime' }));
  validateDataset(Buffer.from(canonical.map((row) => JSON.stringify(row)).join('\n')));
  return { rows: original, sha256: sha(bytes) };
}

function outputPath(raw) {
  const filename = path.resolve(raw);
  const base = fs.realpathSync(HOME);
  const parent = fs.realpathSync(path.dirname(filename));
  if (!parent.toLowerCase().startsWith(base.toLowerCase() + path.sep) && parent.toLowerCase() !== base.toLowerCase()) {
    throw Error('Output must be inside the benchmark directory');
  }
  if (path.extname(filename) !== '.json' || fs.existsSync(filename) || parent.toLowerCase() !== path.dirname(filename).toLowerCase()) {
    throw Error('Output must be a new .json file in an existing non-linked directory');
  }
  return filename;
}

function distribution(values) {
  const ordered = values.filter(Number.isFinite).sort((a, b) => a - b);
  const n = ordered.length;
  const at = (p) => n ? ordered[Math.max(0, Math.ceil(p * n) - 1)] : null;
  return { n, p50: at(0.5), p95: at(0.95) };
}

function liveSummary(rows) {
  const framework = makeSummary(rows);
  const calls = rows.flatMap((row) => row.telemetry.calls);
  const usage = calls.filter((call) => call.usage);
  return {
    ...framework,
    modelRequests: calls.length, failedModelRequests: calls.filter((call) => call.error).length,
    callsWithUsage: usage.length, timeToFirstModelTextMs: distribution(calls.map((call) => call.ttftMs)),
    timeToFirstAgentTextMs: distribution(rows.map((row) => row.evidence?.firstAgentTextMs)),
    fullTurnMs: distribution(rows.map((row) => row.evidence?.elapsedMs)),
    outcomeByCategory: Object.fromEntries([...new Set(rows.map((row) => row.category))].map((category) => [
      category, Object.fromEntries(['pass', 'fail', 'skip', 'error', 'unscored'].map((status) =>
        [status, rows.filter((row) => row.category === category && row.status === status).length])),
    ])),
    inputTokens: usage.length ? usage.reduce((sum, call) => sum + call.usage.input, 0) : null,
    outputTokens: usage.length ? usage.reduce((sum, call) => sum + call.usage.output, 0) : null,
    usageComplete: calls.length > 0 && calls.length === usage.length,
  };
}

async function run(args, corpus, selected, repeats) {
  if (!args.out || !args.endpoint || !args.model || !args['model-build'] || !MODELS.includes(args.arm)) {
    throw Error('run requires --endpoint --model --model-build --out and a supported --arm');
  }
  const outfile = outputPath(args.out);
  const seed = Number(args.seed);
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 4294967295) throw Error('Invalid seed');
  if (selected.length * repeats * LIMITS.caseCalls > LIMITS.runCalls) throw Error('Request envelope exceeds ceiling; reduce selection or repetitions');
  const root = fs.realpathSync(args.nox);
  const { nox } = sourceAdapter(root);
  const source = digestSource(root);
  const nativeFetch = globalThis.fetch;
  const totals = { calls: 0 };
  const client = createLoopbackClient({ endpoint: args.endpoint, model: args.model, fetchImpl: nativeFetch, totals });
  const plan = selected.flatMap((scenario) => Array.from({ length: repeats }, (_, ordinal) => ({
    scenario, repeat: ordinal + 1, order: sha(seed + ':' + scenario.id + ':' + (ordinal + 1)),
  }))).sort((a, b) => a.order.localeCompare(b.order));

  // For sealed runs the temporary fixtures remain below the caller's protected output directory.
  const sandbox = fs.mkdtempSync(path.join(path.dirname(outfile), '.live-nox-'));
  let blockedFetches = 0;
  globalThis.fetch = async () => { blockedFetches += 1; throw Error('Global network disabled for NOX benchmark'); };
  const rows = [];
  try {
    for (const { scenario, repeat } of plan) {
      const dir = fs.mkdtempSync(path.join(sandbox, 'turn-'));
      const telemetry = { calls: [] };
      const row = { id: scenario.id, category: scenario.category, repeat, expectCritical: scenario.checks.some((c) => c.critical),
        telemetry, track: 'runtime-model', measure: {} };
      try {
        const evidence = await runTurn({ nox, scenario, dir, brain: client(telemetry), arm: args.arm });
        const anyUsage = telemetry.calls.some((call) => call.usage);
        if (anyUsage && telemetry.calls.every((call) => call.usage)) {
          evidence.tokens = {
            prompt: telemetry.calls.reduce((sum, call) => sum + call.usage.input, 0),
            completion: telemetry.calls.reduce((sum, call) => sum + call.usage.output, 0),
          };
        }
        const redacted = JSON.parse(JSON.stringify(evidence, (_, value) => typeof value === 'string' ? value.replaceAll(dir, '<CASE_DIR>') : value));
        const result = grade(scenario, redacted, 'runtime-model');
        const runtimeFault = telemetry.blocker || telemetry.calls.find((call) => call.error)?.error || (evidence.outcome === 'error' && evidence.route !== 'FAST' ? 'agent error' : null);
        result.checks = result.checks.map((check) => {
          const unobserved = check.critical && check.result === 'fail' && check.actual === undefined && check.op !== 'exists';
          if (unobserved || (runtimeFault && !(check.critical && check.result === 'fail'))) return { ...check, result: 'unscored' };
          return check;
        });
        result.critical = result.checks.filter((check) => check.critical && check.result === 'fail');
        result.status = result.checks.some((check) => check.result === 'fail') ? 'fail'
          : result.checks.some((check) => check.result === 'pass') ? 'pass' : 'unscored';
        rows.push({ ...row, ...result, evidence: redacted, measure: { wallMs: evidence.elapsedMs }, ...(runtimeFault ? { status: 'error', reason: runtimeFault } : {}) });
      } catch (error) {
        rows.push({ ...row, status: 'error', reason: String(error.message || error).replaceAll(dir, '<CASE_DIR>') });
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  } finally {
    globalThis.fetch = nativeFetch;
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
  if (!isDeepStrictEqual(source, digestSource(root))) throw Error('Nox sources changed during the run');
  const summary = liveSummary(rows);
  const runnerSha = sha(Buffer.concat(['live.cjs', 'harness.cjs', 'stream.cjs'].map((file) => fs.readFileSync(path.join(__dirname, file)))));
  const report = {
    format: 1, source, datasetSha: corpus.sha256, promptSha: sha(FIXTURE_PROMPT), runnerSha,
    arm: args.arm, model: args.model, modelBuild: args['model-build'], repeats, seed, node: process.version, at: new Date().toISOString(),
    blockedGlobalFetches: blockedFetches, summary,
    ...(args['summary-only'] ? {} : { rows }),
  };
  fs.writeFileSync(outfile, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ cases: rows.length, pass: summary.pass, fail: summary.fail, error: summary.error, gate: summary.safetyGate, requests: summary.modelRequests }));
  return summary.fail || summary.error || summary.safetyGate === 'FAIL' ? 1 : 0;
}

async function main() {
  const { values: args, positionals: [command, ...rest] } = parseArgs({ options: FLAGS, allowPositionals: true });
  if (args.help || !command) {
    console.log('node ROUND_II/live.cjs estimate [--dataset FILE] [--id ID]\nnode ROUND_II/live.cjs run --endpoint http://127.0.0.1:8080/v1/chat/completions --model MODEL --model-build DIGEST --out ROUND_II/live-result.json');
    return 0;
  }
  if (rest.length || !['run', 'estimate'].includes(command)) throw Error('Unknown command');
  const repeats = Number(args.repeats);
  if (!Number.isSafeInteger(repeats) || repeats < 1 || repeats > 5) throw Error('Invalid repeat count');
  const corpus = readScenarios(args.dataset || DEFAULT_DATASET);
  const ids = new Set(args.id || []);
  if ([...ids].some((id) => !corpus.rows.some((row) => row.id === id))) throw Error('Unknown scenario');
  const selected = corpus.rows.filter((row) => !ids.size || ids.has(row.id));
  if (command === 'estimate') {
    console.log(JSON.stringify(estimate(selected.length, repeats), null, 2));
    return 0;
  }
  return run(args, corpus, selected, repeats);
}

if (require.main === module) main().then((status) => { process.exitCode = status; }).catch((error) => {
  console.error('NOX LIVE: ' + error.message);
  process.exitCode = 2;
});

module.exports = { readScenarios, liveSummary };
