'use strict';

// Управление жизненным циклом тяжёлого интерфейса в трее:
// после 20–30 секунд простоя скрытого окна безопасно выгружает BrowserWindow и idle-процессы,
// сохраняя в main-процессе память, планировщики, горячие клавиши, голос и активные фоновые задачи.

const DEFAULT_UNLOAD_DELAY_MS = 25000;
const DEFAULT_RETRY_DELAY_MS = 10000;

function createTrayLifecycle({
  unloadDelayMs = DEFAULT_UNLOAD_DELAY_MS,
  retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  canUnload = () => true,
  onHide = () => {},
  onUnload = () => {},
  onShow = () => {},
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) {
  let hidden = false;
  let unloaded = false;
  let disposed = false;
  let timer = null;
  let unloadCount = 0;

  function cancelTimer() {
    if (timer) {
      clearTimer(timer);
      timer = null;
    }
  }

  function scheduleCheck(delayMs) {
    cancelTimer();
    if (disposed || !hidden || unloaded) return;
    const ms = Math.max(0, Number(delayMs) || 0);
    timer = setTimer(() => {
      timer = null;
      if (disposed || !hidden || unloaded) return;
      let allowed = false;
      try {
        allowed = Boolean(canUnload());
      } catch {
        allowed = false;
      }
      if (!allowed) {
        scheduleCheck(retryDelayMs);
        return;
      }
      unloaded = true;
      unloadCount += 1;
      try {
        onUnload();
      } catch (err) {
        unloaded = false;
        console.warn('tray-lifecycle onUnload:', err && err.message ? err.message : err);
      }
    }, ms);
    if (timer && typeof timer.unref === 'function') timer.unref();
  }

  function notifyHidden() {
    if (disposed) return;
    hidden = true;
    try { onHide(); } catch { /* не мешаем сворачиванию */ }
    if (!unloaded) scheduleCheck(unloadDelayMs);
  }

  function notifyShown() {
    if (disposed) return;
    hidden = false;
    unloaded = false;
    cancelTimer();
    try { onShow(); } catch { /* ignore */ }
  }

  function markReopened() {
    unloaded = false;
    hidden = false;
    cancelTimer();
  }

  function dispose() {
    disposed = true;
    cancelTimer();
  }

  return {
    notifyHidden,
    notifyShown,
    markReopened,
    dispose,
    state: () => ({
      hidden,
      unloaded,
      timerPending: Boolean(timer),
      unloadCount,
      unloadDelayMs,
    }),
  };
}

module.exports = {
  DEFAULT_UNLOAD_DELAY_MS,
  DEFAULT_RETRY_DELAY_MS,
  createTrayLifecycle,
};
