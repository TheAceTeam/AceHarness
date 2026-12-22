import { activityExcerpt } from "../../shared/agent-activity.js";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { assertWorkflowTaskDetails, compileWorkflow, parseWorkflowVerdict, readWorkflowRoute } from "./workflow-dsl.js";
import { recordBlocker, resolveBlocker } from "../tasklist.js";
import { defaultRoleAvatar } from "../../shared/types.js";
function publicRun(run) {
  const { roleBindings, ...details } = structuredClone(run);
  return {
    ...details,
    roleBindings: roleBindings && Object.fromEntries(Object.entries(roleBindings).map(([reference, role]) => {
      const { id, name, avatar, category } = role;
      return [reference, { id, name, avatar: avatar ?? defaultRoleAvatar(id), category }];
    }))
  };
}
function applyInitialRoutes(definition, routes) {
  if (!Array.isArray(routes)) throw new Error("\u5DE5\u4F5C\u6D41\u6A21\u578B\u5206\u914D\u5E94\u4E3A\u5217\u8868");
  const assigned = /* @__PURE__ */ new Set();
  for (const item of routes) {
    const { stateId, stepId, provider, model, reasoningEffort } = item ?? {};
    if (typeof stateId !== "string" || typeof stepId !== "string" || !Object.hasOwn(definition.states, stateId)) {
      throw new Error("\u8BF7\u4E3A\u6A21\u578B\u5206\u914D\u63D0\u4F9B\u6B63\u786E\u7684\u72B6\u6001\u548C\u4EFB\u52A1 ID");
    }
    const key = `${stateId}/${stepId}`;
    const step = definition.states[stateId].steps.find(({ id }) => id === stepId);
    if (!step) throw new Error(`\u627E\u4E0D\u5230\u6A21\u578B\u5206\u914D\u5BF9\u5E94\u7684\u4EFB\u52A1 ${key}`);
    if (assigned.has(key)) throw new Error(`\u4EFB\u52A1 ${key} \u7684\u6A21\u578B\u5206\u914D\u91CD\u590D`);
    assigned.add(key);
    step.route = readWorkflowRoute({ provider, model, reasoningEffort }, key);
  }
}
const unloadMessage = "ACEHarness \u5DF2\u5378\u8F7D\u6216\u91CD\u65B0\u52A0\u8F7D\u3002\u8BF7\u786E\u8BA4\u5173\u8054\u7684\u5B50\u4F1A\u8BDD\u540E\u91CD\u8BD5\u3002";
function at() {
  return (/* @__PURE__ */ new Date()).toISOString();
}
function hasConfiguredRoutes(definition) {
  return Object.values(definition.states).every(({ steps }) => steps.every(({ route }) => route));
}
function message(error) {
  return error instanceof Error ? error.message : String(error);
}
function event(run, detail, time = at()) {
  run.updatedAt = time;
  run.events.push({ ...detail, sequence: run.events.length + 1, at: time });
}
function current(run) {
  return run.visits.at(-1);
}
function enter(run, state, time = at()) {
  run.approval = void 0;
  run.currentState = state.id;
  const visit = { id: randomUUID(), stateId: state.id, enteredAt: time, attempts: [] };
  run.visits.push(visit);
  event(run, { type: "state.entered", visitId: visit.id, stateId: state.id }, time);
  if (state.kind === "approval") {
    const approval = { id: randomUUID(), visitId: visit.id, stateId: state.id, message: state.approval, requestedAt: time };
    run.approval = approval;
    visit.approval = approval;
    run.status = "waiting_approval";
    event(run, { type: "approval.requested", visitId: visit.id, stateId: state.id, approvalId: approval.id }, time);
  }
  if (state.kind === "final") {
    run.status = state.final === "success" ? "succeeded" : "failed";
    visit.exitedAt = time;
    event(run, { type: "run.finished", status: run.status, visitId: visit.id, stateId: state.id }, time);
  }
}
function advance(run, result) {
  if (run.transitions >= run.definition.maxTransitions) {
    interrupt(run, `\u5DF2\u8FBE\u5230\u6700\u5927\u72B6\u6001\u8F6C\u79FB\u6B21\u6570 ${run.definition.maxTransitions}`);
    return;
  }
  const visit = current(run);
  const nextState = run.definition.states[visit.stateId].on[result];
  const time = at();
  visit.transition = result;
  visit.exitedAt = time;
  run.status = "running";
  run.transitions += 1;
  event(run, { type: "state.transitioned", visitId: visit.id, stateId: visit.stateId, nextState, result }, time);
  enter(run, run.definition.states[nextState], time);
}
function finishOpenAttempt(run, visit, attempt, status, time, error) {
  attempt.status = status;
  attempt.finishedAt = time;
  attempt.error = error;
  event(run, {
    type: "step.finished",
    visitId: visit.id,
    stateId: visit.stateId,
    stepId: attempt.stepId,
    attemptId: attempt.id,
    wave: attempt.wave,
    sessionId: attempt.sessionId,
    status,
    error
  }, time);
}
function interrupt(run, error) {
  const time = at();
  const visit = current(run);
  for (const item of visit.attempts) {
    if (item.status === "running") finishOpenAttempt(run, visit, item, "interrupted", time, error);
  }
  run.status = "interrupted";
  run.error = error;
  run.approval = void 0;
  event(run, { type: "run.interrupted", status: run.status, visitId: visit.id, stateId: visit.stateId, error }, time);
}
function cancelled(run) {
  const time = at();
  const visit = current(run);
  for (const item of visit.attempts) {
    if (item.status === "running") finishOpenAttempt(run, visit, item, "cancelled", time);
  }
  run.status = "cancelled";
  run.approval = void 0;
  run.error = void 0;
  visit.exitedAt = time;
  event(run, { type: "run.finished", status: run.status, visitId: visit.id, stateId: visit.stateId }, time);
}
function previousOutputs(run) {
  return run.visits.flatMap((visit) => visit.attempts.flatMap((attempt) => attempt.status === "succeeded" ? [{
    stateId: visit.stateId,
    visitId: visit.id,
    stepId: attempt.stepId,
    sessionId: attempt.sessionId,
    output: attempt.output ?? ""
  }] : []));
}
class WorkflowEngine {
  constructor(options) {
    this.options = options;
  }
  options;
  runs = /* @__PURE__ */ new Map();
  workers = /* @__PURE__ */ new Map();
  subscribers = /* @__PURE__ */ new Set();
  publishedRevisions = /* @__PURE__ */ new Map();
  sequence = 0;
  loaded;
  queue = Promise.resolve();
  disposal;
  async recover() {
    await mkdir(this.options.directory, { recursive: true });
    const entries = await readdir(this.options.directory, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
      const run = JSON.parse(await readFile(join(this.options.directory, entry.name), "utf8"));
      if (run?.version !== 1 || typeof run.id !== "string" || entry.name !== run.id + ".json" || !Array.isArray(run.events) || !Array.isArray(run.visits) || !current(run)) {
        throw new Error(`\u65E0\u6CD5\u8BFB\u53D6\u5DE5\u4F5C\u6D41\u8FD0\u884C\u8BB0\u5F55 ${entry.name}`);
      }
      this.publishedRevisions.set(run.id, run.events.length);
      this.sequence += run.events.length;
      if (run.status === "running" || run.status === "cancelling") {
        interrupt(run, "Host \u5DF2\u91CD\u542F\u3002\u8BF7\u5148\u786E\u8BA4\u5173\u8054\u7684\u5B50\u4F1A\u8BDD\uFF0C\u518D\u91CD\u8BD5\u6216\u53D6\u6D88\u3002");
        await this.save(run);
      } else {
        this.runs.set(run.id, run);
      }
    }
  }
  ready() {
    this.loaded ??= this.recover().catch((error) => {
      this.loaded = void 0;
      throw error;
    });
    return this.loaded;
  }
  async mutate(operation) {
    await this.ready();
    const next = this.queue.then(operation);
    this.queue = next.catch(() => void 0);
    return next;
  }
  async save(run) {
    const path = join(this.options.directory, run.id + ".json");
    const temporary = path + "." + randomUUID() + ".tmp";
    try {
      await writeFile(temporary, JSON.stringify(run), { encoding: "utf8", mode: 384 });
      for (let retries = 0; ; retries += 1) {
        try {
          await rename(temporary, path);
          break;
        } catch (error) {
          const code = error.code;
          if (process.platform !== "win32" || retries >= 3 || code !== "EPERM" && code !== "EBUSY") throw error;
          await delay(20 * (retries + 1));
        }
      }
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => void 0);
      throw error;
    }
    this.runs.set(run.id, run);
    this.publishChanges(run);
  }
  publishChanges(run) {
    const published = this.publishedRevisions.get(run.id) ?? 0;
    const revision = run.events.length;
    if (revision <= published) return;
    const change = {
      sequence: ++this.sequence,
      runId: run.id,
      revision,
      summary: this.summarize(run)
    };
    this.publishedRevisions.set(run.id, revision);
    for (const subscriber of this.subscribers) {
      try {
        subscriber(change);
      } catch (error) {
        console.error("ACEHarness workflow subscriber failed", error);
      }
    }
    try {
      this.options.reportProgress?.(run, run.events.slice(published));
    } catch (error) {
      console.error("ACEHarness workflow progress reporter failed", error);
    }
  }
  async subscribe(listener) {
    this.ensureOpen();
    await this.ready();
    this.ensureOpen();
    this.subscribers.add(listener);
    let subscribed = true;
    return {
      sequence: this.sequence,
      runs: this.recentSummaries(),
      unsubscribe: () => {
        if (!subscribed) return;
        subscribed = false;
        this.subscribers.delete(listener);
      }
    };
  }
  read(id, sessionId) {
    const run = this.runs.get(id);
    if (!run || sessionId !== void 0 && run.sessionId !== sessionId) throw new Error("\u627E\u4E0D\u5230\u5DE5\u4F5C\u6D41\u8FD0\u884C");
    return structuredClone(run);
  }
  ensureOpen() {
    if (this.disposal) throw new Error("ACEHarness \u6B63\u5728\u5378\u8F7D\uFF0C\u8BF7\u91CD\u65B0\u6253\u5F00\u5DE5\u4F5C\u6D41");
  }
  async prepareStart(input, edited) {
    this.ensureOpen();
    if (!input.sessionId || !input.cwd) throw new Error("\u8BF7\u4ECE\u5DF2\u6253\u5F00\u7684 DSH \u5DE5\u4F5C\u533A\u4F1A\u8BDD\u542F\u52A8\u5DE5\u4F5C\u6D41");
    const definition = edited ? structuredClone(edited) : compileWorkflow(input.source, { requireTasklistPlan: input.requireTasklistPlan });
    if (input.requireTasklistPlan) assertWorkflowTaskDetails(definition);
    if (!edited && input.routes !== void 0) applyInitialRoutes(definition, input.routes);
    if (input.requireExplicitRoutes && !hasConfiguredRoutes(definition)) {
      throw new Error("Workflow mode requires an explicit provider and model route for every node.");
    }
    const objective = input.objective?.trim() || void 0;
    const roleBindings = await this.options.prepare({ ...input, definition });
    const definitionHash = createHash("sha256").update(JSON.stringify({ definition, roleBindings })).digest("hex");
    return { ...input, definition, definitionHash, objective, roleBindings };
  }
  async startConfirmed(input, confirmation, signal) {
    this.ensureOpen();
    return this.mutate(async () => {
      this.ensureOpen();
      signal.throwIfAborted();
      const { definition, definitionHash, objective, roleBindings } = input;
      const existing = [...this.runs.values()].find((run2) => run2.sessionId === input.sessionId && (run2.confirmation?.id === confirmation.id || confirmation.callId && run2.confirmation?.callId === confirmation.callId || run2.confirmation && run2.cwd === input.cwd && run2.definitionHash === definitionHash && run2.objective === objective && run2.langxSource === input.langxSource && (run2.status === "running" || run2.status === "waiting_approval" || run2.status === "cancelling")));
      if (existing) return publicRun(existing);
      const time = at();
      const run = {
        version: 1,
        id: randomUUID(),
        source: input.source,
        sessionId: input.sessionId,
        cwd: input.cwd,
        definition,
        ...input.langxSource === void 0 ? {} : { langxSource: input.langxSource },
        objective,
        definitionHash,
        confirmation,
        roleBindings: structuredClone(roleBindings),
        status: "running",
        currentState: definition.initial,
        transitions: 0,
        visits: [],
        events: [],
        createdAt: time,
        updatedAt: time
      };
      event(run, { type: "run.started", sessionId: run.sessionId }, time);
      enter(run, definition.states[definition.initial], time);
      await this.save(run);
      this.schedule(run);
      return publicRun(run);
    });
  }
  async activation(sessionId) {
    this.ensureOpen();
    await this.ready();
    const run = [...this.runs.values()].reverse().filter((item) => item.sessionId === sessionId && item.confirmation).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (!run) return null;
    return { id: run.id, createdAt: run.createdAt, active: ["running", "waiting_approval", "cancelling"].includes(run.status) };
  }
  async confirmedCall(sessionId, callId) {
    this.ensureOpen();
    await this.ready();
    const run = [...this.runs.values()].find((item) => item.sessionId === sessionId && item.confirmation?.callId === callId);
    return run && publicRun(run);
  }
  async list(sessionId) {
    this.ensureOpen();
    await this.ready();
    return [...this.runs.values()].filter((run) => run.sessionId === sessionId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(publicRun);
  }
  async listActiveSummaries() {
    this.ensureOpen();
    await this.ready();
    return this.recentSummaries(true);
  }
  recentSummaries(activeOnly = false) {
    const visibleStatuses = /* @__PURE__ */ new Set(["running", "waiting_approval", "cancelling", "interrupted"]);
    return [...this.runs.values()].filter((run) => !activeOnly || visibleStatuses.has(run.status)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 50).map((run) => this.summarize(run));
  }
  summarize(run) {
    const agents = /* @__PURE__ */ new Map();
    const latestApproval = run.visits.findLast((visit) => visit.approval)?.approval;
    for (const visit of run.visits) {
      const state = run.definition.states[visit.stateId];
      const steps = new Map(state.steps.map((step) => [step.id, step]));
      for (const step of state.steps) {
        if (visit.id !== current(run).id || visit.attempts.some((attempt) => attempt.stepId === step.id)) continue;
        const role = run.roleBindings?.[step.agent];
        agents.set(`${visit.id}\0${step.id}`, {
          visitId: visit.id,
          stateId: visit.stateId,
          stepId: step.id,
          roleId: role?.id ?? step.agent,
          roleName: role?.name ?? step.agent,
          roleAvatar: role?.avatar ?? defaultRoleAvatar(role?.id ?? step.agent),
          ...step.route ? { provider: step.route.provider } : {},
          task: step.task,
          ...step.deliverable ? { deliverable: step.deliverable } : {},
          dependsOn: step.dependsOn,
          status: "pending",
          wave: step.wave,
          attempt: visit.attempts.filter((attempt) => attempt.stepId === step.id).length + 1
        });
      }
      for (const attempt of visit.attempts) {
        const step = steps.get(attempt.stepId);
        if (!step) continue;
        const key = `${visit.id}\0${step.id}`;
        const existing = agents.get(key);
        if (existing && existing.attempt >= attempt.number) continue;
        const role = run.roleBindings?.[step.agent];
        agents.set(key, {
          visitId: visit.id,
          stateId: visit.stateId,
          stepId: step.id,
          roleId: role?.id ?? step.agent,
          roleName: role?.name ?? step.agent,
          roleAvatar: role?.avatar ?? defaultRoleAvatar(role?.id ?? step.agent),
          ...step.route ? { provider: step.route.provider } : {},
          task: step.task,
          ...step.deliverable ? { deliverable: step.deliverable } : {},
          dependsOn: step.dependsOn,
          status: attempt.status,
          ...attempt.sessionId === void 0 ? {} : { sessionId: attempt.sessionId },
          ...attempt.output ? { output: activityExcerpt(attempt.output) } : {},
          wave: attempt.wave,
          attempt: attempt.number
        });
      }
    }
    const graph = {
      initial: run.definition.initial,
      states: Object.values(run.definition.states).map(({ id, kind, final }) => ({ id, kind, ...final ? { final } : {} })),
      transitions: Object.entries(run.definition.states).flatMap(([from, state]) => Object.entries(state.on).map(([event2, to]) => ({ from, to, event: event2 })))
    };
    const lastTransitionEvent = run.events.findLast(({ type }) => type === "state.transitioned");
    return {
      id: run.id,
      workflowId: run.definition.id,
      status: run.status,
      currentState: run.currentState,
      updatedAt: run.updatedAt,
      revision: run.events.length,
      parentSessionId: run.sessionId,
      agents: [...agents.values()],
      graph,
      ...lastTransitionEvent?.stateId && lastTransitionEvent.nextState ? {
        lastTransition: { from: lastTransitionEvent.stateId, to: lastTransitionEvent.nextState, sequence: lastTransitionEvent.sequence }
      } : {},
      ...latestApproval ? {
        approvalState: {
          stateId: latestApproval.stateId,
          status: run.status === "waiting_approval" && run.approval?.id === latestApproval.id ? "waiting_approval" : latestApproval.decision === "approved" ? "approved" : latestApproval.decision === "rejected" ? "rejected" : "waiting_approval"
        }
      } : {}
    };
  }
  async get(id, sessionId) {
    this.ensureOpen();
    await this.ready();
    return publicRun(this.read(id, sessionId));
  }
  async updateBlockers(id, sessionId, change, signal) {
    this.ensureOpen();
    return this.mutate(async () => {
      this.ensureOpen();
      signal.throwIfAborted();
      const run = this.read(id, sessionId);
      const blockers = run.blockers ??= [];
      const count = blockers.length;
      const open = change.action === "resolve" && blockers.find((blocker2) => blocker2.id === change.blockerId)?.status === "open";
      if (change.action === "record") {
        const { stateId, stepId } = change;
        const state = stateId && Object.hasOwn(run.definition.states, stateId) ? run.definition.states[stateId] : void 0;
        if (stateId && !state || stepId && !state?.steps.some((step) => step.id === stepId)) throw new Error("\u627E\u4E0D\u5230\u963B\u585E\u5BF9\u5E94\u7684\u72B6\u6001\u6216\u8282\u70B9");
        const blocker2 = recordBlocker(blockers, change.summary, { stateId, stepId });
        if (blockers.length === count) return blocker2;
        event(run, { type: "blocker.recorded", blockerId: blocker2.id, stateId, stepId }, blocker2.createdAt);
        await this.save(run);
        return blocker2;
      }
      const blocker = resolveBlocker(blockers, change.blockerId, change.resolution);
      if (open) {
        event(run, { type: "blocker.resolved", blockerId: blocker.id, stateId: blocker.stateId, stepId: blocker.stepId }, blocker.resolvedAt);
        await this.save(run);
      }
      return blocker;
    });
  }
  async retry(id, sessionId) {
    this.ensureOpen();
    return this.mutate(async () => {
      this.ensureOpen();
      const run = this.read(id, sessionId);
      if (run.status !== "interrupted") throw new Error("\u53EA\u80FD\u91CD\u8BD5\u5DF2\u4E2D\u65AD\u7684\u8FD0\u884C");
      if (!run.roleBindings || !hasConfiguredRoutes(run.definition)) {
        throw new Error("\u8FD9\u6B21\u8FD0\u884C\u7F3A\u5C11\u8282\u70B9\u7684\u89D2\u8272\u6216\u6A21\u578B\u914D\u7F6E\uFF0C\u8BF7\u91CD\u65B0\u5BA1\u9605\u5E76\u542F\u52A8\u5DE5\u4F5C\u6D41");
      }
      if (run.transitions >= run.definition.maxTransitions && (current(run).approval?.decision || current(run).attempts.some((attempt) => attempt.verdict))) {
        throw new Error("\u5DF2\u8FBE\u5230\u6700\u5927\u8F6C\u79FB\u6B21\u6570");
      }
      run.status = "running";
      run.error = void 0;
      event(run, { type: "run.retried", visitId: current(run).id, stateId: run.currentState });
      await this.save(run);
      this.schedule(run);
      return publicRun(run);
    });
  }
  async decide(id, sessionId, approvalId, decision) {
    this.ensureOpen();
    if (decision !== "approved" && decision !== "rejected") throw new Error("\u65E0\u6548\u7684\u5BA1\u6279\u51B3\u5B9A");
    return this.mutate(async () => {
      this.ensureOpen();
      const run = this.read(id, sessionId);
      const visit = current(run);
      if (run.status !== "waiting_approval" || run.approval?.id !== approvalId) {
        if (run.visits.some((item) => item.approval?.id === approvalId && item.approval.decision === decision)) return publicRun(run);
        throw new Error("\u8BE5\u5BA1\u6279\u5DF2\u5931\u6548\u6216\u5DF2\u6709\u51B3\u5B9A");
      }
      const nextState = run.definition.states[run.definition.states[visit.stateId].on[decision]];
      if ((!run.roleBindings || !hasConfiguredRoutes(run.definition)) && nextState.kind === "steps") {
        throw new Error("\u540E\u7EED\u6B65\u9AA4\u7F3A\u5C11\u8282\u70B9\u7684\u89D2\u8272\u6216\u6A21\u578B\u914D\u7F6E\uFF0C\u8BF7\u91CD\u65B0\u5BA1\u9605\u5E76\u542F\u52A8\u5DE5\u4F5C\u6D41");
      }
      const time = at();
      const approval = { ...run.approval, decision, decidedAt: time };
      visit.approval = approval;
      event(run, { type: "approval.decided", visitId: visit.id, stateId: visit.stateId, approvalId, result: decision }, time);
      advance(run, decision);
      await this.save(run);
      this.schedule(run);
      return publicRun(run);
    });
  }
  async cancel(id, sessionId) {
    this.ensureOpen();
    const pending = await this.mutate(async () => {
      this.ensureOpen();
      const run = this.read(id, sessionId);
      if (run.status === "cancelled") return;
      if (run.status === "succeeded" || run.status === "failed") throw new Error("\u5DE5\u4F5C\u6D41\u5DF2\u7ECF\u7ED3\u675F");
      const worker = this.workers.get(id);
      if (!worker) {
        cancelled(run);
        await this.save(run);
        return;
      }
      if (run.status !== "cancelling") {
        run.status = "cancelling";
        event(run, { type: "run.cancelling", visitId: current(run).id, stateId: run.currentState });
        await this.save(run);
        worker.controller.abort();
      }
      return worker;
    });
    await pending?.done;
    return publicRun(this.read(id, sessionId));
  }
  dispose() {
    this.disposal ??= Promise.resolve().then(async () => {
      this.subscribers.clear();
      for (const { controller } of this.workers.values()) controller.abort(new Error(unloadMessage));
      await this.loaded;
      await this.queue;
      await Promise.all([...this.workers.values()].map(({ done }) => done));
    });
    return this.disposal;
  }
  schedule(run) {
    if (run.status !== "running" || this.workers.has(run.id)) return;
    const worker = { controller: new AbortController(), done: Promise.resolve() };
    if (this.disposal) worker.controller.abort(new Error(unloadMessage));
    this.workers.set(run.id, worker);
    worker.done = this.drive(run.id, worker).catch((error) => this.mutate(async () => {
      if (this.workers.get(run.id) !== worker) return;
      const failed = this.read(run.id);
      if (failed.status === "cancelling") cancelled(failed);
      else interrupt(failed, message(error));
      try {
        await this.save(failed);
      } finally {
        this.workers.delete(run.id);
      }
    }));
    void worker.done.catch((error) => console.error("ACEHarness workflow persistence failed", error));
  }
  async drive(id, worker) {
    for (; ; ) {
      const jobs = await this.mutate(async () => {
        const run = this.read(id);
        const visit = current(run);
        if (run.status === "cancelling" || worker.controller.signal.aborted) {
          if (run.status === "cancelling") cancelled(run);
          else interrupt(run, unloadMessage);
          await this.save(run);
          this.workers.delete(id);
          return;
        }
        const state = run.definition.states[visit.stateId];
        if (state.kind !== "steps") throw new Error("\u8FD0\u884C\u72B6\u6001\u65E0\u6CD5\u7EE7\u7EED\u6267\u884C\u6B65\u9AA4");
        const completed = new Set(visit.attempts.filter((item) => item.status === "succeeded").map((item) => item.stepId));
        const pending = state.steps.filter((step) => !completed.has(step.id));
        if (!pending.length) {
          const verdict = visit.attempts.find((item) => item.status === "succeeded" && item.verdict)?.verdict;
          if (!verdict) throw new Error("\u5F53\u524D\u72B6\u6001\u7F3A\u5C11\u6709\u6548\u88C1\u51B3");
          advance(run, verdict);
          await this.save(run);
          if (run.status !== "running") this.workers.delete(id);
          return [];
        }
        const wave = Math.min(...pending.map((step) => step.wave));
        const time = at();
        event(run, { type: "wave.started", visitId: visit.id, stateId: state.id, wave }, time);
        const jobs2 = pending.filter((step) => step.wave === wave).map((step) => {
          const role = run.roleBindings && Object.hasOwn(run.roleBindings, step.agent) && run.roleBindings[step.agent];
          if (!role) throw new Error(`${state.id} / ${step.id}\uFF1A\u7F3A\u5C11\u5DF2\u4FDD\u5B58\u7684\u89D2\u8272\u914D\u7F6E`);
          if (!step.route) throw new Error(`${state.id} / ${step.id}\uFF1A\u7F3A\u5C11\u6A21\u578B\u914D\u7F6E`);
          const attempt = {
            id: randomUUID(),
            stepId: step.id,
            wave,
            status: "running",
            startedAt: time,
            number: visit.attempts.filter((item) => item.stepId === step.id).length + 1
          };
          visit.attempts.push(attempt);
          event(run, { type: "step.started", visitId: visit.id, stateId: state.id, stepId: step.id, attemptId: attempt.id, wave }, time);
          return { step: { ...step, route: step.route }, attempt, role };
        });
        await this.save(run);
        const previous = previousOutputs(run);
        const decision = run.visits.slice(0, -1).reverse().find((item) => item.approval?.decision)?.approval?.decision;
        return jobs2.map(({ step, attempt, role }) => ({
          runId: id,
          sessionId: run.sessionId,
          cwd: run.cwd,
          objective: run.objective,
          stateId: state.id,
          visitId: visit.id,
          step: structuredClone(step),
          role: structuredClone(role),
          attempt: { ...attempt },
          previous: structuredClone(previous),
          decision,
          designLocks: run.definition.designLocks?.slice(),
          signal: worker.controller.signal,
          bindSession: (sessionId) => this.editAttempt(id, visit.id, attempt.id, async (updated, updatedVisit, item) => {
            if (!sessionId || item.sessionId === sessionId) return;
            if (item.sessionId) throw new Error("\u6B64\u6B65\u9AA4\u5DF2\u5173\u8054\u53E6\u4E00\u4E2A DSH \u4F1A\u8BDD");
            item.sessionId = sessionId;
            event(updated, {
              type: "step.session",
              visitId: updatedVisit.id,
              stateId: updatedVisit.stateId,
              stepId: item.stepId,
              attemptId: item.id,
              wave: item.wave,
              sessionId
            });
            await this.save(updated);
          })
        }));
      });
      if (!jobs || this.workers.get(id) !== worker) return;
      if (!jobs.length) continue;
      const results = await Promise.allSettled(jobs.map((job) => this.execute(job)));
      const firstError = results.find((result) => result.status === "rejected");
      const nextWave = await this.mutate(async () => {
        const run = this.read(id);
        const visit = current(run);
        const wave = jobs[0].step.wave;
        event(run, { type: "wave.finished", visitId: visit.id, stateId: visit.stateId, wave });
        if (run.status === "cancelling") cancelled(run);
        else if (worker.controller.signal.aborted) interrupt(run, unloadMessage);
        else if (firstError) interrupt(run, message(firstError.reason));
        await this.save(run);
        if (run.status === "running") return true;
        this.workers.delete(id);
        return false;
      });
      if (!nextWave) return;
    }
  }
  async editAttempt(id, visitId, attemptId, update) {
    await this.mutate(async () => {
      const run = this.read(id);
      const visit = current(run);
      const attempt = visit.id === visitId && visit.attempts.find((item) => item.id === attemptId);
      if (!attempt || attempt.status !== "running") throw new Error("\u6B64\u6B65\u9AA4\u5C1D\u8BD5\u5DF2\u7ED3\u675F");
      await update(run, visit, attempt);
    });
  }
  async execute(job) {
    let output;
    let verdict;
    let error;
    try {
      job.signal.throwIfAborted();
      const result = await this.options.executeStep(job);
      if (result.sessionId) await job.bindSession(result.sessionId);
      if (typeof result.output !== "string") throw new Error("\u5B50 Agent \u7F3A\u5C11\u6587\u672C\u7ED3\u679C");
      output = result.output;
      if (job.step.output === "verdict") verdict = parseWorkflowVerdict(output);
    } catch (failure) {
      error = message(failure) || "\u5B50 Agent \u6267\u884C\u5931\u8D25";
    }
    await this.editAttempt(job.runId, job.visitId, job.attempt.id, async (run, visit, attempt) => {
      const time = at();
      if (job.signal.aborted) {
        attempt.status = run.status === "cancelling" ? "cancelled" : "interrupted";
        attempt.error = attempt.status === "interrupted" ? unloadMessage : void 0;
      } else {
        attempt.status = error ? "failed" : "succeeded";
        attempt.error = error;
      }
      attempt.finishedAt = time;
      attempt.output = output;
      attempt.verdict = verdict;
      event(run, {
        type: "step.finished",
        visitId: visit.id,
        stateId: visit.stateId,
        stepId: attempt.stepId,
        attemptId: attempt.id,
        wave: attempt.wave,
        sessionId: attempt.sessionId,
        status: attempt.status,
        result: verdict,
        error: attempt.error
      }, time);
      await this.save(run);
    });
    if (error && !job.signal.aborted) throw new Error(`${job.stateId} / ${job.step.id}\uFF1A${error}`);
  }
}
function createWorkflowEngine(options) {
  return new WorkflowEngine(options);
}
export {
  WorkflowEngine,
  createWorkflowEngine
};
