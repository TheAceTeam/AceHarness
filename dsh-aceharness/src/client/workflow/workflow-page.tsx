import { translate, type CopyKey } from '../locale.js';
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { Button } from '@deepseek-ai/dsh-client-ui-primitives';
import {
  ArrowUpRight, ChevronRight, CircleAlert, Clock3, GitBranch,
  BookmarkCheck, BookmarkPlus, Layers3, RotateCcw, Square, Workflow,
} from 'lucide-react';
import graphCss from 'reactflow/dist/style.css';
import aceDiagramCss from './ace-diagram.css';
import css from './workflow.css';
import { Combobox } from '../ui/combobox.js';
import { RoleAvatar } from '../roles/role-avatar.js';
import { errorMessage } from '../../shared/types.js';
import type { Role, Snapshot } from '../../shared/types.js';
import { eventLabel, getStepRole, WorkflowGraph } from './workflow-graph.js';
import { WorkflowPreview } from './workflow-preview.js';
import type { WorkflowAttempt, WorkflowRun, WorkflowSource, WorkflowState } from '../../shared/workflow-types.js';
import type { WorkflowLiveStore } from './workflow-live.js';
import { AgentLatestActivity } from './agent-activity.js';
import { TaskSignal } from './agent-progress.js';
import { TasklistRecords, type ExecutionIssue } from './tasklist-records.js';
import tasklistCss from './tasklist.css';

type Decision = 'approved' | 'rejected';
type RunReference = { id: string; parentSessionId: string };
type WorkflowActions = {
  list: { input: { parentSessionId: string }; result: WorkflowRun[] };
  get: { input: RunReference; result: WorkflowRun };
  source: { input: RunReference; result: WorkflowSource | string };
  approve: { input: RunReference & { approvalId: string; decision: Decision }; result: WorkflowRun };
  cancel: { input: RunReference; result: WorkflowRun };
  retry: { input: RunReference; result: WorkflowRun };
};

async function request<Action extends keyof WorkflowActions>(action: Action, input: WorkflowActions[Action]['input'], signal?: AbortSignal): Promise<WorkflowActions[Action]['result']> {
  const response = await fetch('/aceflow/workflows', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, input }), signal,
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || translate('workflow.requestError'));
  return value;
}

const runLabels: Record<WorkflowRun['status'], CopyKey> = {
  running: 'status.running', waiting_approval: 'status.waitingApproval', succeeded: 'status.succeeded', failed: 'status.failed',
  interrupted: 'status.interrupted', cancelled: 'status.cancelled', cancelling: 'status.cancelling',
};
const stepLabels: Record<WorkflowAttempt['status'] | 'pending', CopyKey> = {
  pending: 'status.pending', running: 'status.running', succeeded: 'status.succeeded', failed: 'status.failed', interrupted: 'status.interrupted', cancelled: 'status.cancelled',
};
const stateLabels = { steps: 'workflow.execution', approval: 'workflow.approval', final: 'workflow.terminal' } as const;
const emptyRoles: Role[] = [];

async function requestRoles(signal: AbortSignal): Promise<Snapshot> {
  const response = await fetch('/aceflow/management', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'snapshot' }), signal,
  });
  if (!response.ok) throw new Error(translate('roles.loadError'));
  return response.json();
}

async function saveWorkflowDefinition(runId: string, parentSessionId: string): Promise<{ duplicate: boolean }> {
  const response = await fetch('/aceflow/library', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'save', input: { id: runId, parentSessionId } }),
  });
  const value = await response.json() as { duplicate?: unknown; error?: string };
  if (!response.ok) throw new Error(value.error || translate('workflow.saveError'));
  return { duplicate: value.duplicate === true };
}

function isLive(run?: Pick<WorkflowRun, 'status'>) {
  return run?.status === 'running' || run?.status === 'waiting_approval' || run?.status === 'cancelling';
}

function Status({ status, label }: { status: string; label: string }) {
  return <span className="afw-status" data-status={status}><span aria-hidden />{label}</span>;
}

function stateWaves(state: WorkflowState) {
  const waves = new Map<number, WorkflowState['steps']>();
  for (const step of state.steps) {
    const group = waves.get(step.wave) ?? [];
    group.push(step);
    waves.set(step.wave, group);
  }
  return [...waves].sort(([a], [b]) => a - b);
}

function orderedStates({ initial, states }: WorkflowRun['definition']) {
  const ordered = [initial];
  const seen = new Set(ordered);
  for (const id of ordered) {
    for (const target of Object.values(states[id].on)) {
      if (seen.has(target)) continue;
      seen.add(target);
      ordered.push(target);
    }
  }
  return ordered.map(id => states[id]);
}

function workflowExecutionIssues(run: WorkflowRun): ExecutionIssue[] {
  const issues: ExecutionIssue[] = [];
  for (const visit of run.visits) {
    for (const attempt of visit.attempts) {
      if (!attempt.error) continue;
      issues.push({ id: `attempt:${attempt.id}`, summary: attempt.error, createdAt: attempt.finishedAt,
        stateId: visit.stateId, stepId: attempt.stepId });
    }
  }
  const repeated = (stateId: string | undefined, summary: string) => issues.some(issue => (
    issue.stateId === stateId
    && (issue.summary === summary || `${issue.stateId} / ${issue.stepId}：${issue.summary}` === summary)
  ));
  for (const event of run.events) {
    if (event.type !== 'run.interrupted' || !event.error || repeated(event.stateId, event.error)) continue;
    issues.push({ id: `event:${event.sequence}`, summary: event.error, createdAt: event.at, stateId: event.stateId });
  }
  if (run.error && !repeated(run.currentState, run.error)) {
    issues.push({ id: `run:${run.id}`, summary: run.error, createdAt: run.updatedAt, stateId: run.currentState });
  }
  return issues;
}

function WorkflowExecutionOrder({ run, roles, select }: { run: WorkflowRun; roles: Role[]; select(stateId: string, stepId?: string): void }) {
  const traversed = new Set(run.events.flatMap(event => event.type === 'state.transitioned'
    ? [JSON.stringify([event.stateId, event.result, event.nextState])] : []));
  const ordered = orderedStates(run.definition);
  return <section className="af-tasklist-order af-tasklist-panel" aria-label={translate('tasks.execution')}>
    <header><Layers3 size={15} aria-hidden /><h2>{translate('tasks.execution')}</h2></header>
    <ol className="afw-execution-flow">{ordered.map((state, index) => {
      const current = run.currentState === state.id;
      const transitions = Object.entries(state.on);
      const visits = run.visits.filter(visit => visit.stateId === state.id);
      const latestVisit = visits.at(-1);
      const attempts = new Map<string, WorkflowAttempt>();
      for (const attempt of latestVisit?.attempts ?? []) attempts.set(attempt.stepId, attempt);
      const stateStatus = current ? run.status : visits.length ? 'succeeded' : 'pending';
      const stateStatusLabel = current ? translate(runLabels[run.status])
        : visits.length ? translate('status.executed') : translate('status.notStarted');
      const waves = stateWaves(state);
      return <li key={state.id} className="afw-execution-flow-item" data-current={current || undefined} data-visited={visits.length > 0 || undefined}>
        <article className="afw-execution-card">
          <header className="afw-execution-card-header">
            <button type="button" className="afw-execution-anchor" onClick={() => select(state.id)} aria-current={current ? 'step' : undefined}>
              <span className="afw-execution-index">{index + 1}</span>
              <span className="afw-execution-copy"><strong>{state.id}</strong>
                <small>{translate(state.id === run.definition.initial ? 'tasklist.initialState' : stateLabels[state.kind])}</small>
              </span>
            </button>
            <Status status={stateStatus} label={stateStatusLabel} />
          </header>
          <div className="afw-execution-card-meta">{translate('workflow.taskCount', { count: state.steps.length })}</div>
          {waves.length > 0 && <div className="afw-execution-tasks">
            {waves.map(([wave, steps]) => <div className="afw-execution-wave" data-parallel={steps.length > 1 || undefined} key={wave}>
              {steps.length > 1 && <span className="afw-execution-wave-number">{translate('tasks.wave', { p0: wave })} · {translate('tasks.parallel', { p0: steps.length })}</span>}
              <div className="afw-execution-wave-tasks">{steps.map(step => {
                const attempt = attempts.get(step.id);
                const status = attempt?.status ?? 'pending';
                const role = getStepRole(step.agent, roles, run);
                return <Button variant="toolbar" size="sm" key={step.id} className="af-execution-task"
                  title={step.dependsOn.length ? `${translate('workflow.dependencies')} · ${step.dependsOn.join(' · ')}` : undefined}
                  onClick={() => select(state.id, step.id)}>
                  <TaskSignal status={status} label={false} /><span>{step.id}</span>
                  {role?.name && <small>{role.name}</small>}
                </Button>;
              })}</div>
            </div>)}
          </div>}
          {transitions.length > 0 && <div className="afw-execution-branches" aria-label={translate('workflow.transitionConditions')}>
            {transitions.map(([event, target]) => {
              const taken = traversed.has(JSON.stringify([state.id, event, target]));
              return <Button key={event} variant="ghost" size="sm" className="afw-execution-branch"
                data-traversed={taken || undefined} title={taken ? translate('tasklist.traversed') : undefined}
                onClick={() => select(target)}>
                <span>{eventLabel(event)}</span><ChevronRight size={12} aria-hidden /><strong title={target}>{target}</strong>
              </Button>;
            })}
          </div>}
        </article>
      </li>;
    })}</ol>
  </section>;
}

function StateTasks({ anchor, state, run, roles, selected, selectedStep, expanded, expandedTasks, toggle, toggleTask, onOpenSession, select, liveStore }: {
  anchor: string;
  state: WorkflowState; run: WorkflowRun; roles: Role[];
  selected: boolean; selectedStep?: string; expanded: boolean; expandedTasks: ReadonlySet<string>;
  toggle(): void; toggleTask(stateId: string, stepId: string): void;
  onOpenSession?: (id: string) => void;
  select(stateId: string): void;
  liveStore: WorkflowLiveStore;
}) {
  const visits = run.visits.filter(({ stateId }) => stateId === state.id);
  const [visitIndex, setVisitIndex] = useState<number | null>(null);
  const visit = visitIndex === null ? visits.at(-1) : visits[visitIndex];
  const attemptsByStep = new Map<string, WorkflowAttempt[]>();
  for (const attempt of visit?.attempts ?? []) {
    const attempts = attemptsByStep.get(attempt.stepId) ?? [];
    attempts.push(attempt);
    attemptsByStep.set(attempt.stepId, attempts);
  }
  const waves = stateWaves(state);
  const currentStatus = run.currentState === state.id ? run.status : undefined;
  const status = currentStatus ?? (visits.length ? 'succeeded' : 'pending');
  const statusLabel = currentStatus ? translate(runLabels[currentStatus]) : visits.length ? translate('status.executed') : translate('status.notStarted');

  return <section id={anchor} tabIndex={-1} className="afw-panel afw-state" data-selected={selected} data-expanded={expanded}
    aria-label={translate('workflow.state', { p0: state.id })}>
    <button type="button" className="afw-state-summary" aria-expanded={expanded} aria-controls={`${anchor}-details`} onClick={toggle}>
      <ChevronRight size={15} aria-hidden />
      <span className="afw-state-summary-copy">
        <strong>{state.id}</strong>
        <span>{translate(stateLabels[state.kind])} · {translate('workflow.taskCount', { count: state.steps.length })}</span>
      </span>
      {run.currentState === state.id && <span className="afw-state-current">{translate('workflow.currentMarker')}</span>}
      <Status status={status} label={statusLabel} />
    </button>
    <div id={`${anchor}-details`} className="afw-state-details" hidden={!expanded}>
      {visits.length > 1 && <div className="afw-state-controls">
        <Combobox id={`${anchor}-visit`} label={translate('workflow.visits')} value={visitIndex === null ? 'latest' : String(visitIndex)}
          placeholder={translate('workflow.latest')} select={(id) => setVisitIndex(id === 'latest' ? null : Number(id))}
          options={[{ id: 'latest', name: translate('workflow.latest') }, ...visits.slice(0, -1).map((_, index) => ({ id: String(index), name: translate('common.attempt', { p0: index + 1 }) }))]} />
      </div>}
      <div className="afw-board-content">
      {state.kind === 'approval' && state.approval && <details className="afw-state-note">
        <summary>{translate('workflow.approval')}</summary><p>{state.approval}</p>
      </details>}
      {state.kind === 'final' && <p className="afw-muted">{state.final === 'success' ? translate('workflow.successState') : translate('workflow.failureState')}</p>}
      {visit?.approval?.decision && <p className="afw-muted">{translate('workflow.approvalResult')} {eventLabel(visit.approval.decision)}</p>}
      <div className="afw-task-rows">{waves.map(([wave, steps]) => <div key={wave} className="afw-task-group" data-parallel={steps.length > 1 || undefined}>
        {steps.length > 1 && <div className="afw-wave-label">
          {translate('tasks.wave', { p0: wave })}<span>{translate('workflow.parallelTasks', { count: steps.length })}</span>
        </div>}
        {steps.map((step) => {
          const attempts = attemptsByStep.get(step.id) ?? [];
          const result = attempts.at(-1);
          const status = result?.status ?? 'pending';
          const sessionId = result?.sessionId;
          const role = getStepRole(step.agent, roles, run);
          const taskKey = `${state.id}/${step.id}`;
          const taskExpanded = expandedTasks.has(taskKey);
          const roleName = role?.name ?? (step.agent === 'dsh' ? translate('roles.defaultDsh') : step.agent);
          return <article id={`${anchor}#${step.id}`} tabIndex={-1} className="afw-step" key={step.id} data-status={status} data-selected={selectedStep === step.id}>
            <button type="button" className="afw-task-summary" aria-expanded={taskExpanded} aria-controls={`${anchor}-${step.id}-details`}
              aria-label={`${translate('tasks.wave', { p0: step.wave })} · ${step.id} · ${roleName} · ${translate(stepLabels[status])}`}
              onClick={() => toggleTask(state.id, step.id)}>
              <ChevronRight size={13} aria-hidden />
              <span className="afw-task-summary-wave" aria-hidden="true">{String(step.wave).padStart(2, '0')}</span>
              <strong>{step.id}</strong>
              <span className="afw-task-summary-role"><RoleAvatar id={role?.avatar} />{roleName}</span>
              <TaskSignal status={status} />
            </button>
            <div id={`${anchor}-${step.id}-details`} className="afw-task-details" hidden={!taskExpanded}>
              {step.route && <div className="afw-step-route">
                <span>{step.route.provider}</span><span>{step.route.model}</span>
                {step.route.reasoningEffort && <span>{step.route.reasoningEffort}</span>}
              </div>}
              <p>{step.task}</p>
              {(step.scope || step.deliverable || step.acceptance) && <dl className="af-tasklist-contract">
                {step.scope && <div><dt>{translate('tasks.scope')}</dt><dd>{step.scope}</dd></div>}
                {step.deliverable && <div><dt>{translate('tasks.deliverable')}</dt><dd>{step.deliverable}</dd></div>}
                {step.acceptance && <div><dt>{translate('tasks.acceptance')}</dt><dd>{step.acceptance}</dd></div>}
              </dl>}
              {step.dependsOn.length > 0 && <div className="afw-step-deps"><span>{translate('workflow.dependencies')}</span>{step.dependsOn.map((id) => <code key={id}>{id}</code>)}</div>}
              {result?.error && <p className="afw-inline-error"><CircleAlert size={14} aria-hidden />{result.error}</p>}
              {result && <AgentLatestActivity live={liveStore} sessionId={sessionId} output={result.output} running={status === 'running'} />}
              {result?.output && <details className="afw-output"><summary>{translate('workflow.output')}</summary><pre>{result.output}</pre></details>}
              {sessionId && onOpenSession && <Button variant="toolbar" className="afw-step-open" size="sm" icon={<ArrowUpRight size={14} />}
                onClick={() => onOpenSession(sessionId)}>{translate('workflow.openSession')}</Button>}
              {attempts.length > 1 && <details className="afw-output"><summary>{translate('workflow.previousAttempts')}</summary>
                {attempts.slice(0, -1).map((attempt) => <div key={attempt.id} className="afw-attempt">
                  <span>{translate('common.attempt', { p0: attempt.number })}</span><Status status={attempt.status} label={translate(stepLabels[attempt.status])} />
                  {attempt.sessionId && onOpenSession && <Button variant="toolbar" size="sm" icon={<ArrowUpRight size={14} />}
                    onClick={() => onOpenSession(attempt.sessionId!)}>{translate('workflow.openSession')}</Button>}
                </div>)}
              </details>}
            </div>
          </article>;
        })}
        </div>)}
      </div>
      {Object.entries(state.on).length > 0 && <div className="afw-transitions" aria-label={translate('workflow.transitionConditions')}>
        {Object.entries(state.on).map(([event, target]) => <Button key={event} variant="ghost" size="sm"
          className="afw-transition" onClick={() => select(target)}>
          <span>{eventLabel(event)}</span><ChevronRight size={14} aria-hidden /><strong title={target}>{target}</strong>
        </Button>)}
      </div>}
      </div>
    </div>
  </section>;
}

export interface WorkflowPageProps {
  liveStore: WorkflowLiveStore;
  parentSessionId: string;
  initialRunId?: string;
  onOpenSession?: (id: string) => void;
}

function Workbench({ parentSessionId, initialRunId, onOpenSession, liveStore }: WorkflowPageProps) {
  const [roles, setRoles] = useState<Role[]>(emptyRoles);
  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [selectedRunId, setRunId] = useState(initialRunId);
  const [listLoaded, setListLoaded] = useState(false);
  const [selection, setSelection] = useState<{ stateId: string; stepId?: string }>();
  const [expandedStates, setExpandedStates] = useState<Set<string>>(() => new Set());
  const [expandedTasks, setExpandedTasks] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState('');
  const [pollError, setPollError] = useState('');
  const [busy, setBusy] = useState(false);
  const [savingRunIds, setSavingRunIds] = useState<Set<string>>(new Set());
  const [savedRunIds, setSavedRunIds] = useState<Set<string>>(new Set());
  const [saveMessages, setSaveMessages] = useState<Record<string, 'workflow.alreadySaved' | 'workflow.saved'>>({});
  const [saveError, setSaveError] = useState('');
  const [reload, setReload] = useState(0);
  const pending = useRef(false);
  const stateAnchor = useId();

  const summaries = useSyncExternalStore(liveStore.subscribe, () => liveStore.runsFor(parentSessionId));
  const summariesById = new Map(summaries.map(item => [item.id, item]));
  const runsById = new Map(runs.map(item => [item.id, item]));
  const candidates = [...summaries, ...runs.filter(({ id }) => !summariesById.has(id))]
    .sort((a, b) => (runsById.get(b.id)?.createdAt ?? b.updatedAt).localeCompare(runsById.get(a.id)?.createdAt ?? a.updatedAt));
  const preferredRun = candidates.find(isLive) ?? candidates[0];
  const runId = selectedRunId ?? preferredRun?.id;
  const run = runId ? runsById.get(runId) : undefined;
  const loadRunSource = useCallback((signal: AbortSignal) => {
    if (!runId) return Promise.reject(new Error(translate('workflow.unavailable')));
    return request('source', { parentSessionId, id: runId }, signal);
  }, [parentSessionId, runId]);
  const revision = runId ? summariesById.get(runId)?.revision : undefined;
  const historyKey = JSON.stringify([...summariesById.keys()].sort());
  const connectionError = useSyncExternalStore(liveStore.subscribe, () => liveStore.snapshot().errorKey);
  const definition = run?.definition;
  const states = definition ? Object.values(definition.states) : [];
  const visited = new Set(run?.visits.map(({ stateId }) => stateId));
  const hasAttemptedStep = run?.visits.some(({ attempts }) => attempts.length > 0) ?? false;

  useEffect(() => { setSelection(undefined); setExpandedStates(new Set()); setExpandedTasks(new Set()); }, [runId]);
  useEffect(() => {
    if (!selection) return;
    const target = document.getElementById(selection.stepId
      ? `${stateAnchor}-${selection.stateId}#${selection.stepId}`
      : `${stateAnchor}-${selection.stateId}`);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'start' });
  }, [selection, expandedStates, expandedTasks, stateAnchor]);

  function selectState(stateId: string, stepId?: string) {
    setSelection({ stateId, stepId });
    setExpandedStates(current => current.has(stateId) ? current : new Set(current).add(stateId));
    setExpandedTasks(stepId ? new Set([`${stateId}/${stepId}`]) : new Set());
  }

  function toggleTask(stateId: string, stepId: string) {
    const key = `${stateId}/${stepId}`;
    setSelection({ stateId, stepId });
    setExpandedStates(current => current.has(stateId) ? current : new Set(current).add(stateId));
    setExpandedTasks(current => {
      return current.has(key) ? new Set() : new Set([key]);
    });
  }

  function toggleState(stateId: string) {
    setSelection({ stateId });
    setExpandedStates(current => {
      const next = new Set(current);
      if (next.has(stateId)) next.delete(stateId);
      else next.add(stateId);
      return next;
    });
  }

  function storeRun(value: WorkflowRun) {
    setRuns((current) => (current.find(item => item.id === value.id)?.events.length ?? -1) > value.events.length
      ? current : [value, ...current.filter(({ id }) => id !== value.id)]);
  }

  useEffect(() => {
    const controller = new AbortController();
    requestRoles(controller.signal).then(({ roles }) => {
      if (!controller.signal.aborted) setRoles(roles);
    }).catch(() => {});
    return () => controller.abort();
  }, [parentSessionId]);

  useEffect(() => {
    const controller = new AbortController();
    request('list', { parentSessionId }, controller.signal).then((items) => {
      if (controller.signal.aborted) return;
      setRuns((current) => {
        const byId = new Map(current.map(item => [item.id, item]));
        for (const item of items) {
          if ((byId.get(item.id)?.events.length ?? -1) <= item.events.length) byId.set(item.id, item);
        }
        return [...byId.values()];
      });
      setListLoaded(true);
      setError('');
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    });
    return () => controller.abort();
  }, [parentSessionId, historyKey, reload, connectionError]);

  const live = isLive(run);
  useEffect(() => {
    if (busy || !runId) return;
    const id = runId;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const refreshed = await request('get', { id, parentSessionId }, controller.signal);
        if (controller.signal.aborted) return;
        storeRun(refreshed);
        setPollError('');
        if (!isLive(refreshed) || (revision !== undefined && !connectionError)) return;
      } catch (failure) {
        if (controller.signal.aborted) return;
        setPollError(errorMessage(failure));
      }
      timer = setTimeout(refresh, 1300);
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [runId, busy, parentSessionId, reload, revision, connectionError]);

  async function perform(work: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try { await work(); }
    catch (failure) { setError(errorMessage(failure)); }
    finally { pending.current = false; setBusy(false); }
  }

  function selectRun(id: string) {
    setRunId(id);
    setSelection(undefined);
    setPollError('');
    setError('');
  }

  async function saveDefinition() {
    if (!run || savingRunIds.has(run.id)) return;
    setSavingRunIds((current) => new Set(current).add(run.id));
    setSaveError('');
    try {
      const result = await saveWorkflowDefinition(run.id, parentSessionId);
      setSavedRunIds((current) => new Set(current).add(run.id));
      setSaveMessages((current) => ({
        ...current,
        [run.id]: result.duplicate ? 'workflow.alreadySaved' : 'workflow.saved',
      }));
    } catch (failure) {
      setSaveError(errorMessage(failure));
    } finally {
      setSavingRunIds((current) => {
        const next = new Set(current);
        next.delete(run.id);
        return next;
      });
    }
  }

  return <section className="afw-page" aria-label={translate('sidebar.workflows')}>
    <div className="afw-content">
      <header className="afw-header">
        <div className="afw-heading"><span className="afw-logo"><Workflow size={23} aria-hidden /></span><div><h1>{translate('dashboard.title')}</h1><p>{definition?.id ?? 'ACEHarness'}</p></div></div>
        <div className="afw-actions">
          {run ? <>
            <Status status={run.status} label={translate(runLabels[run.status])} />
            <Button variant={savedRunIds.has(run.id) ? 'toolbar' : 'outline'} size="sm"
              icon={savedRunIds.has(run.id) ? <BookmarkCheck size={15} /> : <BookmarkPlus size={15} />}
              aria-label={savedRunIds.has(run.id) ? translate(saveMessages[run.id] ?? 'workflow.saved') : translate('workflow.saveToLibrary')}
              title={!hasAttemptedStep ? translate('workflow.saveHint') : undefined}
              disabled={!hasAttemptedStep || savingRunIds.has(run.id) || savedRunIds.has(run.id)} onClick={() => void saveDefinition()}>
              {savingRunIds.has(run.id) ? translate('common.saving') : savedRunIds.has(run.id) ? translate(saveMessages[run.id] ?? 'workflow.saved') : translate('workflow.saveToLibrary')}
            </Button>
            {live && <Button variant="outline" icon={<Square size={14} />} disabled={!!busy || run.status === 'cancelling'} onClick={() => void perform(async () => {
              storeRun(await request('cancel', { id: run.id, parentSessionId }));
            })}>{translate('workflow.stop')}</Button>}
            {run.status === 'interrupted' && <Button variant="primary" icon={<RotateCcw size={15} />} disabled={!!busy} onClick={() => void perform(async () => {
              storeRun(await request('retry', { id: run.id, parentSessionId }));
              setSelection(undefined);
            })}>{translate('common.retry')}</Button>}
          </> : null}
        </div>
      </header>
      {runs.length > 1 && <div className="afw-toolbar">
        <Combobox id={`${stateAnchor}-runs`} label={translate('workflow.runHistory')} value={runId ?? ''} placeholder={translate('workflow.selectRun')} disabled={busy}
          options={runs.map((item) => ({
            id: item.id, name: item.definition.id,
            detail: `${translate(runLabels[item.status])} · ${item.id.slice(0, 8)}`, icon: <Clock3 size={15} />,
          }))} select={selectRun} />
      </div>}      {run && <section className="afw-progress" aria-label={translate('workflow.runProgress')}>
        {run.objective && <p>{run.objective}</p>}
        <div className="afw-progress-row"><span>{translate('workflow.visited', { visited: visited.size, total: states.length })}</span><span>{translate('workflow.transitionCount', { count: run.transitions, total: run.definition.maxTransitions })}</span></div>
        <progress value={visited.size} max={states.length || 1} aria-label={translate('workflow.reachedStates')} />
        <Button variant="toolbar" size="sm" className="afw-current-link" icon={<GitBranch size={14} />} onClick={() => selectState(run.currentState)}>
          {isLive(run) ? translate('workflow.currentState') : translate('workflow.lastState')} · {run.currentState}
        </Button>
      </section>}
      {(error || pollError || saveError || run?.error) && <div className="afw-alert" role="alert"><CircleAlert size={17} />{error || pollError || saveError || run?.error}
        {!run && (error || pollError) && <Button variant="outline" size="sm" onClick={() => setReload((value) => value + 1)}>{translate('workflow.retryLoad')}</Button>}
      </div>}
      {run?.status === 'waiting_approval' && run.approval && <section className="afw-approval" aria-label={translate('workflow.humanApproval')}>
        <div><h2>{translate('workflow.awaitingHuman')}</h2><p>{run.approval.message}</p></div>
        <div className="afw-actions">{(['rejected', 'approved'] as const).map((decision) => <Button key={decision}
          variant={decision === 'approved' ? 'primary' : 'outline'} disabled={!!busy} onClick={() => {
            const approval = run.approval;
            if (approval) void perform(async () => storeRun(await request('approve', { id: run.id, parentSessionId, approvalId: approval.id, decision })));
          }}>{eventLabel(decision)}</Button>)}</div>
      </section>}
      {run && run.visits.some(visit => visit.attempts.length > 0) && <section className="afw-current-agents" aria-label={translate('activity.title')}>
        <h2>{translate('activity.title')}</h2>
        <div>{run.visits.flatMap(visit => {
          const latest = new Map(visit.attempts.map(attempt => [attempt.stepId, attempt]));
          const steps = run.definition.states[visit.stateId].steps;
          return [...latest.values()].map(attempt => {
            const step = steps.find(item => item.id === attempt.stepId);
            const role = step && getStepRole(step.agent, roles, run);
            return <article key={attempt.id}>
              <button type="button" className="afw-current-agent" onClick={() => selectState(visit.stateId, attempt.stepId)}>
                <RoleAvatar id={role?.avatar} /><strong>{role?.name ?? attempt.stepId}</strong>
                <TaskSignal status={attempt.status} />
              </button>
              <AgentLatestActivity live={liveStore} sessionId={attempt.sessionId} output={attempt.output} running={attempt.status === 'running'} />
            </article>;
          });
        })}</div>
      </section>}
      <section className="afw-panel" aria-label={translate('workflow.stateDiagram')}>
        <header className="afw-panel-header"><div className="afw-panel-name"><GitBranch size={17} /><h2>{translate('workflow.stateDiagram')}</h2>
          {definition && <span>{definition.id}</span>}</div>
        </header>
        {definition ? <WorkflowPreview key={`${runId}:${definition.id}`} loadSource={loadRunSource} graph={
          <WorkflowGraph definition={definition} roles={roles} run={run} select={selectState} />
        } />
          : <div className="afw-empty">{error || pollError ? translate('workflow.unavailable') : !runId && listLoaded
            ? <div>{translate('workflow.noRuns')}<p>{translate('dashboard.emptyHint')}</p></div>
            : translate('workflow.loading')}</div>}
      </section>
      {run && <>
        <TasklistRecords key={run.id} designLocks={run.definition.designLocks} blockers={run.blockers} issues={workflowExecutionIssues(run)} locate={({ stateId, stepId }) => {
          if (!stateId || !run.definition.states[stateId]) return;
          return { label: stepId ? `${stateId} / ${stepId}` : stateId, open: () => selectState(stateId, stepId) };
        }} />
        <WorkflowExecutionOrder run={run} roles={roles} select={selectState} />
      </>}
      {run && <section className="afw-states" aria-label={translate('workflow.allStates')}>
        <header className="afw-states-heading"><div className="afw-panel-name"><Layers3 size={16} /><h2>{translate('workflow.allStates')}</h2></div>
          <span>{translate('workflow.stateCount', { count: states.length })}</span></header>
        {states.map((state) => <StateTasks key={`${runId}:${state.id}`} anchor={`${stateAnchor}-${state.id}`} state={state} run={run} roles={roles}
          onOpenSession={onOpenSession} liveStore={liveStore} selected={selection?.stateId === state.id} selectedStep={selection?.stateId === state.id ? selection.stepId : undefined}
          expanded={expandedStates.has(state.id)} expandedTasks={expandedTasks} toggle={() => toggleState(state.id)} toggleTask={toggleTask} select={selectState} />)}
      </section>}
    </div>
  </section>;
}

export function WorkflowPage(props: WorkflowPageProps) {
  const runKey = JSON.stringify([props.parentSessionId, props.initialRunId]);
  return <><style>{`${graphCss}\n${aceDiagramCss}\n${css}\n${tasklistCss}`}</style><Workbench key={runKey} {...props} /></>;
}

