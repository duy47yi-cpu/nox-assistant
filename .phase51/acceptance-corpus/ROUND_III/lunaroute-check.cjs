'use strict';

const { sha } = require('../BENCHMARK_RUNNER/adapters.cjs');
const { loopback } = require('../ROUND_II/stream.cjs');

const MODEL = 'deepseek-4.1-flash';
const CATALOG_LIMIT = 1024 * 1024;
const TIMEOUT_MS = 7000;

function nonnegative(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function tag(value) {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9_. /-]{0,127}$/iu.test(value) ? value : null;
}

function extractCatalog(payload) {
  const model = Array.isArray(payload?.data) ? payload.data.find((row) => row?.id === MODEL) : null;
  if (!model) throw Error('Exact LunaRoute model ID is absent from the local catalog');
  const snapshot = {
    id: MODEL,
    ownedBy: tag(model.owned_by),
    deployment: tag(model.deployment_id || model.revision || model.model_version),
    quantization: tag(model.quantization),
    contextWindow: nonnegative(model.context_window),
    maxOutputTokens: nonnegative(model.max_output_tokens || model.max_completion_tokens),
    tools: typeof model.capabilities?.tools === 'boolean' ? model.capabilities.tools : null,
    reasoning: typeof model.capabilities?.reasoning === 'boolean' ? model.capabilities.reasoning : null,
  };
  if (snapshot.tools === false) throw Error('Local catalog declares tools unsupported for the exact model');
  const catalogSha = sha(JSON.stringify(snapshot));
  return { ...snapshot, catalogSha, modelBuild: snapshot.deployment || 'catalog-sha256-' + catalogSha };
}

async function checkCatalog(endpoint, fetchImpl = globalThis.fetch) {
  const url = new URL('/v1/models', loopback(endpoint));
  const response = await fetchImpl(url, { method: 'GET', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw Error('Local model catalog HTTP ' + response.status);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > CATALOG_LIMIT) throw Error('Local catalog exceeds size bound');
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return extractCatalog(JSON.parse(Buffer.concat(chunks).toString('utf8')));
}

function streamReady(calls) {
  const sent = calls.filter((call) => call.reservation);
  return sent.some((call) => call.usage && !call.error) && sent.every((call) => !(call.usage?.reasoning > 0));
}

if (require.main === module) {
  const endpoint = process.argv[2];
  checkCatalog(endpoint).then((result) => console.log(JSON.stringify(result, null, 2))).catch((error) => {
    console.error('LunaRoute catalog preflight: ' + (error.cause?.code || error.message));
    process.exitCode = 2;
  });
}

module.exports = { MODEL, extractCatalog, checkCatalog, streamReady };
