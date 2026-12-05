'use strict';

// Планировщик пакетов инструментов внутри одного шага модели и защита от дублирования
// необратимых / исходящих действий (idempotency guard).

function stableStringify(value) {
  if (value === null || value === undefined) return String(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

// Разбивает список вызовов раунда на последовательность пакетов:
// - соседние безопасные вызовы чтения (T0 без вопроса) объединяются в parallel-пакет;
// - вызовы с эффектом или требующие подтверждения идут по очереди в serial-пакетах.
// Порядок результатов в истории сохраняется строго по исходному индексу.
function planRoundBatches(calls, isSafeParallel) {
  const list = Array.isArray(calls) ? calls : [];
  const batches = [];
  let parallelBuf = [];

  const flushParallel = () => {
    if (!parallelBuf.length) return;
    batches.push({ kind: 'parallel', items: parallelBuf });
    parallelBuf = [];
  };

  for (let i = 0; i < list.length; i += 1) {
    const call = list[i];
    if (typeof isSafeParallel === 'function' && isSafeParallel(call)) {
      parallelBuf.push({ index: i, call });
    } else {
      flushParallel();
      batches.push({ kind: 'serial', items: [{ index: i, call }] });
    }
  }
  flushParallel();
  return batches;
}

// Защита от повторного исполнения исходящих доставок (мессенджеры, почта, оплата)
// при ретраях или повторном вызове моделью в том же ходе.
const IDEMPOTENT_DELIVERY_RE = /^(?:telegram_send_desktop|telegram_send|mail_send|email_send|browser_pay)$|^(?:mcp|messenger)_[a-z0-9_]*send(?:_[a-z0-9_]+)?$/i;
const MCP_DELIVERY_RE = /(?:^|_)(?:send|post|publish|pay)(?:_|$)/i;

function createIdempotencyGuard({ ttlMs = 120000, now = () => Date.now() } = {}) {
  const seen = new Map(); // key -> { state: 'inflight'|'done', at, summary }

  function prune() {
    const cutoff = now() - ttlMs;
    for (const [k, entry] of seen.entries()) {
      if (entry.state === 'done' && entry.at < cutoff) seen.delete(k);
    }
  }

  function keyOf(scopeId, name, args) {
    return `${String(scopeId || 'turn')}|${String(name || '')}|${stableStringify(args || {})}`;
  }

  function isGuarded(name, source = null) {
    const n = String(name || '');
    if (IDEMPOTENT_DELIVERY_RE.test(n)) return true;
    if (source === 'mcp' && MCP_DELIVERY_RE.test(n)) return true;
    return false;
  }

  function check(scopeId, name, args, source = null) {
    if (!isGuarded(name, source)) return { duplicate: false, key: null };
    prune();
    const key = keyOf(scopeId, name, args);
    const existing = seen.get(key);
    if (!existing) return { duplicate: false, key };
    return {
      duplicate: true,
      key,
      reason: existing.state === 'inflight'
        ? 'повторный запуск этого исходящего действия заблокирован: предыдущий ещё выполняется'
        : 'дублирование предотвращено: это исходящее действие уже выполнено ранее в этом ходе',
    };
  }

  function acquire(scopeId, name, args, source = null) {
    const status = check(scopeId, name, args, source);
    if (!status.key) return { allowed: true, key: null };
    if (status.duplicate) {
      return { allowed: false, key: status.key, reason: status.reason };
    }
    seen.set(status.key, { state: 'inflight', at: now() });
    return { allowed: true, key: status.key };
  }

  function commit(key, { ok = false, summary = '' } = {}) {
    if (!key) return;
    if (ok) {
      seen.set(key, { state: 'done', at: now(), summary });
    } else {
      // Если действие провалилось до отправки (например, отклонено пользователем), снимаем блокировку,
      // чтобы владелец мог явно повторить после исправления.
      seen.delete(key);
    }
  }

  return {
    isGuarded,
    check,
    acquire,
    commit,
    size: () => seen.size,
  };
}

module.exports = {
  planRoundBatches,
  createIdempotencyGuard,
  stableStringify,
};
