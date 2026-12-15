'use strict';

// Единый Execution Gate: детерминированная проверка права на выполнение непосредственно
// перед вызовом инструмента (JIT), без окна гонки между проверкой, подтверждением и tool.run().
// Используется общим чатом, Agent Mode, Screen Agent, сохранёнными командами, FAST,
// параллельными и фоновыми задачами, MCP и голосовыми командами.

const {
  isOneShot,
  isDeletion,
  isPayment,
  isInstall,
  isPowerOff,
  isShellDeletion,
} = require('./modes');
const { isEgress } = require('./taint');

const VERDICTS = new Set(['allow', 'ask', 'deny']);
const APPROVED_DECISIONS = new Set(['once', 'session']);

// Счётчик эпохи политики: любое изменение режима, аварийный стоп или отзыв прав
// увеличивает эпоху и делает недействительными ранее выданные подтверждения.
function createPolicyEpoch(initial = 1) {
  let value = Number.isInteger(initial) && initial > 0 ? initial : 1;
  let lastReason = 'init';
  const listeners = new Set();

  return {
    current() {
      return value;
    },
    reason() {
      return lastReason;
    },
    bump(reason = 'change') {
      value += 1;
      lastReason = String(reason || 'change');
      for (const fn of [...listeners]) {
        try {
          fn(value, lastReason);
        } catch {
          // сбой подписчика не должен срывать отзыв прав
        }
      }
      return value;
    },
    onChange(fn) {
      if (typeof fn !== 'function') return () => {};
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

function stableArgsHash(value) {
  if (value === null || value === undefined) return String(value);
  if (Array.isArray(value)) return `[${value.map(stableArgsHash).join(',')}]`;
  if (typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stableArgsHash(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

// Единая классификация необратимых / исходящих действий для защиты от дублирования.
const EXTRA_IRREVERSIBLE_RE = /^(?:telegram_send_desktop|telegram_send|mail_send|email_send|browser_pay|os_kill|pc_shutdown|app_install|app_uninstall)$|^(?:mcp|messenger)_[a-z0-9_]*(?:send|post|publish|pay|delete|remove)(?:_[a-z0-9_]+)?$/i;
const MCP_IRREVERSIBLE_RE = /(?:^|_)(?:send|post|publish|pay|delete|remove|drop|erase|purge|transfer|charge|checkout)(?:_|$)/i;

function isIrreversibleAction(name, args = {}, source = null) {
  const n = String(name || '');
  if (!n) return false;
  if (EXTRA_IRREVERSIBLE_RE.test(n)) return true;
  if ((source === 'mcp' || n.startsWith('mcp__')) && MCP_IRREVERSIBLE_RE.test(n)) return true;
  if (isDeletion({ name: n, args })) return true;
  if (isPayment({ name: n, args })) return true;
  if (isInstall({ name: n, args })) return true;
  if (isPowerOff({ name: n, args })) return true;
  if (isShellDeletion({ name: n, args })) return true;
  return false;
}

// Безопасный ли инструмент для параллельного пакета внутри одного раунда:
// только строго T0-чтение без исходящего эффекта и без мутации состояния.
function isSafeParallelRead(tool, verdict) {
  if (!tool || verdict !== 'allow') return false;
  if (tool.risk !== 'T0') return false;
  if (tool.name === 'tools_discover') return false;
  if (isEgress(tool.name, tool.source)) return false;
  if (isIrreversibleAction(tool.name, {}, tool.source)) return false;
  return true;
}

// Снимок условий, при которых владелец дал подтверждение.
function createApprovalSnapshot({
  mode,
  policyEpoch = 0,
  runId = '',
  toolName = '',
  args = {},
  tainted = false,
  handsTainted = false,
  browserTainted = false,
  expiresAt = null,
} = {}) {
  return Object.freeze({
    mode: String(mode || ''),
    policyEpoch: Number.isFinite(policyEpoch) ? policyEpoch : 0,
    runId: String(runId || ''),
    toolName: String(toolName || ''),
    argsHash: stableArgsHash(args || {}),
    tainted: Boolean(tainted),
    handsTainted: Boolean(handsTainted),
    browserTainted: Boolean(browserTainted),
    expiresAt: Number.isFinite(expiresAt) ? expiresAt : null,
  });
}

// Проверка актуальности подтверждения в момент исполнения.
function verifyApprovalSnapshot(snapshot, current, now = Date.now()) {
  if (!snapshot || typeof snapshot !== 'object') {
    return { valid: false, reason: 'подтверждение не привязано к параметрам вызова' };
  }
  if (snapshot.toolName !== String(current.toolName || '')) {
    return { valid: false, reason: 'подтверждение устарело: изменился инструмент' };
  }
  if (snapshot.argsHash !== stableArgsHash(current.args || {})) {
    return { valid: false, reason: 'подтверждение устарело: изменились аргументы вызова' };
  }
  if (snapshot.mode !== String(current.mode || '')) {
    return { valid: false, reason: 'подтверждение устарело: изменился режим доступа' };
  }
  if (Number.isFinite(current.policyEpoch) && snapshot.policyEpoch !== current.policyEpoch) {
    return { valid: false, reason: 'подтверждение устарело: права доступа были обновлены' };
  }
  if (snapshot.runId && current.runId && snapshot.runId !== String(current.runId)) {
    return { valid: false, reason: 'подтверждение относится к другому запуску' };
  }
  // Заражение контекста не может усилиться после выдачи согласия.
  if ((!snapshot.tainted && current.tainted)
      || (!snapshot.handsTainted && current.handsTainted)
      || (!snapshot.browserTainted && current.browserTainted)) {
    return { valid: false, reason: 'подтверждение устарело: изменился уровень доверия контекста' };
  }
  if (Number.isFinite(snapshot.expiresAt) && now > snapshot.expiresAt) {
    return { valid: false, reason: 'подтверждение устарело: время действия истекло' };
  }
  return { valid: true, reason: null };
}

// Синхронная JIT-проверка непосредственно перед tool.run().
// Не содержит await — между проверкой, захватом идемпотентности и запуском нет окна гонки.
function authorizeExecution({
  tool,
  name,
  args = {},
  allowedTools = null,
  signal = null,
  stopSwitch = null,
  runClosed = false,
  decide,
  policyInput = {},
  approval = null,
  policyEpoch = 0,
  runId = '',
  idempotency = null,
  now = Date.now(),
} = {}) {
  const toolName = String((tool && tool.name) || name || '');

  // 1. Отмена хода или аварийный стоп — всегда блокируют старт.
  if (runClosed || (signal && signal.aborted) || (stopSwitch && typeof stopSwitch.isStopped === 'function' && stopSwitch.isStopped())) {
    return {
      allowed: false,
      resolution: 'stop',
      verdict: 'deny',
      reason: 'остановлено: аварийный стоп или отмена',
      idemKey: null,
    };
  }

  // 2. Инструмент должен существовать в реестре.
  if (!tool || typeof tool.run !== 'function') {
    return {
      allowed: false,
      resolution: 'deny',
      verdict: 'deny',
      reason: `неизвестный инструмент: ${toolName}`,
      idemKey: null,
    };
  }

  // 3. Контракт доступности: если задан разрешённый набор маршрута/меню, вызов вне его запрещён.
  if (allowedTools instanceof Set && !allowedTools.has(tool.name)) {
    return {
      allowed: false,
      resolution: 'deny',
      verdict: 'deny',
      reason: `инструмент недоступен в текущем маршруте: ${tool.name}`,
      idemKey: null,
    };
  }

  // 4. Повторный расчёт политики на живом состоянии (режим, taint, окно, аргументы).
  let freshVerdict = 'deny';
  if (typeof decide === 'function') {
    try {
      const computed = decide(policyInput);
      freshVerdict = VERDICTS.has(computed) ? computed : 'deny';
    } catch {
      freshVerdict = 'deny';
    }
  }

  if (freshVerdict === 'deny') {
    return {
      allowed: false,
      resolution: 'deny',
      verdict: 'deny',
      reason: 'отклонено политикой доступа в момент выполнения',
      idemKey: null,
    };
  }

  // 5. Если политика требует подтверждения — проверяем актуальность и привязку согласия.
  let finalResolution = 'allow';
  if (freshVerdict === 'ask') {
    if (!approval || !APPROVED_DECISIONS.has(approval.decision)) {
      return {
        allowed: false,
        resolution: 'reject',
        verdict: 'ask',
        reason: 'требуется актуальное подтверждение владельца',
        idemKey: null,
      };
    }
    const check = verifyApprovalSnapshot(approval.snapshot, {
      mode: policyInput.mode,
      policyEpoch,
      runId,
      toolName: tool.name,
      args,
      tainted: Boolean(policyInput.tainted),
      handsTainted: Boolean(policyInput.handsTainted),
      browserTainted: Boolean(policyInput.browserTainted),
    }, now);
    if (!check.valid) {
      return {
        allowed: false,
        resolution: 'reject',
        verdict: 'ask',
        reason: check.reason,
        idemKey: null,
        staleApproval: true,
      };
    }
    finalResolution = approval.decision;
  } else if (approval && APPROVED_DECISIONS.has(approval.decision)) {
    // Если согласие запрашивалось (например, на опасный шаг), но условия/эпоха сменились — всё равно не пропускаем устаревший вызов.
    if (approval.snapshot) {
      const check = verifyApprovalSnapshot(approval.snapshot, {
        mode: policyInput.mode,
        policyEpoch,
        runId,
        toolName: tool.name,
        args,
        tainted: Boolean(policyInput.tainted),
        handsTainted: Boolean(policyInput.handsTainted),
        browserTainted: Boolean(policyInput.browserTainted),
      }, now);
      if (!check.valid) {
        return {
          allowed: false,
          resolution: 'reject',
          verdict: freshVerdict,
          reason: check.reason,
          idemKey: null,
          staleApproval: true,
        };
      }
    }
    finalResolution = approval.decision;
  }

  // 6. Атомарный захват идемпотентности для необратимых действий.
  let idemKey = null;
  if (idempotency && idempotency.guard && typeof idempotency.guard.acquire === 'function') {
    const acquired = idempotency.guard.acquire(
      idempotency.scopeId || runId || 'turn',
      tool.name,
      args,
      tool.source,
    );
    if (!acquired.allowed) {
      return {
        allowed: false,
        resolution: 'deny',
        verdict: freshVerdict,
        reason: acquired.reason || 'повторное необратимое действие заблокировано',
        idemKey: null,
        duplicate: true,
      };
    }
    idemKey = acquired.key || null;
  }

  return {
    allowed: true,
    resolution: finalResolution,
    verdict: freshVerdict,
    reason: null,
    idemKey,
  };
}

module.exports = {
  createPolicyEpoch,
  stableArgsHash,
  isIrreversibleAction,
  isSafeParallelRead,
  createApprovalSnapshot,
  verifyApprovalSnapshot,
  authorizeExecution,
};
