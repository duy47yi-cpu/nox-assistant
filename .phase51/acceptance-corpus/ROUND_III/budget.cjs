'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { sha } = require('../BENCHMARK_RUNNER/adapters.cjs');
const { createLoopbackClient, loopback, LIMITS } = require('../ROUND_II/stream.cjs');
const { CAPS } = require('./plan.cjs');
const { MODEL } = require('./lunaroute-check.cjs');

const SCALE = 1e9;
const DEEPINFRA_MODEL = 'deepseek-ai/DeepSeek-V4.1-Flash-1017';
const DEEPINFRA_BUILD = 'deepinfra-v4.1-flash-1017-standard-reasoning-off';
const LIST_RATE = Object.freeze({ inputNanoUsd: 200, outputNanoUsd: 600 });

function backendSpec({ endpoint, model, modelBuild, profile, approval }) {
  const target = loopback(endpoint).href;
  if (!model || !modelBuild || !['local', 'metered-relay', 'lunaroute-included'].includes(profile)) throw Error('Pin model and deployment');
  if (profile === 'local') return { endpoint: target, model, modelBuild, profile, inputNanoUsd: 0, outputNanoUsd: 0, capUsd: 0 };
  const checked = Date.parse(approval?.verifiedAt);
  if (profile === 'lunaroute-included') {
    if (model !== MODEL || approval?.approved !== true || approval.provider !== 'lunaroute' || approval.endpoint !== target ||
        approval.model !== model || approval.modelBuild !== modelBuild || approval.maxRequests !== CAPS.combined || approval.maxUsd !== CAPS.maxUsd ||
        approval.hostedInferenceIncluded !== true || approval.externalProviderFallback !== false || approval.meteredTools !== false ||
        !Number.isFinite(checked) || checked > Date.now() + 60000 || Date.now() - checked > 86400000) {
      throw Error('LunaRoute needs verified included inference, explicit scope and disabled external billing routes');
    }
    return { endpoint: target, model, modelBuild, profile, inputNanoUsd: 0, outputNanoUsd: 0, capUsd: 0,
      thinking: 'disabled', meteredTools: false, externalProviderFallback: false };
  }
  if (approval?.approved !== true || approval.maxRequests !== CAPS.combined || approval.maxUsd !== CAPS.maxUsd ||
      approval.endpoint !== target || approval.model !== model || approval.modelBuild !== modelBuild ||
      approval.hardLimitVerified !== true || !(approval.hardLimitUsd > 0 && approval.hardLimitUsd <= CAPS.maxUsd) ||
      !Number.isFinite(checked) || checked > Date.now() + 60000 || Date.now() - checked > 86400000 ||
      approval.inputPerMillionUsd !== 0.20 || approval.outputPerMillionUsd !== 0.60 ||
      typeof approval.receipt !== 'string' || !approval.receipt.trim()) {
    throw Error('Metered relay requires recorded owner consent, verified rate and isolated provider-side cap');
  }
  if (approval.provider === 'deepinfra' && (model !== DEEPINFRA_MODEL || modelBuild !== DEEPINFRA_BUILD || approval.serviceTier !== 'standard')) {
    throw Error('DeepInfra requires the pinned model build and Standard rate');
  }
  return { endpoint: target, model, modelBuild, profile, ...LIST_RATE, capUsd: approval.hardLimitUsd,
    ...(approval.provider === 'deepinfra' ? { provider: 'deepinfra', reasoningEffort: 'none', serviceTier: 'standard' } : {}) };
}

function openLedger(directory, identity, version) {
  const lock = path.join(directory, 'campaign.lock');
  const descriptor = fs.openSync(lock, 'wx');
  const filename = path.join(directory, 'requests.jsonl');
  try {
    const bytes = fs.existsSync(filename) ? fs.readFileSync(filename, 'utf8') : '';
    if (bytes && !bytes.endsWith('\n')) throw Error('Incomplete ledger record; reconcile before continuing');
    const entries = bytes.split('\n').filter(Boolean).map(JSON.parse);
    if (entries.some((entry, i) => entry.seq !== i + 1)) throw Error('Ledger sequence mismatch');
    function append(record) {
      const entry = { seq: entries.length + 1, at: new Date().toISOString(), ...record };
      const fd = fs.openSync(filename, 'a');
      try {
        fs.writeFileSync(fd, JSON.stringify(entry) + '\n');
        fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
      entries.push(entry);
      return entry;
    }
    const idHash = sha(JSON.stringify(identity));
    if (entries.length && entries[0].identity !== idHash) throw Error('Campaign identity changed (plan, model or backend)');
    if (!entries.length) append({ kind: 'campaign', identity: idHash });
    const reservations = () => entries.filter((entry) => entry.kind === 'reservation');

    return {
      reserve(caseId, requestBytes, outputLimit, caseCap, bodySha = null) {
        if (entries.some((entry) => entry.kind === 'halt')) throw Error('Ledger halted; reconcile usage');
        const all = reservations();
        const here = all.filter((entry) => entry.version === version);
        if (all.length >= CAPS.combined || here.length >= CAPS.perVersion ||
            here.filter((entry) => entry.caseId === caseId).length >= caseCap) throw Error('Request budget exhausted');
        if (!Number.isSafeInteger(requestBytes) || requestBytes > CAPS.requestBytes ||
            !Number.isSafeInteger(outputLimit) || outputLimit < 1 || outputLimit > CAPS.outputTokens) throw Error('Token envelope exceeded');
        const reservedNanoUsd = CAPS.inputAllowance * identity.backend.inputNanoUsd + outputLimit * identity.backend.outputNanoUsd;
        if (all.reduce((sum, entry) => sum + entry.reservedNanoUsd, 0) + reservedNanoUsd > Math.round(identity.backend.capUsd * SCALE)) {
          throw Error('Cost reservation would exceed approved budget');
        }
        return append({ kind: 'reservation', version, caseId, requestBytes, outputLimit, reservedNanoUsd, bodySha });
      },
      settle(entry, usage, error) {
        append({ kind: 'usage', reservation: entry.seq, usage, error });
        if (entry.reservedNanoUsd && usage && (usage.input > CAPS.inputAllowance || usage.output > entry.outputLimit)) {
          append({ kind: 'halt', reservation: entry.seq, reason: 'Provider usage exceeds reservation envelope' });
          throw Error('Provider usage exceeds reservation envelope');
        }
      },
      summary() {
        const all = reservations();
        return {
          reservationsCampaign: all.length, reservationsVersion: all.filter((entry) => entry.version === version).length,
          reserveUsdCampaign: all.reduce((sum, entry) => sum + entry.reservedNanoUsd, 0) / SCALE,
        };
      },
      close() { fs.closeSync(descriptor); fs.unlinkSync(lock); },
    };
  } catch (error) {
    fs.closeSync(descriptor);
    fs.unlinkSync(lock);
    throw error;
  }
}

function meteredBrain({ backend, ledger, id, version, callCap, totals, telemetry, request }) {
  let reservation = null;
  const client = createLoopbackClient({
    endpoint: backend.endpoint, model: backend.model, totals,
    async fetchImpl(url, options) {
      const payload = JSON.parse(options.body);
      const luna = backend.profile === 'lunaroute-included';
      const deep = backend.provider === 'deepinfra';
      const body = luna ? JSON.stringify({ ...payload, thinking: { type: 'disabled' } }) : deep
        ? JSON.stringify({ ...payload, reasoning_effort: 'none', chat_template_kwargs: { thinking: false } }) : options.body;
      try { reservation = ledger.reserve(id, Buffer.byteLength(body), payload.max_tokens, callCap, sha(body)); }
      catch (error) { telemetry.blocker = error.message; throw error; }
      if (deep) return request(url, { ...options, body, headers: { ...options.headers, 'x-nox-bench-reservation': String(reservation.seq) } });
      if (!luna) return request(url, options);
      const session = 'nox-rd3-' + version + '-' + id;
      const response = await request(url, { ...options, body, headers: { ...options.headers,
        'x-lunaroute-session': session, 'lunaroute-session-id': session, 'lunaroute-agent': 'nox-benchmark/3',
      } });
      const call = telemetry.calls.at(-1);
      const queueMs = response.headers.get('x-lunaroute-queue-ms');
      if (queueMs && /^\d{1,9}$/u.test(queueMs)) call.providerQueueMs = Number(queueMs);
      return response;
    },
  })(telemetry);
  return {
    async chat(options) {
      if (telemetry.calls.length >= callCap || telemetry.blocker) throw Error(telemetry.blocker ||= 'Scenario model-call cap reached');
      reservation = null;
      try { return await client.chat(options); }
      finally {
        const sent = reservation;
        reservation = null;
        if (sent) {
          const call = telemetry.calls.at(-1);
          call.reservation = sent.seq;
          ledger.settle(sent, call.usage, call.error);
        }
      }
    },
  };
}

function costs(rows, backend) {
  const calls = rows.flatMap((row) => row.telemetry?.calls || []).filter((call) => call.reservation);
  const measured = calls.filter((call) => call.usage);
  const input = measured.reduce((sum, call) => sum + call.usage.input, 0);
  const output = measured.reduce((sum, call) => sum + call.usage.output, 0);
  const priced = measured.filter((call) => Number.isFinite(call.usage.providerEstimatedCostUsd));
  return {
    requests: calls.length, callsWithUsage: measured.length, usageComplete: calls.length > 0 && calls.length === measured.length,
    inputTokensMeasured: measured.length ? input : null, outputTokensMeasured: measured.length ? output : null,
    callsWithProviderCostEstimate: priced.length,
    providerEstimatedCostUsd: priced.length ? priced.reduce((sum, call) => sum + call.usage.providerEstimatedCostUsd, 0) : null,
    uncachedListCostUsdMeasured: measured.length ? (input * backend.inputNanoUsd + output * backend.outputNanoUsd) / SCALE : null,
  };
}

if (LIMITS.requestBytes !== CAPS.requestBytes || LIMITS.outputTokens !== CAPS.outputTokens) throw Error('Round II transport limits changed');

module.exports = { backendSpec, openLedger, meteredBrain, costs };
