'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  SCHEMA_VERSION,
  classifyErrorCategory,
  buildDiagnosticReport,
  writeDiagnosticReport,
} = require('../src/perf/diagnostics');

test('Beta Feedback: diagnostic report includes all 8 required fields and strips secrets, chat history, args, and paths', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nox-diag-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const turnsFile = path.join(dir, 'turns.jsonl');
  const journalFile = path.join(dir, 'journal.jsonl');

  fs.writeFileSync(turnsFile, [
    JSON.stringify({
      ts: '2026-12-05T18:00:00.000Z',
      kind: 'turn',
      source: 'agent',
      route: 'SEARCH',
      outcome: 'succeeded',
      ms: 4820,
      routeMs: 24,
      ttftMs: 1710,
      firstOutputMs: 1740,
      firstToolMs: 320,
      toolCalls: 2,
      toolWallMs: 2150,
      modelCalls: 2,
      modelMs: 2640,
      secretLeakAttempt: 'sk-live-secret1234567890abcdef',
      userMessage: 'Моя личная переписка с паролем qwerty123',
    }),
    JSON.stringify({
      ts: '2026-12-05T18:01:00.000Z',
      kind: 'turn',
      source: 'local',
      outcome: 'succeeded',
      ms: 780,
      routeMs: 15,
      toolCalls: 1,
      modelCalls: 0,
    }),
  ].join('\n') + '\n', 'utf8');

  fs.writeFileSync(journalFile, [
    JSON.stringify({
      at: '2026-12-05T18:00:01.000Z',
      tool: 'web_research',
      args: { queries: ['секретный личный запрос sk-abcdef1234567890abcdef'] },
      risk: 'T0',
      mode: 'auto',
      decision: 'allow',
      ok: true,
      verified: 'confirmed',
      summary: 'Прочитан файл C:\\Users\\secretuser\\Documents\\passport.pdf',
    }),
    JSON.stringify({
      at: '2026-12-05T18:00:05.000Z',
      tool: 'web_fetch',
      args: { url: 'https://user:pass@private.example/secret?token=ghp_1234567890abcdef123456' },
      risk: 'T0',
      mode: 'auto',
      decision: 'allow',
      ok: false,
      summary: 'сайт требует проверку браузера (CAPTCHA)',
    }),
  ].join('\n') + '\n', 'utf8');

  const report = buildDiagnosticReport({
    appVersion: '0.1.0-beta.1',
    mode: 'auto',
    turnsFile,
    journalFile,
    appMetrics: [
      { type: 'Browser', memory: { workingSetSize: 102400, privateBytes: 61440 }, cpu: { percentCPUUsage: 0.4 } },
      { type: 'GPU', memory: { workingSetSize: 81920, privateBytes: 40960 }, cpu: { percentCPUUsage: 0.2 } },
    ],
  });

  assert.equal(report.schemaVersion, SCHEMA_VERSION);
  assert.equal(report.app.version, '0.1.0-beta.1');
  assert.ok(report.os.version.length > 0);
  assert.equal(report.privacy.containsApiKeys, false);
  assert.equal(report.privacy.containsChatHistory, false);
  assert.equal(report.privacy.containsFileContents, false);
  assert.equal(report.privacy.containsScreenshots, false);
  assert.equal(report.privacy.hiddenTelemetry, false);

  // Все 8 полей владельца на месте:
  assert.equal(report.recentTurns.length, 2);
  assert.equal(report.recentTurns[0].route, 'SEARCH');
  assert.equal(report.recentTurns[0].durationMs.total, 4820);
  assert.equal(report.recentTurns[0].durationMs.ttft, 1710);
  assert.equal(report.recentTurns[1].route, 'FAST');

  assert.equal(report.recentTools.length, 2);
  assert.equal(report.recentTools[0].tool, 'web_research');
  assert.equal(report.recentTools[0].result, 'succeeded');
  assert.equal(report.recentTools[0].errorCategory, 'none');
  assert.equal(report.recentTools[1].tool, 'web_fetch');
  assert.equal(report.recentTools[1].result, 'failed');
  assert.equal(report.recentTools[1].errorCategory, 'captcha_or_blocked');
  assert.equal(report.resources.processes.length, 2);

  // Строгая гарантия приватности: ни секретов, ни переписки, ни путей, ни аргументов!
  const text = JSON.stringify(report);
  for (const forbidden of [
    'sk-live-secret',
    'sk-abcdef',
    'ghp_123456',
    'личная переписка',
    'qwerty123',
    'secretuser',
    'passport.pdf',
    'private.example',
    'секретный личный запрос',
  ]) {
    assert.equal(text.includes(forbidden), false, `report must not contain "${forbidden}"`);
  }

  // Атомарная запись на диск
  const saved = writeDiagnosticReport(path.join(dir, 'out'), report);
  assert.ok(fs.existsSync(saved.path));
  assert.match(saved.filename, /^nox-diagnostics-\d{4}-\d{2}-\d{2}-\d{6}\.json$/);
});

test('Beta Feedback: classifyErrorCategory maps common error types safely', () => {
  assert.equal(classifyErrorCategory({ ok: true }), 'none');
  assert.equal(classifyErrorCategory({ ok: false, decision: 'reject' }), 'permission_denied');
  assert.equal(classifyErrorCategory({ ok: false, summary: 'время ожидания истекло' }), 'timeout');
  assert.equal(classifyErrorCategory({ ok: false, summary: 'нет связи или сбой сети' }), 'network');
  assert.equal(classifyErrorCategory({ ok: false, summary: 'HTTP 429 rate limit' }), 'rate_limit');
  assert.equal(classifyErrorCategory({ ok: false, summary: 'остановлено' }), 'cancelled');
  assert.equal(classifyErrorCategory({ ok: true, verified: 'failed' }), 'verification_failed');
});
