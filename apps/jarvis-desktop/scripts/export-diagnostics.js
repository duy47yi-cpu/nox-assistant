'use strict';

// Консольный экспорт безопасного диагностического отчёта для бета-тестировщиков.
// Запуск: node scripts/export-diagnostics.js [--data-dir <путь>] [--out <папка>]
// Не читает .env, не включает API-ключи, переписку, содержимое файлов и скриншоты.

const path = require('node:path');
const pkg = require('../package.json');
const { buildDiagnosticReport, writeDiagnosticReport } = require('../src/perf/diagnostics');

function arg(name, fallback = '') {
  const idx = process.argv.indexOf(`--${name}`);
  return idx >= 0 && idx + 1 < process.argv.length ? process.argv[idx + 1] : fallback;
}

const dataDir = path.resolve(arg('data-dir', process.env.NOX_DATA_DIR || path.join(__dirname, '..', 'data')));
const outDir = path.resolve(arg('out', path.join(dataDir, 'diagnostics')));

const report = buildDiagnosticReport({
  appVersion: pkg.version,
  turnsFile: path.join(dataDir, 'turns.jsonl'),
  journalFile: path.join(dataDir, 'journal.jsonl'),
});

const saved = writeDiagnosticReport(outDir, report);
console.log(JSON.stringify({ ok: true, ...saved, summary: report.summary }, null, 2));
