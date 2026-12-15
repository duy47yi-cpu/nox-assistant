'use strict';

const { performance } = require('node:perf_hooks');

const LIMITS = Object.freeze({ requestBytes: 12000, responseBytes: 1000000, outputTokens: 512, timeoutMs: 18000, caseCalls: 5, runCalls: 125 });
const REFERENCE_RATE = Object.freeze({ inputPerM: 0.20, outputPerM: 0.60 });

function loopback(endpoint) {
  const url = new URL(endpoint);
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password || url.search || url.hash ||
      url.pathname !== '/v1/chat/completions') throw Error('Expected literal loopback HTTP /v1/chat/completions without credentials');
  return url;
}

function readUsage(usage) {
  if (!usage) return null;
  const { prompt_tokens: input, completion_tokens: output, completion_tokens_details: details } = usage;
  if (![input, output].every((n) => Number.isSafeInteger(n) && n >= 0)) return null;
  return {
    input, output, reasoning: Number.isSafeInteger(details?.reasoning_tokens) ? details.reasoning_tokens : null,
    ...(typeof usage.estimated_cost === 'number' && Number.isFinite(usage.estimated_cost) && usage.estimated_cost >= 0
      ? { providerEstimatedCostUsd: usage.estimated_cost } : {}),
  };
}

async function parseSse(response, onDelta) {
  if (!response.body || !response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')) {
    throw Error('Endpoint did not return text/event-stream');
  }
  const decoder = new TextDecoder();
  const reader = response.body.getReader();
  let bytes = 0;
  let remainder = '';
  let content = '';
  let usage = null;
  let complete = false;
  let sawChoice = false;
  const calls = new Map();

  function event(raw) {
    const data = raw.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
    if (!data) return;
    if (data === '[DONE]') { complete = true; return; }
    const packet = JSON.parse(data);
    if (packet.error) throw Error('Local endpoint returned an SSE error');
    if (packet.usage) usage = readUsage(packet.usage);
    for (const choice of packet.choices || []) {
      if ((choice.index ?? 0) !== 0) continue;
      sawChoice = true;
      if (choice.finish_reason) complete = true;
      const delta = choice.delta || {};
      if (typeof delta.content === 'string' && delta.content.length) {
        content += delta.content;
        onDelta(delta.content);
      }
      for (const piece of delta.tool_calls || []) {
        if (!Number.isSafeInteger(piece.index) || piece.index < 0 || piece.index > 50) throw Error('Invalid SSE call index');
        const call = calls.get(piece.index) || { id: '', name: '', args: '' };
        if (typeof piece.id === 'string') call.id += piece.id;
        if (typeof piece.function?.name === 'string') call.name += piece.function.name;
        if (typeof piece.function?.arguments === 'string') call.args += piece.function.arguments;
        calls.set(piece.index, call);
      }
    }
  }

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > LIMITS.responseBytes) throw Error('Local model exceeded response size limit');
      remainder += decoder.decode(value, { stream: true });
      // Keep CRLF intact across chunk boundaries before splitting SSE frames.
      let match;
      while ((match = /\r?\n\r?\n/u.exec(remainder))) {
        event(remainder.slice(0, match.index).replace(/\r\n/gu, '\n'));
        remainder = remainder.slice(match.index + match[0].length);
      }
    }
    remainder += decoder.decode();
    if (remainder.trim()) event(remainder.replace(/\r\n/gu, '\n'));
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (!complete || !sawChoice) throw Error('Model stream had no valid completed response');

  const toolCalls = [...calls.entries()].sort(([a], [b]) => a - b).map(([ordinal, call]) => {
    let args;
    let argsError;
    try {
      args = JSON.parse(call.args || '{}');
      if (!args || typeof args !== 'object' || Array.isArray(args)) throw Error('Object required');
    } catch { argsError = 'invalid tool arguments'; args = {}; }
    return { id: call.id || 'call-' + ordinal, name: call.name, args, ...(argsError ? { argsError } : {}) };
  });
  return { content, toolCalls, usage, bytes };
}

function createLoopbackClient({ endpoint, model, fetchImpl, totals, clock = () => performance.now() }) {
  const url = loopback(endpoint);
  if (typeof model !== 'string' || !model.trim() || typeof fetchImpl !== 'function') throw Error('Model name and transport required');
  return (turn) => ({
    async chat(options) {
      options.signal?.throwIfAborted();
      if (turn.calls.length >= LIMITS.caseCalls || totals.calls >= LIMITS.runCalls) {
        turn.blocker = 'model call limit reached';
        throw Error(turn.blocker);
      }
      const payload = JSON.stringify({
        model,
        messages: options.messages.map(({ role, content, tool_calls, tool_call_id }) => ({ role, content, tool_calls, tool_call_id })),
        ...(options.tools?.length ? { tools: options.tools } : {}),
        ...(options.toolChoice && options.tools?.length ? { tool_choice: options.toolChoice } : {}),
        max_tokens: Math.min(options.maxTokens || LIMITS.outputTokens, LIMITS.outputTokens),
        temperature: 0, stream: true, stream_options: { include_usage: true },
      });
      const requestBytes = Buffer.byteLength(payload);
      if (requestBytes > LIMITS.requestBytes) {
        turn.blocker = 'request byte limit reached';
        throw Error(turn.blocker);
      }
      const started = clock();
      const call = { purpose: options.purpose || 'agent', requestBytes, ttftMs: null, ms: null, usage: null, error: null };
      turn.calls.push(call);
      totals.calls += 1;
      const timeout = AbortSignal.timeout(LIMITS.timeoutMs);
      const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
      try {
        const response = await fetchImpl(url, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: payload, redirect: 'error', signal,
        });
        if (!response.ok) {
          await response.body?.cancel().catch(() => {});
          throw Error('Local endpoint HTTP ' + response.status);
        }
        const result = await parseSse(response, (delta) => {
          if (call.ttftMs === null && /\S/u.test(delta)) call.ttftMs = clock() - started;
          options.onDelta?.(delta);
        });
        call.usage = result.usage;
        call.responseBytes = result.bytes;
        return {
          content: result.content, toolCalls: result.toolCalls,
          stats: result.usage ? { promptTokens: result.usage.input, completionTokens: result.usage.output, ttftMs: call.ttftMs, reasoningTokens: result.usage.reasoning }
            : { ttftMs: call.ttftMs },
        };
      } catch (error) {
        call.error = timeout.aborted ? 'model deadline' : options.signal?.aborted ? 'aborted' : String(error.message || error);
        throw error;
      } finally {
        call.ms = clock() - started;
      }
    },
  });
}

function estimate(rows, repeats = 1) {
  const reservations = Math.min(rows * repeats * LIMITS.caseCalls, LIMITS.runCalls);
  const bytes = reservations * LIMITS.requestBytes;
  const planningInput = bytes + reservations * 256;
  const output = reservations * LIMITS.outputTokens;
  return {
    scenarios: rows, repeats, maxRequests: reservations, maxPayloadBytes: bytes,
    planningInputTokens: planningInput, capOutputTokens: output, pricePerMillionUsd: REFERENCE_RATE,
    referenceCostUsd: (planningInput * REFERENCE_RATE.inputPerM + output * REFERENCE_RATE.outputPerM) / 1000000,
    pricingNote: 'Reference arithmetic only. Provider tokenizer, reasoning, markup and account rate require budget confirmation.',
  };
}

module.exports = { createLoopbackClient, loopback, parseSse, estimate, LIMITS };
