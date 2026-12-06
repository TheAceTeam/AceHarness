import { translate, type CopyKey } from '../locale.js';
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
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
import type { WorkflowAttempt, WorkflowRun, WorkflowState } from '../../shared/workflow-types.js';
import type { WorkflowLiveStore } from './workflow-live.js';
import { AgentLatestActivity } from './agent-activity.js';
import { TaskSignal } from './agent-progress.js';

type Decision = 'approved' | 'rejected';
type RunReference = { id: string; parentSessionId: string };
type WorkflowActions = {
  list: { input: { parentSessionId: string }; result: WorkflowRun[] };
  get: { input: RunReference; result: WorkflowRun };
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

function isLive(run?: WorkflowRun) {
  return run?.status === 'running' || run?.status === 'waiting_approval' || run?.status === 'cancelling';
}

function Status({ status, label }: { status: string; label: string }) {
  return <span className="afw-status" data-status={status}><span aria-hidden />{label}</span>;
}

function StateTasks({ anchor, state, run, roles, selected, selectedStep, onOpenSession, select, liveStore }: {
  anchor: string;
  state: WorkflowState; run: WorkflowRun; roles: Role[];
  selected: boolean; selectedStep?: string;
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
  const waves = new Map<number, WorkflowState['steps']>();
  for (const step of state.steps) {
    const group = waves.get(step.wave) ?? [];
    group.push(step);
    waves.set(step.wave, group);
  }
  const currentStatus = run.currentState === state.id ? run.status : undefined;
  const status = currentStatus ?? (visits.length ? 'succeeded' : 'pending');
  const statusLabel = currentStatus ? translate(runLabels[currentStatus]) : visits.length ? translate('status.executed') : translate('status.notStarted');

  return <section id={anchor} tabIndex={-1} className="afw-panel afw-state" data-selected={selected} aria-label={translate('workflow.state', { p0: state.id })}>
    <header className="afw-panel-header">
      <div className="afw-panel-name"><h3>{state.id}</h3><span>{translate(stateLabels[state.kind])}</span></div>
      {visits.length > 1 && <Combobox id={`${anchor}-visit`} label={translate('workflow.visits')} value={visitIndex === null ? 'latest' : String(visitIndex)}
        placeholder={translate('workflow.latest')} select={(id) => setVisitIndex(id === 'latest' ? null : Number(id))}
        options={[{ id: 'latest', name: translate('workflow.latest') }, ...visits.slice(0, -1).map((_, index) => ({ id: String(index), name: translate('common.attempt', { p0: index + 1 }) }))]} />}
      <Status status={status} label={statusLabel} />
    </header>
    <div className="afw-board-content">
      {state.kind !== 'steps' && <p className="afw-muted">{state.kind === 'approval' ? state.approval : state.final === 'success' ? translate('workflow.successState') : translate('workflow.failureState')}</p>}
      {visit?.approval?.decision && <p className="afw-muted">{translate('workflow.approvalResult')} {eventLabel(visit.approval.decision)}</p>}
      {[...waves].sort(([a], [b]) => a - b).map(([wave, steps]) => <div key={wave} className="afw-wave">
        {steps.length > 1 && <div className="afw-wave-label">{translate('workflow.parallelTasks', { count: steps.length })}</div>}
        <div className="afw-wave-grid">{steps.map((step) => {
          const attempts = attemptsByStep.get(step.id) ?? [];
          const result = attempts.at(-1);
          const status = result?.status ?? 'pending';
          const sessionId = result?.sessionId;
          const role = getStepRole(step.agent, roles, run);
          return <article id={`${anchor}#${step.id}`} tabIndex={-1} className="afw-step" key={step.id} data-status={status} data-selected={selectedStep === step.id}>
            <div className="afw-step-title"><strong>{step.id}</strong><TaskSignal status={status} /></div>
            <div className="afw-step-agent"><RoleAvatar id={role?.avatar} />{role?.name ?? (step.agent === 'dsh' ? translate('roles.defaultDsh') : step.agent)}</div>
            {step.route && <div className="afw-step-route">
              <span>{step.route.provider}</span><span>{step.route.model}</span>
              {step.route.reasoningEffort && <span>{step.route.reasoningEffort}</span>}
            </div>}
            <p>{step.task}</p>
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
          </article>;
        })}</div>
      </div>)}
      {Object.entries(state.on).length > 0 && <div className="afw-transitions" aria-label={translate('workflow.transitionConditions')}>
        {Object.entries(state.on).map(([event, target]) => <Button key={event} variant="ghost" size="sm"
          className="afw-transition" onClick={() => select(target)}>
          <span>{eventLabel(event)}</span><ChevronRight size={14} aria-hidden /><strong title={target}>{target}</strong>
        </Button>)}
      </div>}
    </div>
  </section>;
}

export interface WorkflowPageProps {
  liveStore: WorkflowLiveStore;
  parentSessionId: string;
  initialRunId: string;
  onOpenSession?: (id: string) => void;
}

function Workbench({ parentSessionId, initialRunId, onOpenSession, liveStore }: WorkflowPageProps) {
  const [roles, setRoles] = useState<Role[]>(emptyRoles);
  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [runId, setRunId] = useState(initialRunId);
  const [selection, setSelection] = useState<{ stateId: string; stepId?: string }>();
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

  const run = runs.find(({ id }) => id === runId);
  const revision = useSyncExternalStore(liveStore.subscribe, () =>
    liveStore.runsFor(parentSessionId).find(item => item.id === runId)?.revision);
  const connectionError = useSyncExternalStore(liveStore.subscribe, () => liveStore.snapshot().errorKey);
  const definition = run?.definition;
  const states = definition ? Object.values(definition.states) : [];
  const visited = new Set(run?.visits.map(({ stateId }) => stateId));
  const hasAttemptedStep = run?.visits.some(({ attempts }) => attempts.length > 0) ?? false;

  function selectState(stateId: string, stepId?: string) {
    setSelection({ stateId, stepId });
    const target = document.getElementById(stepId ? `${stateAnchor}-${stateId}#${stepId}` : `${stateAnchor}-${stateId}`);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'start' });
  }

  function storeRun(value: WorkflowRun) {
    setRuns((current) => (current.find(item => item.id === value.id)?.events.length ?? -1) > value.events.length
      ? current : [value, ...current.filter(({ id }) => id !== value.id)]);
  }

  useEffect(() => {
    const controller = new AbortController();
    const fail = (failure: unknown) => { if (!controller.signal.aborted) setError(errorMessage(failure)); };
    requestRoles(controller.signal).then(({ roles }) => {
      if (!controller.signal.aborted) setRoles(roles);
    }).catch(() => {});
    request('list', { parentSessionId }, controller.signal).then((items) => {
      if (!controller.signal.aborted) setRuns((current) => {
        const existing = new Set(current.map(({ id }) => id));
        return [...current, ...items.filter(({ id }) => !existing.has(id))];
      });
    }).catch(fail);
    return () => controller.abort();
  }, [parentSessionId]);

  const live = isLive(run);
  useEffect(() => {
    if (busy) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const refreshed = await request('get', { id: runId, parentSessionId }, controller.signal);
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
        <div className="afw-heading"><span className="afw-logo"><Workflow size={23} aria-hidden /></span><div><h1>{translate('dashboard.title')}</h1><p>{definition?.id ?? 'AceFlow'}</p></div></div>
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
        <Combobox id={`${stateAnchor}-runs`} label={translate('workflow.runHistory')} value={runId} placeholder={translate('workflow.selectRun')} disabled={busy}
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
        {!run && pollError && <Button variant="outline" size="sm" onClick={() => setReload((value) => value + 1)}>{translate('workflow.retryLoad')}</Button>}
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
        {definition ? <WorkflowGraph key={`${runId}:${definition.id}`} definition={definition} roles={roles} run={run} select={selectState} />
          : <div className="afw-empty">{error || pollError ? translate('workflow.unavailable') : translate('workflow.loading')}</div>}
      </section>
      {run && <section className="afw-states" aria-label={translate('workflow.allStates')}>
        <div className="afw-panel-name"><Layers3 size={17} /><h2>{translate('workflow.allStates')}</h2></div>
        {states.map((state) => <StateTasks key={`${runId}:${state.id}`} anchor={`${stateAnchor}-${state.id}`} state={state} run={run} roles={roles}
          onOpenSession={onOpenSession} liveStore={liveStore} selected={selection?.stateId === state.id} selectedStep={selection?.stateId === state.id ? selection.stepId : undefined}
          select={selectState} />)}
      </section>}
    </div>
  </section>;
}

export function WorkflowPage(props: WorkflowPageProps) {
  const runKey = JSON.stringify([props.parentSessionId, props.initialRunId]);
  return <><style>{`${graphCss}\n${aceDiagramCss}\n${css}`}</style><Workbench key={runKey} {...props} /></>;
}

