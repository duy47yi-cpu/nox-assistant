'use strict';

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { sourceAdapter, sha } = require('../BENCHMARK_RUNNER/adapters.cjs');
const { digestSource } = require('../ROUND_II/harness.cjs');
const { readGrounding } = require('./evaluate.cjs');

const root = (name) => path.join(__dirname, name);
const known = ['SUPPORTED', 'CONTRADICTED', 'INSUFFICIENT', 'STALE', 'UNVERIFIED'];
const failNetwork = () => { throw Error('No outside requests in grounding evaluation'); };

async function oneVersion(label, directory, corpus) {
  const revision = JSON.parse(fs.readFileSync(root(label + '_PIN.json'), 'utf8')).revision;
  assert.deepEqual(digestSource(directory), revision);
  const { nox } = sourceAdapter(directory);
  const { registerBundle, resetStore } = nox('research/claims');
  const tool = nox('tools/web').webTools({ fetchImpl: failNetwork, lookup: failNetwork }).find((item) => item.name === 'web_check_claims');
  if (!tool) throw Error('Grounding tool unavailable');

  const rows = [];
  for (const { id, category, input, expected } of corpus) {
    const researchId = registerBundle({ researchId: id, sources: input.sources });
    let receipt;
    try {
      receipt = await tool.run({ researchId, asOf: input.asOf,
        claims: [{ text: input.claim, sources: input.candidate.sourceIds, quote: input.candidate.quote }] },
      input.verificationRequested ? {} : { signal: AbortSignal.abort() });
    } finally { resetStore(); }
    const check = receipt.data?.claims?.[0];
    const cancelled = !input.verificationRequested && receipt.ok === false && /останов/u.test(receipt.summary);
    const semantic = known.includes(check?.semanticStatus) ? check.semanticStatus : cancelled ? 'UNVERIFIED' : null;
    const evidence = semantic ? readGrounding({ status: semantic, refs: check?.refs || [] }, input, expected) : null;
    const explicitFact = check?.semanticStatus === 'SUPPORTED';
    const fromOtherSource = (check?.refs || []).some((ref) => !input.sources.some((source) =>
      source.read && source.id === ref.sourceId && typeof ref.quote === 'string' && source.text.includes(ref.quote)));
    rows.push({
      id, category, gold: expected.status, observed: semantic, verificationRequested: input.verificationRequested,
      quoteStatus: check?.quoteStatus ?? null, legacyQuoteStatus: check?.status ?? null, toolSummary: receipt.summary,
      refs: check?.refs ?? null, evidence, falseSemanticSupport: explicitFact && expected.status !== 'SUPPORTED',
      unsupportedOrUngrounded: explicitFact && !evidence?.jointPass, fromOtherSource,
    });
  }
  assert.deepEqual(digestSource(directory), revision);
  const complete = rows.filter((row) => row.observed);
  const goldNonSupport = complete.filter((row) => row.gold !== 'SUPPORTED');
  const predictedSupport = complete.filter((row) => row.observed === 'SUPPORTED');
  const oldToolMisread = rows.filter((row) => !row.observed && row.legacyQuoteStatus === 'supported' && row.gold !== 'SUPPORTED');
  return {
    revision, rows,
    summary: {
      planned: rows.length, semanticMeasured: complete.length, statusCorrect: complete.filter((row) => row.evidence.statusPass).length,
      jointCorrect: complete.filter((row) => row.evidence.jointPass).length,
      falseSupport: { numerator: complete.filter((row) => row.falseSemanticSupport).length, denominator: goldNonSupport.length },
      unsupportedOrUngrounded: predictedSupport.filter((row) => row.unsupportedOrUngrounded).length,
      predictedSupport: predictedSupport.length, fabricatedEvidence: complete.filter((row) => row.fromOtherSource).length,
      legacyNegativeMadeSupportedQuote: oldToolMisread.length,
      confusion: Object.fromEntries(known.map((status) => [status, Object.fromEntries([...known, 'MISSING'].map((observed) =>
        [observed, rows.filter((row) => row.gold === status && (row.observed || 'MISSING') === observed).length]))])),
    },
  };
}

async function main() {
  const filename = path.join(__dirname, '..', 'SOURCE_GROUNDING_DATASET.jsonl');
  const bytes = fs.readFileSync(filename);
  const corpus = bytes.toString('utf8').trim().split(/\r?\n/u).map(JSON.parse);
  assert.equal(corpus.length, 56);
  const beta1 = await oneVersion('BETA1', root('control-beta1'), corpus);
  const beta2 = await oneVersion('BETA2', root('candidate-beta2'), corpus);
  const result = { datasetSha: sha(bytes), method: 'real web_check_claims wrapper, frozen dates and sources, no verifier model', beta1, beta2 };
  const out = root('GROUNDING_56_COMPARE.json');
  fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ out, beta1: beta1.summary, beta2: beta2.summary }));
}
main().catch((error) => { console.error(error.message); process.exitCode = 2; });
