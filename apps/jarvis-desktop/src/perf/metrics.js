'use strict';

// Замеры критического пути хода: классификация, первый полезный текст, запуск/выполнение инструментов,
// проверка результата и полное время. Плюс расчёт p50 / p95 / p99 для профилирования и бенчмарков.

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function roundMs(value) {
  return Number.isFinite(value) ? Math.max(0, Math.round(value)) : null;
}

class TurnTimer {
  constructor(startedAt = nowMs()) {
    this.startedAt = startedAt;
    this.marks = {};
    this.tools = [];
    this._active = new Map();
    this.verifyMs = 0;
  }

  mark(stage, at = nowMs()) {
    if (!(stage in this.marks)) {
      this.marks[stage] = Math.max(0, at - this.startedAt);
    }
    return this.marks[stage];
  }

  toolStart(id, name, at = nowMs()) {
    const key = String(id || `t${this.tools.length + 1}`);
    this.mark('tool_started', at);
    this._active.set(key, { id: key, name: String(name || ''), startAt: at });
  }

  toolEnd(id, { verifyMs = 0, ok = true } = {}, at = nowMs()) {
    const key = String(id || '');
    const entry = this._active.get(key);
    if (!entry) return null;
    this._active.delete(key);
    const totalMs = Math.max(0, at - entry.startAt);
    const vMs = Number.isFinite(verifyMs) && verifyMs > 0 ? verifyMs : 0;
    this.verifyMs += vMs;
    const item = {
      id: entry.id,
      name: entry.name,
      startOffsetMs: roundMs(entry.startAt - this.startedAt),
      ms: roundMs(totalMs),
      verifyMs: roundMs(vMs),
      ok: Boolean(ok),
    };
    this.tools.push(item);
    this.mark('tool_result', at);
    return item;
  }

  finish(at = nowMs()) {
    const completedMs = Math.max(0, at - this.startedAt);
    this.marks.completed = completedMs;
    const toolWallMs = this.tools.reduce((sum, item) => sum + (item.ms || 0), 0);
    return {
      routeMs: roundMs(this.marks.route_selected),
      firstOutputMs: roundMs(this.marks.first_meaningful_output),
      firstToolMs: roundMs(this.marks.tool_started),
      toolResultMs: roundMs(this.marks.tool_result),
      toolWallMs: roundMs(toolWallMs),
      verifyMs: roundMs(this.verifyMs),
      totalMs: roundMs(completedMs),
      toolCalls: this.tools.length,
    };
  }
}

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const clamped = Math.max(0, Math.min(100, Number(p) || 0));
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((clamped / 100) * sorted.length) - 1));
  return Math.round(sorted[idx] * 100) / 100;
}

function computePercentiles(samples) {
  const nums = (Array.isArray(samples) ? samples : [])
    .map(Number)
    .filter((n) => Number.isFinite(n) && n >= 0)
    .sort((a, b) => a - b);
  if (!nums.length) {
    return { count: 0, min: null, p50: null, p95: null, p99: null, max: null, avg: null };
  }
  const sum = nums.reduce((acc, n) => acc + n, 0);
  return {
    count: nums.length,
    min: Math.round(nums[0] * 100) / 100,
    p50: percentile(nums, 50),
    p95: percentile(nums, 95),
    p99: percentile(nums, 99),
    max: Math.round(nums[nums.length - 1] * 100) / 100,
    avg: Math.round((sum / nums.length) * 100) / 100,
  };
}

module.exports = { TurnTimer, computePercentiles, percentile, nowMs };
