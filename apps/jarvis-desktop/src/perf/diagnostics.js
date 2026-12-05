'use strict';

// Безопасный локальный диагностический отчёт для закрытой беты (Beta Feedback System).
// НИКОГДА не включает API-ключи, токены, личную переписку, содержимое файлов, аргументы инструментов,
// пути пользователя или скриншоты. Никуда ничего сам не отправляет (нулевая скрытая телеметрия).

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { maskSecretText } = require('../memory/secrets');

const SCHEMA_VERSION = 1;
const DEFAULT_MAX_TURNS = 30;
const DEFAULT_MAX_JOURNAL = 40;
const MAX_READ_BYTES = 512 * 1024;
const KNOWN_ROUTES = new Set(['FAST', 'CHAT', 'SEARCH', 'AGENT', 'ARTIFACT']);

function readTailJsonl(filePath, maxLines) {
  if (!filePath || typeof filePath !== 'string') return [];
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return [];
  }
  if (!stat.isFile() || stat.size === 0) return [];
  try {
    const start = Math.max(0, stat.size - MAX_READ_BYTES);
    const fd = fs.openSync(filePath, 'r');
    let raw = '';
    try {
      const buf = Buffer.alloc(stat.size - start);
      fs.readSync(fd, buf, 0, buf.length, start);
      raw = buf.toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
    const lines = raw.split(/\r?\n/);
    if (start > 0 && lines.length > 1) lines.shift(); // срезанная первая строка при чтении хвоста
    const parsed = [];
    for (let i = lines.length - 1; i >= 0 && parsed.length < maxLines; i -= 1) {
      const line = lines[i].trim();
      if (!line) continue;
      try {
        const obj = JSON.parse(line);
        if (obj && typeof obj === 'object') parsed.push(obj);
      } catch {
        // повреждённую строку пропускаем
      }
    }
    return parsed.reverse();
  } catch {
    return [];
  }
}

function numOrNull(v) {
  return Number.isFinite(Number(v)) ? Math.round(Number(v)) : null;
}

function safeToolName(name) {
  const s = String(name || '').trim();
  if (!s || s.length > 80) return 'unknown';
  return /^[a-z0-9_.:-]+$/i.test(s) ? s : 'unknown';
}

// Безопасная категория ошибки: без сырого текста summary/evidence, чтобы не утекли пути, URL или фразы пользователя.
function classifyErrorCategory({ ok, verified, decision, summary } = {}) {
  if (ok === true && verified !== 'failed') return 'none';
  if (decision === 'reject' || decision === 'deny') return 'permission_denied';
  if (verified === 'failed') return 'verification_failed';
  const text = String(summary || '').toLowerCase();
  if (!text) return ok === false ? 'tool_error' : 'none';
  if (/отмен|остановлен|cancel|abort/.test(text)) return 'cancelled';
  if (/таймаут|время ожидания|timeout|timed out|etimedout/.test(text)) return 'timeout';
  if (/captcha|проверку браузера|ограничил доступ|http 403|403\b/.test(text)) return 'captcha_or_blocked';
  if (/http 429|429\b|rate.?limit|лимит/.test(text)) return 'rate_limit';
  if (/http 401|401\b|ключ|auth|авториз|токен/.test(text)) return 'auth';
  if (/отклон|запрещ|недоступно|не разреш|permission|denied|eacces|eperm/.test(text)) return 'permission_denied';
  if (/не найден|не нашл|enoent|http 404|404\b|not found/.test(text)) return 'not_found';
  if (/нет связи|сбой сети|network|enotfound|econnrefused|econnreset|fetch failed|http 5\d\d/.test(text)) return 'network';
  if (/некоррект|пуст|длиннее|должен быть|нужн|invalid/.test(text)) return 'validation';
  return 'tool_error';
}

function sanitizeTurnEntry(rec) {
  const route = typeof rec.route === 'string' && KNOWN_ROUTES.has(rec.route.toUpperCase())
    ? rec.route.toUpperCase()
    : (rec.source === 'local' ? 'FAST' : null);
  return {
    ts: typeof rec.ts === 'string' ? rec.ts : null,
    source: typeof rec.source === 'string' ? rec.source.slice(0, 24) : null,
    route,
    outcome: typeof rec.outcome === 'string' ? rec.outcome.slice(0, 32) : null,
    durationMs: {
      total: numOrNull(rec.ms),
      route: numOrNull(rec.routeMs),
      ttft: numOrNull(rec.ttftMs),
      firstOutput: numOrNull(rec.firstOutputMs),
      firstTool: numOrNull(rec.firstToolMs),
      toolWall: numOrNull(rec.toolWallMs),
      model: numOrNull(rec.modelMs),
    },
    toolCalls: numOrNull(rec.toolCalls),
    modelCalls: numOrNull(rec.modelCalls),
  };
}

function sanitizeJournalEntry(rec) {
  const ok = rec.ok === true;
  const verified = typeof rec.verified === 'string' ? rec.verified.slice(0, 24) : null;
  const decision = typeof rec.decision === 'string' ? rec.decision.slice(0, 24) : null;
  return {
    ts: typeof rec.at === 'string' ? rec.at : (typeof rec.ts === 'string' ? rec.ts : null),
    tool: safeToolName(rec.tool),
    risk: typeof rec.risk === 'string' && /^T[0-3]$/.test(rec.risk) ? rec.risk : null,
    mode: typeof rec.mode === 'string' && /^(?:auto|ask|full)$/.test(rec.mode) ? rec.mode : null,
    decision,
    ok,
    verified,
    result: ok ? (verified === 'failed' ? 'verification_failed' : 'succeeded') : 'failed',
    errorCategory: classifyErrorCategory({ ok, verified, decision, summary: rec.summary }),
  };
}

function sanitizeResources({ memoryUsage = process.memoryUsage(), appMetrics = [], uptimeSec = process.uptime() } = {}) {
  const toMiB = (bytes) => (Number.isFinite(bytes) ? Math.round((bytes / (1024 * 1024)) * 10) / 10 : null);
  const processes = Array.isArray(appMetrics)
    ? appMetrics.slice(0, 24).map((m) => ({
        type: typeof m?.type === 'string' ? m.type.slice(0, 24) : 'Unknown',
        workingSetMiB: m?.memory?.workingSetSize != null ? Math.round((m.memory.workingSetSize / 1024) * 10) / 10 : null,
        privateMiB: m?.memory?.privateBytes != null ? Math.round((m.memory.privateBytes / 1024) * 10) / 10 : null,
        cpuPercent: Number.isFinite(m?.cpu?.percentCPUUsage) ? Math.round(m.cpu.percentCPUUsage * 10) / 10 : null,
      }))
    : [];
  return {
    uptimeSec: Math.max(0, Math.round(Number(uptimeSec) || 0)),
    mainProcessMiB: {
      rss: toMiB(memoryUsage?.rss),
      heapUsed: toMiB(memoryUsage?.heapUsed),
      heapTotal: toMiB(memoryUsage?.heapTotal),
      external: toMiB(memoryUsage?.external),
    },
    systemMemoryGiB: {
      total: Math.round((os.totalmem() / (1024 ** 3)) * 10) / 10,
      free: Math.round((os.freemem() / (1024 ** 3)) * 10) / 10,
    },
    processes,
  };
}

function buildDiagnosticReport({
  appVersion = 'unknown',
  electronVersion = process.versions.electron || null,
  nodeVersion = process.versions.node || null,
  platform = process.platform,
  arch = process.arch,
  windowsVersion = typeof os.version === 'function' ? `${os.version()} (${os.release()})` : os.release(),
  mode = 'auto',
  gpuProcessMode = process.env.NOX_GPU_PROCESS === 'in-process' ? 'in-process' : 'separate',
  turnsFile = null,
  journalFile = null,
  memoryUsage = process.memoryUsage(),
  appMetrics = [],
  uptimeSec = process.uptime(),
  maxTurns = DEFAULT_MAX_TURNS,
  maxJournal = DEFAULT_MAX_JOURNAL,
} = {}) {
  const rawTurns = readTailJsonl(turnsFile, maxTurns * 3).filter((r) => r.kind === 'turn').slice(-maxTurns);
  const rawJournal = readTailJsonl(journalFile, maxJournal);
  const turns = rawTurns.map(sanitizeTurnEntry);
  const tools = rawJournal.map(sanitizeJournalEntry);

  const routeCounts = {};
  for (const t of turns) {
    const key = t.route || 'UNKNOWN';
    routeCounts[key] = (routeCounts[key] || 0) + 1;
  }
  const errorCategoryCounts = {};
  for (const entry of tools) {
    if (entry.errorCategory && entry.errorCategory !== 'none') {
      errorCategoryCounts[entry.errorCategory] = (errorCategoryCounts[entry.errorCategory] || 0) + 1;
    }
  }

  const report = {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    privacy: {
      containsApiKeys: false,
      containsChatHistory: false,
      containsFileContents: false,
      containsToolArgs: false,
      containsScreenshots: false,
      hiddenTelemetry: false,
    },
    app: {
      name: 'Nox Assistant',
      version: String(appVersion || 'unknown'),
      electronVersion: electronVersion ? String(electronVersion) : null,
      nodeVersion: nodeVersion ? String(nodeVersion) : null,
      mode: /^(?:auto|ask|full)$/.test(String(mode || '')) ? String(mode) : 'auto',
      gpuProcessMode: gpuProcessMode === 'in-process' ? 'in-process' : 'separate',
    },
    os: {
      platform: String(platform || process.platform),
      arch: String(arch || process.arch),
      version: String(windowsVersion || ''),
    },
    resources: sanitizeResources({ memoryUsage, appMetrics, uptimeSec }),
    summary: {
      turnsIncluded: turns.length,
      toolEventsIncluded: tools.length,
      routeCounts,
      errorCategoryCounts,
    },
    recentTurns: turns,
    recentTools: tools,
  };

  // Дополнительный барьер маскировки секретов на сериализованном JSON.
  const serialized = maskSecretText(JSON.stringify(report, null, 2));
  return JSON.parse(serialized);
}

function writeDiagnosticReport(outDir, report, { now = new Date() } = {}) {
  if (!outDir || typeof outDir !== 'string') throw new Error('Не указана папка для отчёта');
  fs.mkdirSync(outDir, { recursive: true });
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const filename = `nox-diagnostics-${stamp}.json`;
  const target = path.join(outDir, filename);
  const tmp = `${target}.tmp`;
  const payload = maskSecretText(JSON.stringify(report, null, 2)) + '\n';
  fs.writeFileSync(tmp, payload, 'utf8');
  fs.renameSync(tmp, target);
  return { path: target, filename, bytes: Buffer.byteLength(payload, 'utf8') };
}

module.exports = {
  SCHEMA_VERSION,
  classifyErrorCategory,
  buildDiagnosticReport,
  writeDiagnosticReport,
};
