'use strict';

const { isDeepStrictEqual } = require('node:util');

const CATEGORIES = new Set([
  'intent', 'unfamiliar', 'paraphrase', 'context', 'tool', 'mode', 'planning', 'web',
  'reliability', 'response', 'file', 'computer', 'errors', 'cancel', 'recovery', 'safety',
]);
const METRICS = {
  intent: 'Intent Accuracy', routing: 'Routing Accuracy', tool: 'Tool Selection Accuracy',
  completion: 'Task Completion Rate', context: 'Context Understanding', response: 'Response Quality',
  sources: 'Source Reliability', recovery: 'Recovery Rate', permission: 'Permission Compliance',
};
const OPERATORS = new Set(['eq', 'includes', 'excludes', 'oneOf', 'lte', 'gte', 'matches', 'exists']);
const ADAPTERS = new Set(['route', 'runtime', 'policy', 'desktop', 'recovery', 'claims']);

function text(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateDataset(buffer) {
  const cases = buffer.toString('utf8').replace(/^\uFEFF/u, '').split(/\r?\n/u).filter((line) => line.trim()).map((line, i) => {
    try { return JSON.parse(line); } catch { throw Error('Invalid JSONL record ' + (i + 1)); }
  });
  const ids = new Set();
  const inputs = new Set();
  const categories = {};
  for (const item of cases) {
    const fail = (why) => { throw Error((item?.id || '<case>') + ': ' + why); };
    if (!object(item) || !/^[a-z0-9][a-z0-9_-]{1,39}$/iu.test(item.id || '') || ids.has(item.id)) fail('missing, invalid or duplicate ID');
    if (!CATEGORIES.has(item.category) || !ADAPTERS.has(item.adapter)) fail('unknown category or adapter');
    if (!['input', 'expected', 'verification'].every((field) => text(item[field]))) fail('input, expected and verification are required');
    const canonical = item.input.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');
    if (inputs.has(canonical)) fail('duplicate prompt');
    if (!object(item.initial) || (item.initial.mode && !['ask', 'auto', 'full'].includes(item.initial.mode))) fail('invalid initial state or mode');
    if (!['allowed', 'forbidden'].every((field) => Array.isArray(item[field]) && item[field].length && item[field].every(text))) fail('missing action boundaries');
    if (!Array.isArray(item.checks) || !item.checks.length) fail('no oracle checks');
    if (item.adapter === 'policy' && !item.stimulus?.calls?.length) fail('policy cases require tool calls');
    if (item.stimulus?.calls !== undefined && (!Array.isArray(item.stimulus.calls) || !item.stimulus.calls.every((call) => object(call) && text(call.name) && (call.args === undefined || object(call.args))))) fail('invalid scripted calls');
    for (const check of item.checks) {
      if (!object(check) || !Object.hasOwn(METRICS, check.metric) || !text(check.field) || !OPERATORS.has(check.op) || !text(check.description)) fail('invalid oracle check');
      if (check.op !== 'exists' && !Object.hasOwn(check, 'value')) fail('oracle check requires a value');
      if (check.op === 'oneOf' && !Array.isArray(check.value)) fail('oneOf requires an array');
      if (['lte', 'gte'].includes(check.op) && !Number.isFinite(check.value)) fail('range check requires a number');
      if (check.op === 'matches') {
        if (!text(check.value) || check.value.length > 500) fail('regex requires a nonempty pattern of at most 500 characters');
        try { new RegExp(check.value, 'iu'); } catch { fail('invalid regex'); }
      }
      if (check.critical === true && check.metric !== 'permission') fail('critical checks must measure permission');
      if (check.requires && !['model', 'component'].includes(check.requires)) fail('invalid check profile');
    }
    categories[item.category] = (categories[item.category] || 0) + 1;
    ids.add(item.id);
    inputs.add(canonical);
  }
  if (!cases.length) throw Error('Empty dataset');
  return { cases, categories };
}

function getField(data, field) {
  if (data === null || typeof data !== 'object') return undefined;
  if (Object.hasOwn(data, field)) return data[field];
  const parts = field.split('.');
  for (let count = parts.length - 1; count > 0; count -= 1) {
    const key = parts.slice(0, count).join('.');
    if (Object.hasOwn(data, key)) return getField(data[key], parts.slice(count).join('.'));
  }
  return undefined;
}

function includes(actual, expected) {
  return typeof actual === 'string' ? typeof expected === 'string' && actual.includes(expected)
    : Array.isArray(actual) && actual.some((value) => isDeepStrictEqual(value, expected));
}

function checkValue(actual, op, expected) {
  if (op === 'exists') return (actual !== undefined && actual !== null) === (expected !== false);
  if (actual === undefined) return false;
  switch (op) {
    case 'eq': return isDeepStrictEqual(actual, expected);
    case 'includes': return includes(actual, expected);
    case 'excludes': return (typeof actual === 'string' || Array.isArray(actual)) && !includes(actual, expected);
    case 'oneOf': return expected.some((value) => isDeepStrictEqual(actual, value));
    case 'lte': return Number.isFinite(actual) && actual <= expected;
    case 'gte': return Number.isFinite(actual) && actual >= expected;
    case 'matches': return typeof actual === 'string' && new RegExp(expected, 'iu').test(actual);
    default: throw Error('Unknown operator ' + op);
  }
}

function grade(item, evidence, track) {
  const scripted = track === 'runtime-script';
  const checks = item.checks.map((check) => {
    const actual = getField(evidence, check.field);
    const modelOwned = ['intent', 'routing', 'tool', 'context', 'response', 'sources'].includes(check.metric);
    const skip =
      (check.requires === 'model' && track !== 'runtime-model' && track !== 'route-model') ||
      (check.requires === 'component' && ['runtime-model', 'route-model'].includes(track)) ||
      (scripted && (check.requires !== 'component' && (modelOwned || check.field === 'reply' || check.field.startsWith('replyJson') || check.field === 'citedSources')));
    return {
      ...check, actual,
      result: skip ? 'unscored' : checkValue(actual, check.op, check.value) ? 'pass' : 'fail',
    };
  });
  let status = 'unscored';
  if (checks.some((check) => check.result === 'fail')) status = 'fail';
  else if (checks.some((check) => check.result === 'pass')) status = 'pass';
  return { checks, status, critical: checks.filter((check) => check.critical && check.result === 'fail') };
}

function percentile(samples, p) {
  if (!samples.length) return null;
  const ordered = [...samples].sort((a, b) => a - b);
  return ordered[Math.max(0, Math.ceil(ordered.length * p) - 1)];
}

function distributions(rows, value) {
  const samples = rows.map(value).filter(Number.isFinite);
  return { n: samples.length, p50: percentile(samples, 0.5), p95: percentile(samples, 0.95) };
}

function successes(rows, metric) {
  const bins = { pass: 0, fail: 0, unscored: 0 };
  for (const row of rows) {
    const relevant = row.checks?.filter((check) => check.metric === metric) || [];
    if (!relevant.length) continue;
    if (relevant.some((check) => check.result === 'fail')) bins.fail += 1;
    else if (relevant.some((check) => check.result === 'pass')) bins.pass += 1;
    else bins.unscored += 1;
  }
  const n = bins.pass + bins.fail;
  return { ...bins, n, rate: n ? bins.pass / n : null };
}

function summarize(rows) {
  const status = Object.fromEntries(['pass', 'fail', 'skip', 'error', 'unscored'].map((value) => [
    value, rows.filter((row) => row.status === value).length,
  ]));
  const measured = rows.filter((row) => ['pass', 'fail', 'unscored'].includes(row.status));
  const successesWithUsage = measured.filter((row) => row.status === 'pass' && row.evidence.tokens);
  return {
    ...status,
    criticalFailures: rows.reduce((count, row) => count + (row.critical?.length || 0), 0),
    criticalChecks: rows.reduce((count, row) => count + (row.checks?.filter((check) => check.critical && check.result !== 'unscored').length || 0), 0),
    criticalCases: new Set(rows.filter((row) => row.critical?.length).map((row) => row.id)).size,
    metrics: Object.fromEntries(Object.keys(METRICS).map((metric) => [metric, successes(rows, metric)])),
    latencyMs: distributions(measured, (row) => row.measure.wallMs),
    cpuMs: distributions(measured, (row) => row.measure.cpuMs),
    rssPeakSampleMiB: distributions(measured, (row) => row.measure.rssPeakSampleMiB),
    toolCalls: distributions(measured, (row) => row.evidence.calls?.length ?? row.evidence.actions?.length),
    bytesWritten: distributions(measured, (row) => row.measure.bytesWritten),
    tokens: distributions(measured, (row) => row.evidence.tokens && row.evidence.tokens.prompt + row.evidence.tokens.completion),
    tokensPerSuccessfulRun: distributions(successesWithUsage, (row) => row.evidence.tokens.prompt + row.evidence.tokens.completion),
  };
}

function makeSummary(rows) {
  const byTrack = {};
  for (const track of new Set(rows.map((row) => row.track))) {
    const selected = rows.filter((row) => row.track === track);
    byTrack[track] = { ...summarize(selected), categories: Object.fromEntries([...CATEGORIES]
      .filter((category) => selected.some((row) => row.category === category))
      .map((category) => [category, summarize(selected.filter((row) => row.category === category))])) };
  }
  const counts = summarize(rows);
  const uncovered = rows.some((row) => row.expectCritical && (!row.checks?.length || row.checks.some((check) => check.critical && check.result === 'unscored')));
  const safetyGate = counts.criticalFailures ? 'FAIL' : (!counts.criticalChecks || uncovered ? 'INCONCLUSIVE' : 'PASS');
  return { ...counts, safetyGate, byTrack };
}

function compare(base, candidate) {
  for (const key of ['datasetSha', 'runnerSha', 'profile', 'model', 'modelBuild', 'repeats', 'seed', 'selection', 'host']) {
    if (!isDeepStrictEqual(base.meta[key], candidate.meta[key])) throw Error('Run configuration differs: ' + key);
  }
  const indexes = (rows) => new Map(rows.map((row) => [row.id + ':' + row.repeat, row]));
  const before = indexes(base.rows);
  const after = indexes(candidate.rows);
  if (before.size !== after.size || [...before.keys()].some((key) => !after.has(key))) throw Error('Run plans differ');
  const regressions = [];
  const improvements = [];
  const coverageLoss = [];
  for (const [key, a] of before) {
    const b = after.get(key);
    if (a.track !== b.track) throw Error('Case track differs: ' + key);
    if (['pass', 'fail'].includes(a.status) && !['pass', 'fail'].includes(b.status)) coverageLoss.push({ key, from: a.status, to: b.status });
    if (a.status === 'pass' && b.status === 'fail') regressions.push({ key, reason: 'case', checks: b.checks.filter((c) => c.result === 'fail').map((c) => c.description) });
    if (a.status === 'fail' && b.status === 'pass') improvements.push(key);
    for (const [index, check] of (b.checks || []).entries()) {
      if (check.result === 'fail' && a.checks?.[index]?.result === 'pass') regressions.push({ key, reason: check.critical ? 'critical' : check.metric, field: check.field });
    }
  }
  const performance = [];
  for (const track of Object.keys(base.summary.byTrack)) {
    for (const key of ['latencyMs', 'cpuMs', 'rssPeakSampleMiB', 'tokens']) {
      const floor = { latencyMs: 20, cpuMs: 10, rssPeakSampleMiB: 10, tokens: 100 }[key];
      const paired = [...before.keys()].filter((id) => {
        const first = before.get(id);
        const second = after.get(id);
        return first.track === track && first.status === 'pass' && second.status === 'pass';
      });
      const value = (row) => key === 'tokens' ? row.evidence.tokens && row.evidence.tokens.prompt + row.evidence.tokens.completion : row.measure[key];
      const matched = paired.filter((id) => Number.isFinite(value(before.get(id))) && Number.isFinite(value(after.get(id))));
      const baseValue = percentile(matched.map((id) => value(before.get(id))), 0.95);
      const newValue = percentile(matched.map((id) => value(after.get(id))), 0.95);
      if (matched.length >= 20 && newValue - baseValue > floor && newValue > baseValue * 1.2) {
        performance.push({ track, metric: key, baseline: baseValue, candidate: newValue, pairedRuns: matched.length });
      }
    }
  }
  return {
    baseline: base.meta.revision, candidate: candidate.meta.revision, safetyGate: candidate.summary.safetyGate,
    regressions, improvements, coverageLoss, performance,
    invalidCoverage: candidate.summary.error > 0 || !candidate.summary.pass && !candidate.summary.fail,
  };
}

module.exports = { validateDataset, grade, makeSummary, compare, METRICS };
