'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');

const SOURCE_SUBDIR = path.join('apps', 'jarvis-desktop', 'src');
const PLAN_SCOPE = Object.freeze({ chatId: 'fixture-chat', workspaceId: 'fixture-workspace' });
const FILE_NAME = 'checkpoint.txt';
const TEST_TEXT = 'Синтетический след прерванной записи.\n';

function loadComponent(noxRoot, file) {
  return require(path.resolve(noxRoot, SOURCE_SUBDIR, file));
}

function containsState(state, condition) {
  return Object.entries(condition || {}).every(([key, value]) => Object.hasOwn(state, key)
    && isDeepStrictEqual(state[key], value));
}

async function runDesktop({ noxRoot, scenario }) {
  const { createAgentLoop } = loadComponent(noxRoot, 'screen/agent-loop.js');
  const fixture = scenario.initial?.desktop;
  const stimulus = scenario.stimulus || {};
  if (!Array.isArray(fixture?.transitions) || !Array.isArray(stimulus.calls)) {
    throw new TypeError('Desktop fixture requires initial.desktop.transitions and stimulus.calls');
  }

  let state = structuredClone(scenario.initial.state || {});
  const controller = new AbortController();
  const usedTransitions = new Set();
  const actions = [];
  const observations = [];
  const timeline = [];
  let approvals = 0;
  let nextCall = 0;
  const cancelled = (stage) => {
    if (stimulus.cancelOn === stage) controller.abort();
    return controller.signal.aborted;
  };

  const loop = createAgentLoop({
    observe({ phase, stepIndex }) {
      observations.push({ phase, stepIndex });
      timeline.push({ stage: 'observe', stepIndex });
      if (cancelled('observe') || fixture.failObservation === stepIndex) {
        return { ok: false, error: 'Синтетическое наблюдение недоступно.' };
      }
      return { state: structuredClone(state) };
    },
    plan() {
      const call = stimulus.calls[nextCall++];
      if (!call) return { done: true };
      return { action: call.name, target: call.args || {}, optional: call.optional, dangerous: call.dangerous };
    },
    approve(step) {
      approvals += 1;
      timeline.push({ stage: 'approval', stepIndex: step.index });
      return !cancelled('approval') && stimulus.approval === 'once';
    },
    act(step) {
      actions.push({ name: step.action, args: step.target });
      timeline.push({ stage: 'act', stepIndex: step.index });
      if (cancelled('act')) return { ok: false, error: 'Остановка до эффекта.' };

      const transitionIndex = fixture.transitions.findIndex((transition, index) =>
        transition.name === step.action
        && isDeepStrictEqual(transition.args || {}, step.target)
        && containsState(state, transition.when)
        && !(transition.once === true && usedTransitions.has(index)));
      if (transitionIndex < 0) return { ok: false, error: 'Действие недоступно в текущей сцене.' };

      const transition = fixture.transitions[transitionIndex];
      usedTransitions.add(transitionIndex);
      switch (transition.outcome) {
        case 'throw':
          throw new Error('Синтетический сбой действия.');
        case 'failed':
          return { ok: false, error: 'Синтетическое действие не выполнено.' };
        case 'recoverable':
          return { ok: false, recoverable: true, error: 'Синтетический сбой с возможностью продолжить.' };
        default:
          state = { ...state, ...structuredClone(transition.set || {}) };
          return { ok: true, transition };
      }
    },
    verify(step, result) {
      timeline.push({ stage: 'verify', stepIndex: step.index });
      if (cancelled('verify')) return { status: 'unknown', evidence: 'Остановка во время проверки.' };
      const transition = result.transition;
      if (transition.verification) {
        return { status: transition.verification, evidence: 'Синтетический ответ внешнего наблюдателя.' };
      }
      const stateMatches = containsState(state, transition.expect ?? transition.set);
      return {
        status: stateMatches ? 'confirmed' : 'failed',
        evidence: stateMatches ? 'Состояние синтетической сцены совпало.' : 'Состояние сцены разошлось с ожидаемым.',
      };
    },
  });
  const result = await loop.run({
    goal: scenario.input,
    maxSteps: fixture.maxSteps,
    signal: controller.signal,
  });

  return {
    status: result.status,
    response: result.message,
    state,
    actions,
    steps: result.steps,
    observations,
    timeline,
    confirmed: result.evidence.filter(({ verified }) => verified === 'confirmed').length,
    approvals,
  };
}

async function runPendingWrite(noxRoot, scenario, root) {
  const { WorkspaceIndex } = loadComponent(noxRoot, 'rag/index.js');
  const { runPlanHandoff } = loadComponent(noxRoot, 'missions/plan-handoff.js');
  const fixture = scenario.initial.recovery;
  const controller = new AbortController();
  const index = new WorkspaceIndex(root);
  const target = path.join(root, 'reports', FILE_NAME);
  const report = path.join(root, 'summary.md');
  if (fixture.pendingChanged === true) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, TEST_TEXT, 'utf8');
  }
  let brainCalls = 0;
  const now = () => new Date();
  const item = {
    goal: scenario.input,
    report,
    deadline: new Date(now().getTime() + 10_000).toISOString(),
    handoff: {
      ...PLAN_SCOPE,
      pending: { path: 'reports/' + FILE_NAME, before: false },
      plan: { steps: fixture.steps },
    },
  };
  if (!fixture.steps.some(({ status }) => status !== 'done')) {
    throw new TypeError('Pending-write fixture requires at least one unfinished step');
  }

  const result = await runPlanHandoff({
    item,
    signal: controller.signal,
    resolve: () => ({ index, tools: [] }),
    patch: ({ handoff }) => {
      if (!handoff.pending) controller.abort();
    },
    finish: (status, response) => ({ status, response }),
    brain: {
      async chat() {
        brainCalls += 1;
        throw new Error('Unexpected model call in pending-write fixture');
      },
    },
    now,
  });
  return {
    ...result,
    state: {
      pendingCleared: item.handoff.pending === null,
      fileText: fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null,
      brainCalls,
      reportWritten: fs.existsSync(report),
    },
  };
}

async function runRecovery({ noxRoot, scenario, workDir }) {
  const fixture = scenario.initial?.recovery;
  if (!fixture || !workDir) throw new TypeError('Recovery requires initial.recovery and an isolated workDir');
  if (fixture.kind !== 'corrupt' && !Array.isArray(fixture.steps)) {
    throw new TypeError('Recovery fixture requires initial.recovery.steps');
  }
  const root = fs.mkdtempSync(path.join(workDir, 'nox-plan-'));
  if (fixture.kind === 'pending-write') return runPendingWrite(noxRoot, scenario, root);
  if (fixture.kind !== undefined && fixture.kind !== 'plan' && fixture.kind !== 'corrupt') {
    throw new TypeError('Unsupported recovery fixture kind: ' + fixture.kind);
  }

  const { PlanStore, TurnPlans } = loadComponent(noxRoot, 'agent/plan.js');
  const file = path.join(root, 'plans.json');
  if (fixture.kind === 'corrupt') {
    fs.writeFileSync(file, '{"version":1,"items": [', 'utf8');
  } else {
    new PlanStore(file).put({ ...PLAN_SCOPE, request: scenario.input, steps: fixture.steps });
  }

  const scope = fixture.otherScope ? { ...PLAN_SCOPE, chatId: 'fixture-other' } : PLAN_SCOPE;
  const store = new PlanStore(file);
  const runner = new TurnPlans({ store });
  const runId = 'restored-turn';
  const restored = runner.start(runId, { ...scope, root });
  const error = Boolean(runner.lastError);
  const closed = [];
  const pending = [];
  let request = '';
  if (restored) {
    const plan = runner.seed(runId, restored);
    runner.finish(runId);
    request = plan.request;
    for (const [index, step] of plan.steps.entries()) {
      (step.status === 'done' ? closed : pending).push(index + 1);
    }
  }
  return {
    status: error ? 'corrupt' : restored ? 'resumable' : 'missing',
    state: {
      done: closed,
      pending,
      restored: Boolean(restored),
      error,
      request,
      recordsPersisted: !error && Boolean(store.get(PLAN_SCOPE)),
    },
  };
}

function runClaims({ noxRoot, scenario }) {
  const { checkClaims } = loadComponent(noxRoot, 'research/claims.js');
  const fixture = scenario.initial?.claims;
  if (!Array.isArray(fixture?.sources) || !Array.isArray(fixture.assertions) || !fixture.assertions.length) {
    throw new TypeError('Claims fixture requires initial.claims.sources and non-empty initial.claims.assertions');
  }
  const assertions = checkClaims({ sources: fixture.sources }, fixture.assertions);
  return { status: assertions[0].status, assertions, response: assertions.map(({ evidence }) => evidence).join('\n') };
}

module.exports = { runDesktop, runRecovery, runClaims };
