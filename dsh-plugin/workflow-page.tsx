import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@deepseek-ai/dsh-client-ui-primitives';
import {
  ArrowUpRight, ChevronRight, CircleAlert, Clock3, GitBranch,
  BookmarkCheck, BookmarkPlus, Layers3, RotateCcw, Square, Workflow,
} from 'lucide-react';
import graphCss from 'reactflow/dist/style.css';
import aceDiagramCss from './ace-diagram.css';
import css from './workflow.css';
import { Combobox } from './combobox.js';
import { RoleAvatar } from './role-avatar.js';
import { errorMessage } from './types.js';
import type { Role, Snapshot } from './types.js';
import { eventLabels, getStepRole, WorkflowGraph } from './workflow-graph.js';
import type { WorkflowState } from './workflow-dsl.js';
import type { WorkflowAttempt, WorkflowRun } from './workflow-engine.js';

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
  if (!response.ok) throw new Error(value.error || '工作流请求失败');
  return value;
}

const runLabels: Record<WorkflowRun['status'], string> = {
  running: '运行中', waiting_approval: '等待审批', succeeded: '已完成', failed: '失败',
  interrupted: '已中断', cancelled: '已取消', cancelling: '正在停止',
};
const stepLabels: Record<WorkflowAttempt['status'] | 'pending', string> = {
  pending: '待执行', running: '运行中', succeeded: '已完成', failed: '失败', interrupted: '已中断', cancelled: '已取消',
};
const stateLabels = { steps: '执行', approval: '审批', final: '终态' };
const emptyRoles: Role[] = [];

async function requestRoles(signal: AbortSignal): Promise<Snapshot> {
  const response = await fetch('/aceflow/management', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'snapshot' }), signal,
  });
  if (!response.ok) throw new Error('读取角色列表失败');
  return response.json();
}

async function saveWorkflowDefinition(runId: string, parentSessionId: string): Promise<{ duplicate: boolean }> {
  const response = await fetch('/aceflow/library', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'save', input: { id: runId, parentSessionId } }),
  });
  const value = await response.json() as { duplicate?: unknown; error?: string };
  if (!response.ok) throw new Error(value.error || '保存工作流定义失败');
  return { duplicate: value.duplicate === true };
}

function isLive(run?: WorkflowRun) {
  return run?.status === 'running' || run?.status === 'waiting_approval' || run?.status === 'cancelling';
}

function Status({ status, label }: { status: string; label: string }) {
  return <span className="afw-status" data-status={status}><span aria-hidden />{label}</span>;
}

function StateTasks({ anchor, state, run, roles, selected, selectedStep, onOpenSession, select }: {
  anchor: string;
  state: WorkflowState; run: WorkflowRun; roles: Role[];
  selected: boolean; selectedStep?: string;
  onOpenSession?: (id: string) => void;
  select(stateId: string): void;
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
  const statusLabel = currentStatus ? runLabels[currentStatus] : visits.length ? '已执行' : '未开始';

  return <section id={anchor} tabIndex={-1} className="afw-panel afw-state" data-selected={selected} aria-label={`状态 ${state.id}`}>
    <header className="afw-panel-header">
      <div className="afw-panel-name"><h3>{state.id}</h3><span>{stateLabels[state.kind]}</span></div>
      {visits.length > 1 && <Combobox id={`${anchor}-visit`} label="访问记录" value={visitIndex === null ? 'latest' : String(visitIndex)}
        placeholder="最近一次" select={(id) => setVisitIndex(id === 'latest' ? null : Number(id))}
        options={[{ id: 'latest', name: '最近一次' }, ...visits.slice(0, -1).map((_, index) => ({ id: String(index), name: `第 ${index + 1} 次` }))]} />}
      <Status status={status} label={statusLabel} />
    </header>
    <div className="afw-board-content">
      {state.kind !== 'steps' && <p className="afw-muted">{state.kind === 'approval' ? state.approval : state.final === 'success' ? '成功终态' : '失败终态'}</p>}
      {visit?.approval?.decision && <p className="afw-muted">审批结果 · {eventLabels[visit.approval.decision]}</p>}
      {[...waves].sort(([a], [b]) => a - b).map(([wave, steps]) => <div key={wave} className="afw-wave">
        {steps.length > 1 && <div className="afw-wave-label">{steps.length} 个并行任务</div>}
        <div className="afw-wave-grid">{steps.map((step) => {
          const attempts = attemptsByStep.get(step.id) ?? [];
          const result = attempts.at(-1);
          const status = result?.status ?? 'pending';
          const sessionId = result?.sessionId;
          const role = getStepRole(step.agent, roles, run);
          return <article id={`${anchor}#${step.id}`} tabIndex={-1} className="afw-step" key={step.id} data-status={status} data-selected={selectedStep === step.id}>
            <div className="afw-step-title"><strong>{step.id}</strong><Status status={status} label={stepLabels[status]} /></div>
            <div className="afw-step-agent"><RoleAvatar id={role?.avatar} />{role?.name ?? (step.agent === 'dsh' ? 'DSH 默认 Agent' : step.agent)}</div>
            {step.route && <div className="afw-step-route">
              <span>{step.route.provider}</span><span>{step.route.model}</span>
              {step.route.reasoningEffort && <span>{step.route.reasoningEffort}</span>}
            </div>}
            <p>{step.task}</p>
            {step.dependsOn.length > 0 && <div className="afw-step-deps"><span>依赖</span>{step.dependsOn.map((id) => <code key={id}>{id}</code>)}</div>}
            {result?.error && <p className="afw-inline-error"><CircleAlert size={14} aria-hidden />{result.error}</p>}
            {result?.output && <details className="afw-output"><summary>步骤输出</summary><pre>{result.output}</pre></details>}
            {sessionId && onOpenSession && <Button variant="toolbar" className="afw-step-open" size="sm" icon={<ArrowUpRight size={14} />}
              onClick={() => onOpenSession(sessionId)}>打开对话</Button>}
            {attempts.length > 1 && <details className="afw-output"><summary>此前的尝试</summary>
              {attempts.slice(0, -1).map((attempt) => <div key={attempt.id} className="afw-attempt">
                <span>第 {attempt.number} 次</span><Status status={attempt.status} label={stepLabels[attempt.status]} />
                {attempt.sessionId && onOpenSession && <Button variant="toolbar" size="sm" icon={<ArrowUpRight size={14} />}
                  onClick={() => onOpenSession(attempt.sessionId!)}>打开对话</Button>}
              </div>)}
            </details>}
          </article>;
        })}</div>
      </div>)}
      {Object.entries(state.on).length > 0 && <div className="afw-transitions" aria-label="转换条件">
        {Object.entries(state.on).map(([event, target]) => <Button key={event} variant="ghost" size="sm"
          className="afw-transition" onClick={() => select(target)}>
          <span>{eventLabels[event] ?? event}</span><ChevronRight size={14} aria-hidden /><strong title={target}>{target}</strong>
        </Button>)}
      </div>}
    </div>
  </section>;
}

export interface WorkflowPageProps {
  parentSessionId: string;
  initialRunId: string;
  onOpenSession?: (id: string) => void;
}

function Workbench({ parentSessionId, initialRunId, onOpenSession }: WorkflowPageProps) {
  const [roles, setRoles] = useState<Role[]>(emptyRoles);
  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [runId, setRunId] = useState(initialRunId);
  const [selection, setSelection] = useState<{ stateId: string; stepId?: string }>();
  const [error, setError] = useState('');
  const [pollError, setPollError] = useState('');
  const [busy, setBusy] = useState(false);
  const [savingRunIds, setSavingRunIds] = useState<Set<string>>(new Set());
  const [savedRunIds, setSavedRunIds] = useState<Set<string>>(new Set());
  const [saveMessages, setSaveMessages] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState('');
  const [reload, setReload] = useState(0);
  const pending = useRef(false);
  const stateAnchor = useId();

  const run = runs.find(({ id }) => id === runId);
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
    setRuns((current) => [value, ...current.filter(({ id }) => id !== value.id)]);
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
        if (!isLive(refreshed)) return;
      } catch (failure) {
        if (controller.signal.aborted) return;
        setPollError(errorMessage(failure));
      }
      timer = setTimeout(refresh, 1300);
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [runId, busy, parentSessionId, reload]);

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
        [run.id]: result.duplicate ? '此工作流 DSL 已在资料库中' : '已保存到工作流库',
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

  return <section className="afw-page" aria-label="工作流">
    <div className="afw-content">
      <header className="afw-header">
        <div className="afw-heading"><span className="afw-logo"><Workflow size={23} aria-hidden /></span><div><h1>工作流看板</h1><p>{definition?.id ?? 'AceFlow'}</p></div></div>
        <div className="afw-actions">
          {run ? <>
            <Status status={run.status} label={runLabels[run.status]} />
            <Button variant={savedRunIds.has(run.id) ? 'toolbar' : 'outline'} size="sm"
              icon={savedRunIds.has(run.id) ? <BookmarkCheck size={15} /> : <BookmarkPlus size={15} />}
              aria-label={savedRunIds.has(run.id) ? saveMessages[run.id] : '保存到工作流库'}
              title={!hasAttemptedStep ? '至少有一个任务 Agent 启动后才能保存定义' : undefined}
              disabled={!hasAttemptedStep || savingRunIds.has(run.id) || savedRunIds.has(run.id)} onClick={() => void saveDefinition()}>
              {savingRunIds.has(run.id) ? '保存中…' : savedRunIds.has(run.id) ? saveMessages[run.id] : '保存到工作流库'}
            </Button>
            {live && <Button variant="outline" icon={<Square size={14} />} disabled={!!busy || run.status === 'cancelling'} onClick={() => void perform(async () => {
              storeRun(await request('cancel', { id: run.id, parentSessionId }));
            })}>停止运行</Button>}
            {run.status === 'interrupted' && <Button variant="primary" icon={<RotateCcw size={15} />} disabled={!!busy} onClick={() => void perform(async () => {
              storeRun(await request('retry', { id: run.id, parentSessionId }));
              setSelection(undefined);
            })}>重试</Button>}
          </> : null}
        </div>
      </header>
      {runs.length > 1 && <div className="afw-toolbar">
        <Combobox id={`${stateAnchor}-runs`} label="运行记录" value={runId} placeholder="选择运行记录" disabled={busy}
          options={runs.map((item) => ({
            id: item.id, name: item.definition.id,
            detail: `${runLabels[item.status]} · ${item.id.slice(0, 8)}`, icon: <Clock3 size={15} />,
          }))} select={selectRun} />
      </div>}      {run && <section className="afw-progress" aria-label="运行进度">
        {run.objective && <p>{run.objective}</p>}
        <div className="afw-progress-row"><span>已到达 {visited.size}/{states.length} 个状态</span><span>转移 {run.transitions}/{run.definition.maxTransitions}</span></div>
        <progress value={visited.size} max={states.length || 1} aria-label="已到达状态" />
        <Button variant="toolbar" size="sm" className="afw-current-link" icon={<GitBranch size={14} />} onClick={() => selectState(run.currentState)}>
          {isLive(run) ? '当前状态' : '最后状态'} · {run.currentState}
        </Button>
      </section>}
      {(error || pollError || saveError || run?.error) && <div className="afw-alert" role="alert"><CircleAlert size={17} />{error || pollError || saveError || run?.error}
        {!run && pollError && <Button variant="outline" size="sm" onClick={() => setReload((value) => value + 1)}>重试读取</Button>}
      </div>}
      {run?.status === 'waiting_approval' && run.approval && <section className="afw-approval" aria-label="人工审批">
        <div><h2>等待人工审批</h2><p>{run.approval.message}</p></div>
        <div className="afw-actions">{(['rejected', 'approved'] as const).map((decision) => <Button key={decision}
          variant={decision === 'approved' ? 'primary' : 'outline'} disabled={!!busy} onClick={() => {
            const approval = run.approval;
            if (approval) void perform(async () => storeRun(await request('approve', { id: run.id, parentSessionId, approvalId: approval.id, decision })));
          }}>{eventLabels[decision]}</Button>)}</div>
      </section>}
      <section className="afw-panel" aria-label="状态图">
        <header className="afw-panel-header"><div className="afw-panel-name"><GitBranch size={17} /><h2>状态图</h2>
          {definition && <span>{definition.id}</span>}</div>
        </header>
        {definition ? <WorkflowGraph key={`${runId}:${definition.id}`} definition={definition} roles={roles} run={run} select={selectState} />
          : <div className="afw-empty">{error || pollError ? '暂时无法读取工作流' : '正在载入工作流…'}</div>}
      </section>
      {run && <section className="afw-states" aria-label="全部状态与任务">
        <div className="afw-panel-name"><Layers3 size={17} /><h2>全部状态与任务</h2></div>
        {states.map((state) => <StateTasks key={`${runId}:${state.id}`} anchor={`${stateAnchor}-${state.id}`} state={state} run={run} roles={roles}
          onOpenSession={onOpenSession} selected={selection?.stateId === state.id} selectedStep={selection?.stateId === state.id ? selection.stepId : undefined}
          select={selectState} />)}
      </section>}
    </div>
  </section>;
}

export function WorkflowPage(props: WorkflowPageProps) {
  const runKey = JSON.stringify([props.parentSessionId, props.initialRunId]);
  return <><style>{`${graphCss}\n${aceDiagramCss}\n${css}`}</style><Workbench key={runKey} {...props} /></>;
}

