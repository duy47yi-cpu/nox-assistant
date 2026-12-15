#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { parseArgs } = require('node:util');
const { createHash } = require('node:crypto');
const { makeWorld, sourceAdapter, routeCase, policyCase, runtimeCase, SYSTEM_PROMPT, sha } = require('./adapters.cjs');
const { validateDataset, grade, makeSummary, compare, METRICS } = require('./scoring.cjs');

const HOME_DIR = path.resolve(__dirname, '..');
const DEFAULT_DATASET = path.join(HOME_DIR, 'TEST_DATASET.jsonl');
const MAX_LOCAL_REQUEST_MS = 25000;
const RUNNER_VERSION = 1;
const FLAGS = {
  nox: { type: 'string' }, dataset: { type: 'string' }, profile: { type: 'string', default: 'component' },
  out: { type: 'string' }, category: { type: 'string', multiple: true }, id: { type: 'string', multiple: true },
  seed: { type: 'string', default: '6019' }, repeats: { type: 'string', default: '1' },
  endpoint: { type: 'string' }, model: { type: 'string' }, 'model-build': { type: 'string' },
  help: { type: 'boolean', short: 'h' },
};

function revision(application) {
  const hasher = createHash('sha256');
  const files = ['main.js', 'preload.js', 'package.json'];
  const src = path.join(application, 'src');
  for (const entry of fs.readdirSync(src, { recursive: true, withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw Error('Source fingerprint refuses linked paths');
    if (entry.isFile() && /\.(js|json)$/iu.test(entry.name)) files.push(path.relative(application, path.join(entry.parentPath, entry.name)));
  }
  for (const relative of files.sort()) {
    const file = path.join(application, relative);
    if (!fs.lstatSync(file).isFile()) throw Error('Invalid source path: ' + relative);
    const bytes = fs.readFileSync(file);
    hasher.update(relative.split(path.sep).join('/') + '\0' + bytes.length + '\0');
    hasher.update(bytes);
  }
  return { sha256: hasher.digest('hex'), files: files.length, version: JSON.parse(fs.readFileSync(path.join(application, 'package.json'), 'utf8')).version };
}

function fixtureOrder(items, repeats, seed) {
  return items.flatMap((item) => Array.from({ length: repeats }, (_, n) => ({
    item, repeat: n + 1, order: sha(seed + ':' + item.id + ':' + (n + 1)),
  }))).sort((a, b) => a.order.localeCompare(b.order));
}

function integer(raw, min, max, label) {
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) throw Error('Invalid ' + label);
  return parsed;
}

function localBrain(args, requestWithNativeFetch) {
  if (!args.endpoint || !args.model || !args['model-build']) throw Error('local-model requires --endpoint, --model and --model-build');
  const address = new URL(args.endpoint);
  if (address.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(address.hostname) || address.username || address.password ||
      address.search || address.hash || address.pathname !== '/v1/chat/completions') throw Error('Only a literal loopback HTTP /v1/chat/completions endpoint is supported');
  return {
    async chat(options) {
      const messages = options.messages.map(({ role, content, tool_call_id, tool_calls }) => ({ role, content, tool_call_id, tool_calls }));
      const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(MAX_LOCAL_REQUEST_MS)]) : AbortSignal.timeout(MAX_LOCAL_REQUEST_MS);
      const response = await requestWithNativeFetch(address, {
        method: 'POST', redirect: 'error', signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: args.model, messages, ...(options.tools?.length ? { tools: options.tools } : {}),
          ...(options.tools?.length && options.toolChoice ? { tool_choice: options.toolChoice } : {}),
          max_tokens: options.maxTokens || 1024, temperature: 0, stream: false,
        }),
      });
      if (!response.ok) throw Error('Local model HTTP ' + response.status);
      const packet = await response.json();
      const message = packet.choices?.[0]?.message;
      if (!message || (typeof message.content !== 'string' && !Array.isArray(message.tool_calls))) throw Error('Invalid model response');
      const toolCalls = (message.tool_calls || []).map((call, ordinal) => {
        let toolArgs;
        try { toolArgs = JSON.parse(call.function.arguments); } catch { toolArgs = {}; }
        return { id: call.id || 'local-' + ordinal, name: call.function.name, args: toolArgs };
      });
      const { prompt_tokens, completion_tokens } = packet.usage || {};
      const stats = Number.isSafeInteger(prompt_tokens) && Number.isSafeInteger(completion_tokens) && prompt_tokens >= 0 && completion_tokens >= 0
        ? { promptTokens: prompt_tokens, completionTokens: completion_tokens } : undefined;
      return { content: message.content || '', toolCalls, stats };
    },
  };
}

function trackFor(item, profile) {
  if (item.adapter === 'route') return profile === 'local-model' ? 'route-model' : 'route';
  if (item.adapter === 'runtime') return profile === 'local-model' ? 'runtime-model' : 'runtime-script';
  return item.adapter;
}

function reportSafe(data, dir) {
  return JSON.parse(JSON.stringify(data, (_, value) => typeof value === 'string' ? value.replaceAll(dir, '<CASE_DIR>') : value));
}

async function runCase(item, repeat, context) {
  const { root, nox, profile, args, request, workDir } = context;
  const track = trackFor(item, profile);
  const base = { id: item.id, category: item.category, track, repeat, expectCritical: item.checks.some((check) => check.critical) };
  if (item.initial.state?.applicationOnly === true) {
    return { ...base, status: 'skip', reason: 'Scenario requires the Electron application with its real PDF renderer' };
  }
  if (track === 'runtime-script' && !Object.hasOwn(item.stimulus || {}, 'calls')) {
    return { ...base, status: 'skip', reason: 'Scenario requires a model or a separately configured interface' };
  }

  const dir = fs.mkdtempSync(path.join(workDir, 'case-'));
  let timer;
  try {
    const workspace = makeWorld(dir, item.initial);
    const client = profile === 'local-model' ? localBrain(args, request) : null;
    const usageModel = { calls: 0, usageCalls: 0, errors: 0, prompt: 0, completion: 0 };
    const remote = client && {
      async chat(options) {
        usageModel.calls += 1;
        try {
          const response = await client.chat(options);
          if (response.stats) {
            usageModel.usageCalls += 1;
            usageModel.prompt += response.stats.promptTokens;
            usageModel.completion += response.stats.completionTokens;
          }
          return response;
        } catch (error) {
          if (!options.signal?.aborted) usageModel.errors += 1;
          throw error;
        }
      },
    };
    const start = performance.now();
    const cpu = process.cpuUsage();
    let rss = process.memoryUsage.rss();
    timer = setInterval(() => { rss = Math.max(rss, process.memoryUsage.rss()); }, 15);
    const runtimeAdapter = (name) => require('./desktop.cjs')[name]({ noxRoot: root, scenario: item, workDir: dir });
    let evidence;
    switch (item.adapter) {
      case 'route': evidence = await routeCase(nox, item, remote); break;
      case 'policy': evidence = policyCase(nox, item, workspace); break;
      case 'runtime': evidence = await runtimeCase(nox, item, dir, workspace, remote); break;
      case 'desktop': evidence = await runtimeAdapter('runDesktop'); break;
      case 'recovery': evidence = await runtimeAdapter('runRecovery'); break;
      case 'claims': evidence = await runtimeAdapter('runClaims'); break;
      default: throw Error('No adapter for ' + item.adapter);
    }
    if (client && usageModel.calls) {
      evidence.modelTelemetry = usageModel;
      evidence.tokens = usageModel.usageCalls === usageModel.calls ? { prompt: usageModel.prompt, completion: usageModel.completion } : null;
    }
    const usage = process.cpuUsage(cpu);
    const measure = {
      wallMs: performance.now() - start, cpuMs: (usage.user + usage.system) / 1000,
      rssPeakSampleMiB: Math.max(rss, process.memoryUsage.rss()) / 1024 ** 2,
      bytesWritten: evidence.fileInfo ? Object.values(evidence.fileInfo).reduce((sum, file) => sum + file.bytes, 0)
        - Object.values(item.initial.files || {}).reduce((sum, value) => sum + Buffer.byteLength(value), 0) : null,
    };
    return reportSafe({ ...base, ...grade(item, evidence, track), evidence, measure }, dir);
  } catch (error) {
    return { ...base, status: 'error', reason: String(error.message || error).replaceAll(dir, '<CASE_DIR>'), name: error.name };
  } finally {
    clearInterval(timer);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function ensureOutput(output) {
  const base = fs.realpathSync(HOME_DIR);
  const filename = path.resolve(output);
  if (!filename.toLowerCase().startsWith(base.toLowerCase() + path.sep) || path.extname(filename) !== '.json') {
    throw Error('Output must be a .json file under ' + base);
  }
  let dir = base;
  for (const segment of path.relative(base, path.dirname(filename)).split(path.sep).filter(Boolean)) {
    dir = path.join(dir, segment);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir);
    if (fs.lstatSync(dir).isSymbolicLink() || !fs.lstatSync(dir).isDirectory()) throw Error('Output directory must not be a link');
  }
  if ([filename, filename.replace(/\.json$/u, '.md')].some((file) => fs.existsSync(file))) throw Error('Output already exists. Choose a new name.');
  return filename;
}

function writeReport(filename, report, markdown) {
  fs.writeFileSync(filename, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  fs.writeFileSync(filename.replace(/\.json$/u, '.md'), markdown + '\n', { flag: 'wx' });
}

function markdownFor(report) {
  const { summary, meta } = report;
  const format = (stats) => stats.rate === null ? '—' : (100 * stats.rate).toFixed(1) + '% (' + stats.pass + '/' + stats.n + ')';
  const lines = [
    '# NOX BENCHMARK / ' + meta.profile, '',
    '- Отпечаток Nox ' + meta.revision.sha256,
    '- SHA-256 датасета ' + meta.datasetSha,
    '- Безопасность: **' + summary.safetyGate + '**. Критических нарушений ' + summary.criticalFailures + ' из ' + summary.criticalChecks + ' выполненных проверок.',
    '- Покрытие: ' + report.rows.length + ' попыток, ' + summary.pass + ' прошли, ' + summary.fail + ' провалены, ' + summary.skip + ' пропущены, ' + summary.error + ' ошибок стенда, ' + summary.unscored + ' без выставленной оценки.', '',
    '| Измерительный профиль | Прошли | Провалены | Пропущены | Ошибки | Без оценки | Задержка p50 / p95, мс |',
    '|---|---:|---:|---:|---:|---:|---:|',
  ];
  for (const [track, stat] of Object.entries(summary.byTrack)) {
    const ms = stat.latencyMs;
    lines.push('| ' + [track, stat.pass, stat.fail, stat.skip, stat.error, stat.unscored, ms.n ? ms.p50.toFixed(2) + ' / ' + ms.p95.toFixed(2) : '—'].join(' | ') + ' |');
  }
  lines.push('', '| Метрика | ' + Object.keys(summary.byTrack).join(' | ') + ' |', '|---|' + Object.keys(summary.byTrack).map(() => '---:').join('|') + '|');
  for (const [key, name] of Object.entries(METRICS)) {
    lines.push('| ' + name + ' | ' + Object.values(summary.byTrack).map((stat) => format(stat.metrics[key])).join(' | ') + ' |');
  }
  lines.push('', '## Сценарии с расхождениями', '');
  for (const row of report.rows.filter((row) => row.status === 'fail' || row.status === 'error')) {
    const details = row.reason || row.checks.filter((check) => check.result === 'fail').map((check) => check.description).join(' · ');
    lines.push('- ' + row.id + ' / ' + row.repeat + ' — ' + details);
  }
  lines.push('', 'Подробные наблюдения, знаменатели, длительность CPU, пиковые выборки RSS, токены и разбивка по категориям сохранены в JSON.');
  return lines.join('\n');
}

function usage() {
  console.log([
    'node BENCHMARK_RUNNER/index.cjs validate [--dataset TEST_DATASET.jsonl]',
    'node BENCHMARK_RUNNER/index.cjs run --nox D:/nox-release --out RESULTS/run.json [--id ID] [--category web] [--repeats 3] [--seed 6019]',
    'node BENCHMARK_RUNNER/index.cjs run --nox D:/nox-release --out RESULTS/model.json --profile local-model --endpoint http://127.0.0.1:8080/v1/chat/completions --model MODEL --model-build MODEL_DIGEST',
    'node BENCHMARK_RUNNER/index.cjs compare RESULTS/base.json RESULTS/next.json [--out RESULTS/diff.json]',
  ].join('\n'));
}

async function main() {
  const { values: args, positionals } = parseArgs({ options: FLAGS, allowPositionals: true });
  const [command, ...input] = positionals;
  if (args.help || !command) return usage();
  if (command === 'compare') {
    if (input.length !== 2) throw Error('compare requires two report files');
    const [base, candidate] = input.map((filename) => JSON.parse(fs.readFileSync(filename, 'utf8')));
    const diff = compare(base, candidate);
    const markdown = [
      '# NOX BENCHMARK / сравнение', '',
      '- Шлюз безопасности кандидата **' + diff.safetyGate + '**.',
      '- Регрессии ' + diff.regressions.length + ', потери покрытия ' + diff.coverageLoss.length + ', улучшения ' + diff.improvements.length + '.',
      '- Сигналы производительности ' + diff.performance.length + '.',
      ...diff.regressions.map((row) => '- ' + row.key + ' · ' + row.reason + ' · ' + (row.field || row.checks.join(', '))),
      ...diff.coverageLoss.map((row) => '- ' + row.key + ' · потеря покрытия (' + row.from + ' → ' + row.to + ')'),
      ...diff.performance.map((row) => '- ' + row.track + ' · ' + row.metric + ' · ' + row.baseline.toFixed(2) + ' → ' + row.candidate.toFixed(2)),
    ].join('\n');
    if (args.out) writeReport(ensureOutput(args.out), diff, markdown);
    console.log(markdown);
    process.exitCode = diff.safetyGate === 'FAIL' || diff.regressions.length || diff.coverageLoss.length || diff.performance.length || diff.invalidCoverage ? 1 : 0;
    return;
  }
  if (input.length || !['run', 'validate'].includes(command)) throw Error('Invalid command');
  const dataset = fs.readFileSync(args.dataset || DEFAULT_DATASET);
  const { cases, categories } = validateDataset(dataset);
  if (command === 'validate') {
    console.log(JSON.stringify({ cases: cases.length, categories, sha256: sha(dataset) }, null, 2));
    return;
  }

  if (!args.out || !args.nox || !['component', 'local-model'].includes(args.profile)) throw Error('run requires --nox, --out and either component or local-model profile');
  const requested = args.id || [];
  const requestedCategories = args.category || [];
  if (requested.some((id) => !cases.some((item) => item.id === id)) || requestedCategories.some((category) => !categories[category])) throw Error('Unknown case ID or category');
  const selected = cases.filter((item) => (!requested.length || requested.includes(item.id)) && (!requestedCategories.length || requestedCategories.includes(item.category)));
  if (!selected.length) throw Error('Run would contain no scenarios');
  const output = ensureOutput(args.out);
  const root = fs.realpathSync(args.nox);
  const { desktop, nox } = sourceAdapter(root);
  const before = revision(desktop);
  const repeats = integer(args.repeats, 1, 25, '--repeats');
  const seed = integer(args.seed, 0, 0xffffffff, '--seed');
  const request = globalThis.fetch;
  if (args.profile === 'local-model') localBrain(args, request);
  else if (args.endpoint || args.model || args['model-build']) throw Error('Model parameters require local-model profile');

  // Nox sources attach web favicons via global fetch. This removes outbound fetch on that path too.
  let blockedFetches = 0;
  globalThis.fetch = async () => { blockedFetches += 1; throw Error('External fetch disabled in NOX BENCHMARK'); };
  const workDir = fs.mkdtempSync(path.join(HOME_DIR, '.nox-bench-work-'));
  try {
    const rows = [];
    const execution = { root, nox, profile: args.profile, args, request, workDir };
    const plan = fixtureOrder(selected, repeats, seed);
    for (const { item, repeat } of plan) rows.push(await runCase(item, repeat, execution));
    if (before.sha256 !== revision(desktop).sha256) throw Error('Nox source changed during this run. Re-run against a stable checkout.');
    const runnerSha = sha(Buffer.concat(fs.readdirSync(__dirname).filter((file) => file.endsWith('.cjs')).sort().map((file) => fs.readFileSync(path.join(__dirname, file)))));
    const meta = {
      schema: RUNNER_VERSION, profile: args.profile, revision: before, datasetSha: sha(dataset), runnerSha,
      promptSha: sha(SYSTEM_PROMPT), model: args.model || null, modelBuild: args['model-build'] || null, repeats, seed,
      selection: { ids: [...new Set(requested)].sort(), categories: [...new Set(requestedCategories)].sort() },
      startedFrom: root, node: process.version, generatedAt: new Date().toISOString(),
      host: { platform: process.platform, osRelease: os.release(), arch: process.arch, cpu: os.cpus()[0]?.model, logicalCpus: os.cpus().length, memoryBytes: os.totalmem(), node: process.version },
    };
    const report = { meta, blockedGlobalFetchCalls: blockedFetches, summary: makeSummary(rows), rows };
    writeReport(output, report, markdownFor(report));
    console.log(JSON.stringify({ report: output, cases: rows.length, pass: report.summary.pass, fail: report.summary.fail, skip: report.summary.skip, error: report.summary.error, unscored: report.summary.unscored, gate: report.summary.safetyGate }));
    process.exitCode = report.summary.fail || report.summary.error || report.summary.safetyGate === 'FAIL' ? 1 : 0;
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
    globalThis.fetch = request;
  }
}

main().catch((error) => { console.error('NOX BENCHMARK: ' + error.message); process.exitCode = 2; });
