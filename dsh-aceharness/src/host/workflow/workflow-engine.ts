import { activityExcerpt } from '../../shared/agent-activity.js';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { assertWorkflowTaskDetails, compileWorkflow, parseWorkflowVerdict, readWorkflowRoute } from './workflow-dsl.js';
import { recordBlocker, resolveBlocker } from '../tasklist.js';
import type {
  WorkflowAgentSummary, WorkflowApproval, WorkflowAttempt, WorkflowDecision,
  WorkflowDefinition, WorkflowEvent, WorkflowEventDetails, WorkflowRoute, WorkflowRun, WorkflowRunStatus, WorkflowRunSummary,
  WorkflowState, WorkflowStep, WorkflowSummarySnapshot, WorkflowSummaryUpdate, WorkflowVerdict, WorkflowVisit,
} from '../../shared/workflow-types.js';
import type { Role } from '../../shared/types.js';
import { defaultRoleAvatar } from '../../shared/types.js';

interface StoredWorkflowRun extends Omit<WorkflowRun, 'roleBindings'> {
  roleBindings?: Record<string, Role>;
}

function publicRun(run: StoredWorkflowRun): WorkflowRun {
  const { roleBindings, ...details } = structuredClone(run);
  return {
    ...details,
    roleBindings: roleBindings && Object.fromEntries(Object.entries(roleBindings).map(([reference, role]) => {
      const { id, name, avatar, category } = role;
      return [reference, { id, name, avatar: avatar ?? defaultRoleAvatar(id), category }];
    })),
  };
}

interface WorkflowStart {
  source: string;
  langxSource?: string;
  routes?: unknown;
  sessionId: string;
  cwd: string;
  objective?: string;
  requireExplicitRoutes?: boolean;
  requireTasklistPlan?: boolean;
}

function applyInitialRoutes(definition: WorkflowDefinition, routes: unknown) {
  if (!Array.isArray(routes)) throw new Error('工作流模型分配应为列表');
  const assigned = new Set<string>();
  for (const item of routes) {
    const { stateId, stepId, provider, model, reasoningEffort } = item ?? {};
    if (typeof stateId !== 'string' || typeof stepId !== 'string' || !Object.hasOwn(definition.states, stateId)) {
      throw new Error('请为模型分配提供正确的状态和任务 ID');
    }
    const key = `${stateId}/${stepId}`;
    const step = definition.states[stateId].steps.find(({ id }) => id === stepId);
    if (!step) throw new Error(`找不到模型分配对应的任务 ${key}`);
    if (assigned.has(key)) throw new Error(`任务 ${key} 的模型分配重复`);
    assigned.add(key);
    step.route = readWorkflowRoute({ provider, model, reasoningEffort }, key);
  }
}

export interface PreparedWorkflow extends WorkflowStart {
  definition: WorkflowDefinition;
  definitionHash: string;
  roleBindings: Record<string, Role>;
}

export interface WorkflowStepResult {
  output: string;
  sessionId?: string;
}

export interface WorkflowPreviousStep {
  stateId: string;
  visitId: string;
  stepId: string;
  sessionId?: string;
  output: string;
}

export interface WorkflowStepContext {
  runId: string;
  sessionId: string;
  cwd: string;
  objective?: string;
  stateId: string;
  visitId: string;
  step: WorkflowStep & { route: WorkflowRoute };
  role: Role;
  attempt: WorkflowAttempt;
  previous: WorkflowPreviousStep[];
  decision?: WorkflowDecision;
  designLocks?: string[];
  signal: AbortSignal;
  bindSession(sessionId: string): Promise<void>;
}

interface WorkflowEngineOptions {
  directory: string;
  reportProgress?(run: Pick<WorkflowRun, 'id' | 'definition' | 'sessionId' | 'status'>, events: WorkflowEvent[]): void;
  executeStep(context: WorkflowStepContext): Promise<WorkflowStepResult>;
  prepare(input: WorkflowStart & { definition: WorkflowDefinition }): Promise<Record<string, Role>>;
}

interface Worker {
  controller: AbortController;
  done: Promise<void>;
}

const unloadMessage = 'ACEHarness 已卸载或重新加载。请确认关联的子会话后重试。';

function at(): string {
  return new Date().toISOString();
}

function hasConfiguredRoutes(definition: WorkflowDefinition): boolean {
  return Object.values(definition.states).every(({ steps }) => steps.every(({ route }) => route));
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function event(run: WorkflowRun, detail: WorkflowEventDetails, time = at()): void {
  run.updatedAt = time;
  run.events.push({ ...detail, sequence: run.events.length + 1, at: time });
}

function current(run: WorkflowRun): WorkflowVisit {
  return run.visits.at(-1)!;
}

function enter(run: WorkflowRun, state: WorkflowState, time = at()): void {
  run.approval = undefined;
  run.currentState = state.id;
  const visit: WorkflowVisit = { id: randomUUID(), stateId: state.id, enteredAt: time, attempts: [] };
  run.visits.push(visit);
  event(run, { type: 'state.entered', visitId: visit.id, stateId: state.id }, time);
  if (state.kind === 'approval') {
    const approval = { id: randomUUID(), visitId: visit.id, stateId: state.id, message: state.approval!, requestedAt: time };
    run.approval = approval;
    visit.approval = approval;
    run.status = 'waiting_approval';
    event(run, { type: 'approval.requested', visitId: visit.id, stateId: state.id, approvalId: approval.id }, time);
  }
  if (state.kind === 'final') {
    run.status = state.final === 'success' ? 'succeeded' : 'failed';
    visit.exitedAt = time;
    event(run, { type: 'run.finished', status: run.status, visitId: visit.id, stateId: state.id }, time);
  }
}

function advance(run: WorkflowRun, result: WorkflowVerdict | WorkflowDecision): void {
  if (run.transitions >= run.definition.maxTransitions) {
    interrupt(run, `已达到最大状态转移次数 ${run.definition.maxTransitions}`);
    return;
  }
  const visit = current(run);
  const nextState = run.definition.states[visit.stateId].on[result];
  const time = at();
  visit.transition = result;
  visit.exitedAt = time;
  run.status = 'running';
  run.transitions += 1;
  event(run, { type: 'state.transitioned', visitId: visit.id, stateId: visit.stateId, nextState, result }, time);
  enter(run, run.definition.states[nextState], time);
}

function finishOpenAttempt(
  run: WorkflowRun, visit: WorkflowVisit, attempt: WorkflowAttempt,
  status: 'interrupted' | 'cancelled', time: string, error?: string,
): void {
  attempt.status = status;
  attempt.finishedAt = time;
  attempt.error = error;
  event(run, {
    type: 'step.finished', visitId: visit.id, stateId: visit.stateId, stepId: attempt.stepId,
    attemptId: attempt.id, wave: attempt.wave, sessionId: attempt.sessionId, status, error,
  }, time);
}

function interrupt(run: WorkflowRun, error: string): void {
  const time = at();
  const visit = current(run);
  for (const item of visit.attempts) {
    if (item.status === 'running') finishOpenAttempt(run, visit, item, 'interrupted', time, error);
  }
  run.status = 'interrupted';
  run.error = error;
  run.approval = undefined;
  event(run, { type: 'run.interrupted', status: run.status, visitId: visit.id, stateId: visit.stateId, error }, time);
}

function cancelled(run: WorkflowRun): void {
  const time = at();
  const visit = current(run);
  for (const item of visit.attempts) {
    if (item.status === 'running') finishOpenAttempt(run, visit, item, 'cancelled', time);
  }
  run.status = 'cancelled';
  run.approval = undefined;
  run.error = undefined;
  visit.exitedAt = time;
  event(run, { type: 'run.finished', status: run.status, visitId: visit.id, stateId: visit.stateId }, time);
}

function previousOutputs(run: WorkflowRun): WorkflowPreviousStep[] {
  return run.visits.flatMap((visit) => visit.attempts.flatMap((attempt) => attempt.status === 'succeeded'
    ? [{
      stateId: visit.stateId, visitId: visit.id, stepId: attempt.stepId,
      sessionId: attempt.sessionId, output: attempt.output ?? '',
    }]
    : []));
}

export class WorkflowEngine {
  private readonly runs = new Map<string, StoredWorkflowRun>();
  private readonly workers = new Map<string, Worker>();
  private readonly subscribers = new Set<(change: WorkflowSummaryUpdate) => void>();
  private readonly publishedRevisions = new Map<string, number>();
  private sequence = 0;
  private loaded?: Promise<void>;
  private queue: Promise<unknown> = Promise.resolve();
  private disposal?: Promise<void>;

  constructor(private readonly options: WorkflowEngineOptions) {}

  private async recover(): Promise<void> {
    await mkdir(this.options.directory, { recursive: true });
    const entries = await readdir(this.options.directory, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      const run = JSON.parse(await readFile(join(this.options.directory, entry.name), 'utf8')) as StoredWorkflowRun;
      if (run?.version !== 1 || typeof run.id !== 'string' || entry.name !== run.id + '.json'
        || !Array.isArray(run.events) || !Array.isArray(run.visits) || !current(run)) {
        throw new Error(`无法读取工作流运行记录 ${entry.name}`);
      }
      this.publishedRevisions.set(run.id, run.events.length);
      this.sequence += run.events.length;
      if (run.status === 'running' || run.status === 'cancelling') {
        interrupt(run, 'Host 已重启。请先确认关联的子会话，再重试或取消。');
        await this.save(run);
      } else {
        this.runs.set(run.id, run);
      }
    }
  }

  private ready(): Promise<void> {
    this.loaded ??= this.recover().catch((error: unknown) => {
      this.loaded = undefined;
      throw error;
    });
    return this.loaded;
  }

  private async mutate<T>(operation: () => Promise<T>): Promise<T> {
    await this.ready();
    const next = this.queue.then(operation);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async save(run: StoredWorkflowRun): Promise<void> {
    const path = join(this.options.directory, run.id + '.json');
    const temporary = path + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temporary, JSON.stringify(run), { encoding: 'utf8', mode: 0o600 });
      for (let retries = 0; ; retries += 1) {
        try {
          await rename(temporary, path);
          break;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (process.platform !== 'win32' || retries >= 3 || (code !== 'EPERM' && code !== 'EBUSY')) throw error;
          await delay(20 * (retries + 1));
        }
      }
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw error;
    }
    this.runs.set(run.id, run);
    this.publishChanges(run);
  }

  private publishChanges(run: StoredWorkflowRun): void {
    const published = this.publishedRevisions.get(run.id) ?? 0;
    const revision = run.events.length;
    if (revision <= published) return;
    const change: WorkflowSummaryUpdate = {
      sequence: ++this.sequence, runId: run.id, revision, summary: this.summarize(run),
    };
    this.publishedRevisions.set(run.id, revision);
    for (const subscriber of this.subscribers) {
      try {
        subscriber(change);
      } catch (error) {
        console.error('ACEHarness workflow subscriber failed', error);
      }
    }
    try {
      this.options.reportProgress?.(run, run.events.slice(published));
    } catch (error) {
      console.error('ACEHarness workflow progress reporter failed', error);
    }
  }

  async subscribe(listener: (change: WorkflowSummaryUpdate) => void): Promise<WorkflowSummarySnapshot & { unsubscribe(): void }> {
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
      },
    };
  }

  private read(id: string, sessionId?: string): StoredWorkflowRun {
    const run = this.runs.get(id);
    if (!run || (sessionId !== undefined && run.sessionId !== sessionId)) throw new Error('找不到工作流运行');
    return structuredClone(run);
  }

  private ensureOpen(): void {
    if (this.disposal) throw new Error('ACEHarness 正在卸载，请重新打开工作流');
  }

  async prepareStart(input: WorkflowStart, edited?: WorkflowDefinition): Promise<PreparedWorkflow> {
    this.ensureOpen();
    if (!input.sessionId || !input.cwd) throw new Error('请从已打开的 DSH 工作区会话启动工作流');
    const definition = edited ? structuredClone(edited) : compileWorkflow(input.source, { requireTasklistPlan: input.requireTasklistPlan });
    if (input.requireTasklistPlan) assertWorkflowTaskDetails(definition);
    if (!edited && input.routes !== undefined) applyInitialRoutes(definition, input.routes);
    if (input.requireExplicitRoutes && !hasConfiguredRoutes(definition)) {
      throw new Error('Workflow mode requires an explicit provider and model route for every node.');
    }
    const objective = input.objective?.trim() || undefined;
    const roleBindings = await this.options.prepare({ ...input, definition });
    const definitionHash = createHash('sha256').update(JSON.stringify({ definition, roleBindings })).digest('hex');
    return { ...input, definition, definitionHash, objective, roleBindings };
  }

  async startConfirmed(
    input: PreparedWorkflow, confirmation: NonNullable<WorkflowRun['confirmation']>, signal: AbortSignal,
  ): Promise<WorkflowRun> {
    this.ensureOpen();
    return this.mutate(async () => {
      this.ensureOpen();
      signal.throwIfAborted();
      const { definition, definitionHash, objective, roleBindings } = input;
      const existing = [...this.runs.values()].find((run) =>
        run.sessionId === input.sessionId && (run.confirmation?.id === confirmation.id
          || (confirmation.callId && run.confirmation?.callId === confirmation.callId)
          || (run.confirmation && run.cwd === input.cwd && run.definitionHash === definitionHash
            && run.objective === objective && run.langxSource === input.langxSource
            && (run.status === 'running' || run.status === 'waiting_approval' || run.status === 'cancelling'))));
      if (existing) return publicRun(existing);
      const time = at();
      const run: StoredWorkflowRun = {
        version: 1, id: randomUUID(), source: input.source, sessionId: input.sessionId, cwd: input.cwd, definition,
        ...(input.langxSource === undefined ? {} : { langxSource: input.langxSource }),
        objective, definitionHash, confirmation, roleBindings: structuredClone(roleBindings),
        status: 'running', currentState: definition.initial, transitions: 0, visits: [], events: [],
        createdAt: time, updatedAt: time,
      };
      event(run, { type: 'run.started', sessionId: run.sessionId }, time);
      enter(run, definition.states[definition.initial], time);
      await this.save(run);
      this.schedule(run);
      return publicRun(run);
    });
  }

  async activation(sessionId: string) {
    this.ensureOpen();
    await this.ready();
    const run = [...this.runs.values()].reverse().filter((item) => item.sessionId === sessionId && item.confirmation)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (!run) return null;
    return { id: run.id, createdAt: run.createdAt, active: ['running', 'waiting_approval', 'cancelling'].includes(run.status) };
  }

  async confirmedCall(sessionId: string, callId: string): Promise<WorkflowRun | undefined> {
    this.ensureOpen();
    await this.ready();
    const run = [...this.runs.values()].find((item) => item.sessionId === sessionId && item.confirmation?.callId === callId);
    return run && publicRun(run);
  }

  async list(sessionId: string): Promise<WorkflowRun[]> {
    this.ensureOpen();
    await this.ready();
    return [...this.runs.values()]
      .filter((run) => run.sessionId === sessionId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(publicRun);
  }

  async listActiveSummaries(): Promise<WorkflowRunSummary[]> {
    this.ensureOpen();
    await this.ready();
    return this.recentSummaries(true);
  }

  private recentSummaries(activeOnly = false): WorkflowRunSummary[] {
    const visibleStatuses = new Set<WorkflowRunStatus>(['running', 'waiting_approval', 'cancelling', 'interrupted']);
    return [...this.runs.values()]
      .filter((run) => !activeOnly || visibleStatuses.has(run.status))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 50)
      .map(run => this.summarize(run));
  }

  private summarize(run: StoredWorkflowRun): WorkflowRunSummary {
    const agents = new Map<string, WorkflowAgentSummary>();
    const latestApproval = run.visits.findLast(visit => visit.approval)?.approval;
    for (const visit of run.visits) {
      const state = run.definition.states[visit.stateId];
      const steps = new Map(state.steps.map((step) => [step.id, step]));
      for (const step of state.steps) {
        if (visit.id !== current(run).id || visit.attempts.some((attempt) => attempt.stepId === step.id)) continue;
        const role = run.roleBindings?.[step.agent];
        agents.set(`${visit.id}\0${step.id}`, {
          visitId: visit.id, stateId: visit.stateId, stepId: step.id,
          roleId: role?.id ?? step.agent, roleName: role?.name ?? step.agent,
          roleAvatar: role?.avatar ?? defaultRoleAvatar(role?.id ?? step.agent),
          ...(step.route ? { provider: step.route.provider } : {}),
          task: step.task,
          ...(step.deliverable ? { deliverable: step.deliverable } : {}),
          dependsOn: step.dependsOn,
          status: 'pending', wave: step.wave,
          attempt: visit.attempts.filter((attempt) => attempt.stepId === step.id).length + 1,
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
          visitId: visit.id, stateId: visit.stateId, stepId: step.id,
          roleId: role?.id ?? step.agent, roleName: role?.name ?? step.agent,
          roleAvatar: role?.avatar ?? defaultRoleAvatar(role?.id ?? step.agent),
          ...(step.route ? { provider: step.route.provider } : {}),
          task: step.task,
          ...(step.deliverable ? { deliverable: step.deliverable } : {}),
          dependsOn: step.dependsOn,
          status: attempt.status, ...(attempt.sessionId === undefined ? {} : { sessionId: attempt.sessionId }),
          ...(attempt.output ? { output: activityExcerpt(attempt.output) } : {}),
          wave: attempt.wave, attempt: attempt.number,
        });
      }
    }
    const graph = {
      initial: run.definition.initial,
      states: Object.values(run.definition.states).map(({ id, kind, final }) => ({ id, kind, ...(final ? { final } : {}) })),
      transitions: Object.entries(run.definition.states).flatMap(([from, state]) =>
        Object.entries(state.on).map(([event, to]) => ({ from, to, event }))),
    };
    const lastTransitionEvent = run.events.findLast(({ type }) => type === 'state.transitioned');
    return {
      id: run.id, workflowId: run.definition.id, status: run.status, currentState: run.currentState,
      updatedAt: run.updatedAt, revision: run.events.length, parentSessionId: run.sessionId,
      agents: [...agents.values()],
      graph,
      ...(lastTransitionEvent?.stateId && lastTransitionEvent.nextState ? {
        lastTransition: { from: lastTransitionEvent.stateId, to: lastTransitionEvent.nextState, sequence: lastTransitionEvent.sequence },
      } : {}),
      ...latestApproval ? {
        approvalState: {
          stateId: latestApproval.stateId,
          status: run.status === 'waiting_approval' && run.approval?.id === latestApproval.id ? 'waiting_approval' as const
            : latestApproval.decision === 'approved' ? 'approved' as const
              : latestApproval.decision === 'rejected' ? 'rejected' as const : 'waiting_approval' as const,
        },
      } : {},
    };
  }

  async get(id: string, sessionId: string): Promise<WorkflowRun> {
    this.ensureOpen();
    await this.ready();
    return publicRun(this.read(id, sessionId));
  }

  async updateBlockers(id: string, sessionId: string, change:
    { action: 'record'; summary: string; stateId?: string; stepId?: string }
    | { action: 'resolve'; blockerId: string; resolution: string },
    signal: AbortSignal,
  ) {
    this.ensureOpen();
    return this.mutate(async () => {
      this.ensureOpen();
      signal.throwIfAborted();
      const run = this.read(id, sessionId);
      const blockers = run.blockers ??= [];
      const count = blockers.length;
      const open = change.action === 'resolve' && blockers.find(blocker => blocker.id === change.blockerId)?.status === 'open';
      if (change.action === 'record') {
        const { stateId, stepId } = change;
        const state = stateId && Object.hasOwn(run.definition.states, stateId) ? run.definition.states[stateId] : undefined;
        if ((stateId && !state) || (stepId && !state?.steps.some(step => step.id === stepId))) throw new Error('找不到阻塞对应的状态或节点');
        const blocker = recordBlocker(blockers, change.summary, { stateId, stepId });
        if (blockers.length === count) return blocker;
        event(run, { type: 'blocker.recorded', blockerId: blocker.id, stateId, stepId }, blocker.createdAt);
        await this.save(run);
        return blocker;
      }
      const blocker = resolveBlocker(blockers, change.blockerId, change.resolution);
      if (open) {
        event(run, { type: 'blocker.resolved', blockerId: blocker.id, stateId: blocker.stateId, stepId: blocker.stepId }, blocker.resolvedAt);
        await this.save(run);
      }
      return blocker;
    });
  }

  async retry(id: string, sessionId: string): Promise<WorkflowRun> {
    this.ensureOpen();
    return this.mutate(async () => {
      this.ensureOpen();
      const run = this.read(id, sessionId);
      if (run.status !== 'interrupted') throw new Error('只能重试已中断的运行');
      if (!run.roleBindings || !hasConfiguredRoutes(run.definition)) {
        throw new Error('这次运行缺少节点的角色或模型配置，请重新审阅并启动工作流');
      }
      if (run.transitions >= run.definition.maxTransitions
        && (current(run).approval?.decision || current(run).attempts.some((attempt) => attempt.verdict))) {
        throw new Error('已达到最大转移次数');
      }
      run.status = 'running';
      run.error = undefined;
      event(run, { type: 'run.retried', visitId: current(run).id, stateId: run.currentState });
      await this.save(run);
      this.schedule(run);
      return publicRun(run);
    });
  }

  async decide(id: string, sessionId: string, approvalId: string, decision: WorkflowDecision): Promise<WorkflowRun> {
    this.ensureOpen();
    if (decision !== 'approved' && decision !== 'rejected') throw new Error('无效的审批决定');
    return this.mutate(async () => {
      this.ensureOpen();
      const run = this.read(id, sessionId);
      const visit = current(run);
      if (run.status !== 'waiting_approval' || run.approval?.id !== approvalId) {
        if (run.visits.some((item) => item.approval?.id === approvalId && item.approval.decision === decision)) return publicRun(run);
        throw new Error('该审批已失效或已有决定');
      }
      const nextState = run.definition.states[run.definition.states[visit.stateId].on[decision]];
      if ((!run.roleBindings || !hasConfiguredRoutes(run.definition)) && nextState.kind === 'steps') {
        throw new Error('后续步骤缺少节点的角色或模型配置，请重新审阅并启动工作流');
      }
      const time = at();
      const approval = { ...run.approval, decision, decidedAt: time };
      visit.approval = approval;
      event(run, { type: 'approval.decided', visitId: visit.id, stateId: visit.stateId, approvalId, result: decision }, time);
      advance(run, decision);
      await this.save(run);
      this.schedule(run);
      return publicRun(run);
    });
  }

  async cancel(id: string, sessionId: string): Promise<WorkflowRun> {
    this.ensureOpen();
    const pending = await this.mutate(async () => {
      this.ensureOpen();
      const run = this.read(id, sessionId);
      if (run.status === 'cancelled') return;
      if (run.status === 'succeeded' || run.status === 'failed') throw new Error('工作流已经结束');
      const worker = this.workers.get(id);
      if (!worker) {
        cancelled(run);
        await this.save(run);
        return;
      }
      if (run.status !== 'cancelling') {
        run.status = 'cancelling';
        event(run, { type: 'run.cancelling', visitId: current(run).id, stateId: run.currentState });
        await this.save(run);
        worker.controller.abort();
      }
      return worker;
    });
    await pending?.done;
    return publicRun(this.read(id, sessionId));
  }

  dispose(): Promise<void> {
    this.disposal ??= Promise.resolve().then(async () => {
      this.subscribers.clear();
      for (const { controller } of this.workers.values()) controller.abort(new Error(unloadMessage));
      await this.loaded;
      await this.queue;
      await Promise.all([...this.workers.values()].map(({ done }) => done));
    });
    return this.disposal;
  }

  private schedule(run: WorkflowRun): void {
    if (run.status !== 'running' || this.workers.has(run.id)) return;
    const worker: Worker = { controller: new AbortController(), done: Promise.resolve() };
    if (this.disposal) worker.controller.abort(new Error(unloadMessage));
    this.workers.set(run.id, worker);
    worker.done = this.drive(run.id, worker).catch((error: unknown) => this.mutate(async () => {
      if (this.workers.get(run.id) !== worker) return;
      const failed = this.read(run.id);
      if (failed.status === 'cancelling') cancelled(failed);
      else interrupt(failed, message(error));
      try {
        await this.save(failed);
      } finally {
        this.workers.delete(run.id);
      }
    }));
    void worker.done.catch((error: unknown) => console.error('ACEHarness workflow persistence failed', error));
  }

  private async drive(id: string, worker: Worker): Promise<void> {
    for (;;) {
      const jobs = await this.mutate(async () => {
        const run = this.read(id);
        const visit = current(run);
        if (run.status === 'cancelling' || worker.controller.signal.aborted) {
          if (run.status === 'cancelling') cancelled(run);
          else interrupt(run, unloadMessage);
          await this.save(run);
          this.workers.delete(id);
          return;
        }
        const state = run.definition.states[visit.stateId];
        if (state.kind !== 'steps') throw new Error('运行状态无法继续执行步骤');
        const completed = new Set(visit.attempts.filter((item) => item.status === 'succeeded').map((item) => item.stepId));
        const pending = state.steps.filter((step) => !completed.has(step.id));
        if (!pending.length) {
          const verdict = visit.attempts.find((item) => item.status === 'succeeded' && item.verdict)?.verdict;
          if (!verdict) throw new Error('当前状态缺少有效裁决');
          advance(run, verdict);
          await this.save(run);
          if (run.status !== 'running') this.workers.delete(id);
          return [];
        }
        const wave = Math.min(...pending.map((step) => step.wave));
        const time = at();
        event(run, { type: 'wave.started', visitId: visit.id, stateId: state.id, wave }, time);
        const jobs = pending.filter((step) => step.wave === wave).map((step) => {
          const role = run.roleBindings && Object.hasOwn(run.roleBindings, step.agent) && run.roleBindings[step.agent];
          if (!role) throw new Error(`${state.id} / ${step.id}：缺少已保存的角色配置`);
          if (!step.route) throw new Error(`${state.id} / ${step.id}：缺少模型配置`);
          const attempt: WorkflowAttempt = {
            id: randomUUID(), stepId: step.id, wave, status: 'running', startedAt: time,
            number: visit.attempts.filter((item) => item.stepId === step.id).length + 1,
          };
          visit.attempts.push(attempt);
          event(run, { type: 'step.started', visitId: visit.id, stateId: state.id, stepId: step.id, attemptId: attempt.id, wave }, time);
          return { step: { ...step, route: step.route }, attempt, role };
        });
        await this.save(run);
        const previous = previousOutputs(run);
        const decision = run.visits.slice(0, -1).reverse().find((item) => item.approval?.decision)?.approval?.decision;
        return jobs.map(({ step, attempt, role }): WorkflowStepContext => ({
          runId: id, sessionId: run.sessionId, cwd: run.cwd, objective: run.objective, stateId: state.id, visitId: visit.id,
          step: structuredClone(step), role: structuredClone(role), attempt: { ...attempt }, previous: structuredClone(previous), decision,
          designLocks: run.definition.designLocks?.slice(),
          signal: worker.controller.signal,
          bindSession: (sessionId) => this.editAttempt(id, visit.id, attempt.id, async (updated, updatedVisit, item) => {
            if (!sessionId || item.sessionId === sessionId) return;
            if (item.sessionId) throw new Error('此步骤已关联另一个 DSH 会话');
            item.sessionId = sessionId;
            event(updated, {
              type: 'step.session', visitId: updatedVisit.id, stateId: updatedVisit.stateId, stepId: item.stepId,
              attemptId: item.id, wave: item.wave, sessionId,
            });
            await this.save(updated);
          }),
        }));
      });
      if (!jobs || this.workers.get(id) !== worker) return;
      if (!jobs.length) continue;

      const results = await Promise.allSettled(jobs.map((job) => this.execute(job)));
      const firstError = results.find((result) => result.status === 'rejected');
      const nextWave = await this.mutate(async () => {
        const run = this.read(id);
        const visit = current(run);
        const wave = jobs[0].step.wave;
        event(run, { type: 'wave.finished', visitId: visit.id, stateId: visit.stateId, wave });
        if (run.status === 'cancelling') cancelled(run);
        else if (worker.controller.signal.aborted) interrupt(run, unloadMessage);
        else if (firstError) interrupt(run, message(firstError.reason));
        await this.save(run);
        if (run.status === 'running') return true;
        this.workers.delete(id);
        return false;
      });
      if (!nextWave) return;
    }
  }

  private async editAttempt(
    id: string, visitId: string, attemptId: string,
    update: (run: StoredWorkflowRun, visit: WorkflowVisit, attempt: WorkflowAttempt) => Promise<void>,
  ): Promise<void> {
    await this.mutate(async () => {
      const run = this.read(id);
      const visit = current(run);
      const attempt = visit.id === visitId && visit.attempts.find((item) => item.id === attemptId);
      if (!attempt || attempt.status !== 'running') throw new Error('此步骤尝试已结束');
      await update(run, visit, attempt);
    });
  }

  private async execute(job: WorkflowStepContext): Promise<void> {
    let output: string | undefined;
    let verdict: WorkflowVerdict | undefined;
    let error: string | undefined;
    try {
      job.signal.throwIfAborted();
      const result = await this.options.executeStep(job);
      if (result.sessionId) await job.bindSession(result.sessionId);
      if (typeof result.output !== 'string') throw new Error('子 Agent 缺少文本结果');
      output = result.output;
      if (job.step.output === 'verdict') verdict = parseWorkflowVerdict(output);
    } catch (failure) {
      error = message(failure) || '子 Agent 执行失败';
    }
    await this.editAttempt(job.runId, job.visitId, job.attempt.id, async (run, visit, attempt) => {
      const time = at();
      if (job.signal.aborted) {
        attempt.status = run.status === 'cancelling' ? 'cancelled' : 'interrupted';
        attempt.error = attempt.status === 'interrupted' ? unloadMessage : undefined;
      } else {
        attempt.status = error ? 'failed' : 'succeeded';
        attempt.error = error;
      }
      attempt.finishedAt = time;
      attempt.output = output;
      attempt.verdict = verdict;
      event(run, {
        type: 'step.finished', visitId: visit.id, stateId: visit.stateId, stepId: attempt.stepId, attemptId: attempt.id,
        wave: attempt.wave, sessionId: attempt.sessionId, status: attempt.status, result: verdict, error: attempt.error,
      }, time);
      await this.save(run);
    });
    if (error && !job.signal.aborted) throw new Error(`${job.stateId} / ${job.step.id}：${error}`);
  }
}

export function createWorkflowEngine(options: WorkflowEngineOptions): WorkflowEngine {
  return new WorkflowEngine(options);
}
