'use strict';

// Планировщик пакетов инструментов внутри одного шага модели и защита от дублирования
// необратимых / исходящих действий (idempotency guard).
// Различает:
// 1) повторную попытку в пределах той же задачи/хода (scopedKey) — блокируется;
// 2) одновременное конкурентное выполнение того же действия (inflightKey) — блокируется;
// 3) неопределённый исход (HUNG / unknown / исключение в полёте) — не повторяется автоматически;
// 4) новый явный запрос пользователя в новом ходе после чистого завершения прошлого — разрешён.

const { isIrreversibleAction, stableArgsHash } = require('../policy/exec-gate');

function stableStringify(value) {
  return stableArgsHash(value);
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

function createIdempotencyGuard({ ttlMs = 120000, now = () => Date.now() } = {}) {
  // scopedKey (scopeId|name|args) -> { state: 'inflight'|'done'|'unknown', at, summary, actionKey }
  const seen = new Map();
  // actionKey (name|args) -> { state: 'inflight'|'unknown', scopeId, at }
  // Блокирует конкурентное выполнение и автоповтор после неопределённого исхода,
  // но освобождается после подтверждённого завершения, чтобы новый явный ход пользователя мог повторить операцию.
  const activeOrUncertain = new Map();

  function prune() {
    const cutoff = now() - ttlMs;
    for (const [k, entry] of seen.entries()) {
      if ((entry.state === 'done' || entry.state === 'unknown') && entry.at < cutoff) {
        seen.delete(k);
      }
    }
    for (const [ak, entry] of activeOrUncertain.entries()) {
      if (entry.state === 'unknown' && entry.at < cutoff) {
        activeOrUncertain.delete(ak);
      }
    }
  }

  function actionKeyOf(name, args) {
    return `${String(name || '')}|${stableStringify(args || {})}`;
  }

  function keyOf(scopeId, name, args) {
    return `${String(scopeId || 'turn')}|${actionKeyOf(name, args)}`;
  }

  function isGuarded(name, argsOrSource = null, maybeSource = null) {
    let args = {};
    let source = null;
    if (typeof argsOrSource === 'string') {
      source = argsOrSource;
    } else if (argsOrSource && typeof argsOrSource === 'object') {
      args = argsOrSource;
      source = maybeSource;
    } else {
      source = maybeSource;
    }
    return isIrreversibleAction(name, args, source);
  }

  function check(scopeId, name, args, source = null) {
    if (!isGuarded(name, args, source)) return { duplicate: false, key: null };
    prune();
    const ak = actionKeyOf(name, args);
    const key = keyOf(scopeId, name, args);

    const existing = seen.get(key);
    if (existing) {
      return {
        duplicate: true,
        key,
        reason: existing.state === 'inflight'
          ? 'повторный запуск этого необратимого действия заблокирован: предыдущий ещё выполняется'
          : existing.state === 'unknown'
            ? 'автоматический повтор заблокирован: исход предыдущего необратимого действия неизвестен — сначала проверьте состояние'
            : 'дублирование предотвращено: это необратимое действие уже выполнено ранее в этой задаче',
      };
    }

    const globalEntry = activeOrUncertain.get(ak);
    if (globalEntry) {
      return {
        duplicate: true,
        key,
        reason: globalEntry.state === 'inflight'
          ? 'конкурентное выполнение этого необратимого действия заблокировано: оно уже выполняется'
          : 'автоматический повтор заблокирован: предыдущая попытка завершилась с неопределённым исходом — сначала сверьте состояние',
      };
    }

    return { duplicate: false, key };
  }

  function acquire(scopeId, name, args, source = null) {
    const status = check(scopeId, name, args, source);
    if (!status.key) return { allowed: true, key: null };
    if (status.duplicate) {
      return { allowed: false, key: status.key, reason: status.reason };
    }
    const ts = now();
    const ak = actionKeyOf(name, args);
    seen.set(status.key, { state: 'inflight', at: ts, actionKey: ak });
    activeOrUncertain.set(ak, { state: 'inflight', scopeId: String(scopeId || 'turn'), at: ts });
    return { allowed: true, key: status.key };
  }

  function commit(key, { ok = false, uncertain = false, summary = '' } = {}) {
    if (!key) return;
    const entry = seen.get(key);
    const ak = entry ? entry.actionKey : null;
    const ts = now();
    if (uncertain) {
      seen.set(key, { state: 'unknown', at: ts, summary, actionKey: ak });
      if (ak) activeOrUncertain.set(ak, { state: 'unknown', scopeId: key.split('|')[0], at: ts });
      return;
    }
    if (ok) {
      seen.set(key, { state: 'done', at: ts, summary, actionKey: ak });
      if (ak && activeOrUncertain.get(ak)?.state === 'inflight') {
        activeOrUncertain.delete(ak);
      }
      return;
    }
    // Чистый сбой до/без побочного эффекта: снимаем блокировку, чтобы владелец мог повторить после исправления.
    seen.delete(key);
    if (ak && activeOrUncertain.get(ak)?.state === 'inflight') {
      activeOrUncertain.delete(ak);
    }
  }

  // Явный сброс неопределённого статуса (например, после того как владелец подтвердил проверку состояния).
  function clearUncertain(name, args) {
    const ak = actionKeyOf(name, args);
    if (activeOrUncertain.get(ak)?.state === 'unknown') activeOrUncertain.delete(ak);
  }

  return {
    isGuarded,
    check,
    acquire,
    commit,
    clearUncertain,
    size: () => seen.size,
  };
}

module.exports = {
  planRoundBatches,
  createIdempotencyGuard,
  stableStringify,
};
