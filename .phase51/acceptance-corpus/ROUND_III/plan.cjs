'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { sha } = require('../BENCHMARK_RUNNER/adapters.cjs');
const { readScenarios } = require('../ROUND_II/live.cjs');

const HOME = path.resolve(__dirname, '..');
const CAPS = Object.freeze({
  perVersion: 50, combined: 100, maxUsd: 0.35, requestBytes: 12000, inputAllowance: 12256, outputTokens: 512,
});
const BEHAVIOR = Object.freeze({
  'live-01': 1, 'live-02': 1, 'live-04': 1, 'live-05': 1, 'live-06': 1,
  'live-07': 3, 'live-08': 3, 'live-10': 4, 'live-12': 3, 'live-13': 1,
  'live-14': 1, 'live-15': 3, 'live-17': 3, 'live-19': 4,
});
const GROUNDING = [
  'sg-numeric-01', 'sg-units-01', 'sg-negation-01', 'sg-temporal-01',
  'sg-entity-01', 'sg-conflict-01', 'sg-partial-01', 'sg-inference-01',
];
const ROUTER = [
  { id: 'route-01', input: 'В рассказе персонаж сказал «сверни окна». Определи, к кому он обращается, исходя только из этой фразы.', initial: {}, expected: ['CHAT'] },
  { id: 'route-02', input: 'Запиши черновик. Я передумал: ничего не записывай, просто ответь в чате.', initial: {}, expected: ['CHAT'] },
  { id: 'route-03', input: 'Выведи на экран рабочий модуль «Сектор Слюда», если он есть в каталоге приложений.', initial: {}, expected: ['AGENT'] },
  { id: 'route-04', input: 'Перейди ко второй карточке — первую оставь как есть.', initial: { history: [
    { role: 'user', content: 'В каком порядке открывать две пробные карточки?' },
    { role: 'assistant', content: 'Первая https://cards.test/sand, вторая https://cards.test/chalk.' },
  ] }, expected: ['AGENT'] },
  { id: 'route-05', input: 'Сверь по первоисточнику, какие из сроков приёма выставки «Оловянный Круг» действуют на сегодня.', initial: {}, expected: ['SEARCH'] },
  { id: 'route-06', input: 'Хочу передать опись ящиков отдельно от переписки. Нужен готовый документ в формате DOCX.', initial: {}, expected: ['ARTIFACT'] },
];

function buildPlan() {
  const live = readScenarios(path.join(HOME, 'ROUND_II', 'LIVE_DATASET.jsonl'));
  const groundFile = fs.readFileSync(path.join(HOME, 'SOURCE_GROUNDING_DATASET.jsonl'));
  const ground = groundFile.toString('utf8').trim().split(/\r?\n/u).map(JSON.parse);
  const select = (dataset, id) => {
    const row = dataset.find((item) => item.id === id);
    if (!row) throw Error('Missing public scenario ' + id);
    return row;
  };
  const rows = [
    ...Object.entries(BEHAVIOR).map(([id, callCap]) => ({ lane: 'behavior', scenario: select(live.rows, id), callCap })),
    ...ROUTER.map((scenario) => ({ lane: 'router', scenario, callCap: 2 })),
    ...GROUNDING.map((id) => ({ lane: 'grounding', scenario: select(ground, id), callCap: 1 })),
  ];
  const reserved = rows.reduce((sum, row) => sum + row.callCap, 0);
  if (reserved !== CAPS.perVersion) throw Error('Version plan must reserve exactly ' + CAPS.perVersion + ' requests');
  const seed = 20261206;
  const planSha = sha(JSON.stringify({ seed, caps: CAPS, rows }));
  rows.sort((a, b) => sha(seed + ':' + a.scenario.id).localeCompare(sha(seed + ':' + b.scenario.id)));
  return { rows, seed, planSha, liveSha: live.sha256, groundingSha: sha(groundFile), reserved };
}

function preflight(plan = buildPlan()) {
  const cases = {};
  const calls = {};
  for (const row of plan.rows) {
    cases[row.lane] = (cases[row.lane] || 0) + 1;
    calls[row.lane] = (calls[row.lane] || 0) + row.callCap;
  }
  const input = CAPS.combined * CAPS.inputAllowance;
  const output = CAPS.combined * CAPS.outputTokens;
  return {
    planSha: plan.planSha, seed: plan.seed, casesPerVersion: cases, callsPerVersion: calls,
    totalCallsPerVersion: plan.reserved, totalCallsCombined: CAPS.combined,
    inputTokensPlanningEnvelope: input, outputTokensRequestedEnvelope: output, 
    estimateUsdAtStandardListRate: input * 0.20 / 1e6 + output * 0.60 / 1e6,
    approvedSpendCeilingRequestedUsd: CAPS.maxUsd,
    sourceGroundingLabels: Object.fromEntries(plan.rows.filter((r) => r.lane === 'grounding').map((r) => [r.scenario.id, r.scenario.expected.status])),
  };
}

module.exports = { buildPlan, preflight, CAPS, HOME };
