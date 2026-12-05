import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ComponentType, Dispatch, ReactNode, SetStateAction } from 'react';
import { Button, StateDot } from '@deepseek-ai/dsh-client-ui-primitives';
import {
  Activity, ArrowUpRight, Bot, Check, CircleAlert, Clock3, GitBranch,
  LayoutDashboard, RefreshCw, ShieldCheck, Users,
} from 'lucide-react';
import type { WorkflowRunStatus, WorkflowAttemptStatus } from './workflow-engine.js';
import css from './workflow-dashboard.css';

export const dashboardPanelId = 'aceflow-workflow-dashboard';

export interface WorkflowAgentSummary {
  visitId: string;
  stateId: string;
  stepId: string;
  roleId: string;
  roleName: string;
  provider?: string;
  status: WorkflowAttemptStatus | 'pending';
  sessionId?: string;
  wave: number;
  attempt: number;
}

export interface WorkflowRunSummary {
  id: string;
  workflowId: string;
  status: WorkflowRunStatus;
  currentState: string;
  updatedAt: string;
  revision: number;
  parentSessionId: string;
  agents: WorkflowAgentSummary[];
  graph: {
    initial: string;
    states: { id: string; kind: 'steps' | 'approval' | 'final'; final?: 'success' | 'failure' }[];
    transitions: { from: string; to: string; event: string }[];
  };
  lastTransition?: { from: string; to: string; sequence: number };
  approvalState?: { stateId: string; status: 'waiting_approval' | 'approved' | 'rejected' };
}

interface SessionIndex {
  byId: Record<string, { title?: string; displayTitle?: string }>;
}

interface DashboardContext {
  layout: { selectPanel(id: string | null): void };
  effect(setup: () => () => void): unknown;
  sessions: {
    list: { getSnapshot(): SessionIndex; subscribe(listener: () => void): () => void };
  };
  slots: {
    inject(name: string, register: () => unknown): unknown;
    register<Props>(slot: Record<string, unknown>, component: ComponentType<Props>): unknown;
  };
}

interface DashboardActions {
  openRun(run: WorkflowRunSummary): void;
  openAgent(parentSessionId: string, childSessionId: string): void;
}

const runLabels: Record<WorkflowRunStatus, string> = {
  running: '运行中', waiting_approval: '等待审批', cancelling: '正在停止',
  interrupted: '已中断', succeeded: '已完成', failed: '失败', cancelled: '已取消',
};
const agentLabels: Record<WorkflowAgentSummary['status'], string> = {
  pending: '等待执行', running: '运行中', succeeded: '已完成',
  failed: '失败', interrupted: '已中断', cancelled: '已取消',
};
const settledAgentStatuses = new Set<WorkflowAgentSummary['status']>(['succeeded', 'failed', 'cancelled', 'interrupted']);

interface WorkflowSnapshotFrame {
  sequence: number;
  runs: WorkflowRunSummary[];
}

interface WorkflowUpdateFrame {
  sequence: number;
  runId: string;
  revision: number;
  summary: WorkflowRunSummary | null;
  transition?: { from: string; to: string };
}

function readWorkflowSnapshot(text: string): WorkflowSnapshotFrame {
  const value: unknown = JSON.parse(text);
  if (typeof value !== 'object' || value === null || !('sequence' in value)
    || typeof value.sequence !== 'number' || !Number.isSafeInteger(value.sequence)
    || !('runs' in value) || !Array.isArray(value.runs)) {
    throw new Error('DSH Host 发来了无效的工作流快照');
  }
  return value as WorkflowSnapshotFrame;
}

function readWorkflowUpdate(text: string): WorkflowUpdateFrame {
  const value: unknown = JSON.parse(text);
  if (typeof value !== 'object' || value === null || !('sequence' in value)
    || typeof value.sequence !== 'number' || !Number.isSafeInteger(value.sequence)
    || !('runId' in value) || typeof value.runId !== 'string'
    || !('revision' in value) || typeof value.revision !== 'number' || !Number.isSafeInteger(value.revision)
    || !('summary' in value) || (value.summary !== null && (typeof value.summary !== 'object'
      || !('id' in value.summary) || value.summary.id !== value.runId
      || !('revision' in value.summary) || value.summary.revision !== value.revision))) {
    throw new Error('DSH Host 发来了无效的工作流更新');
  }
  return value as WorkflowUpdateFrame;
}

function changedRunIds(previous: WorkflowRunSummary[], next: WorkflowRunSummary[]) {
  const oldById = new Map(previous.map((run) => [run.id, run]));
  return new Set(next.filter((run) => {
    const previousRun = oldById.get(run.id);
    return previousRun === undefined || previousRun.revision !== run.revision;
  }).map(({ id }) => id));
}

function changedAgentIds(previous: WorkflowRunSummary[], next: WorkflowRunSummary[]) {
  const oldByRun = new Map(previous.map((run) => [run.id, run]));
  const changed = new Set<string>();
  for (const run of next) {
    const oldRun = oldByRun.get(run.id);
    if (!oldRun || oldRun.revision === run.revision) continue;
    const oldAgents = new Map(oldRun.agents.map((agent) => [
      `${agent.visitId}\0${agent.stepId}`, agent,
    ]));
    for (const agent of run.agents) {
      const oldAgent = oldAgents.get(`${agent.visitId}\0${agent.stepId}`);
      if (oldAgent && oldAgent.status !== agent.status) {
        changed.add(`${run.id}\0${agent.visitId}\0${agent.stepId}`);
      }
    }
  }
  return changed;
}

function changedTransitionIds(previous: WorkflowRunSummary[], next: WorkflowRunSummary[]) {
  const oldById = new Map(previous.map((run) => [run.id, run]));
  return new Set(next.filter((run) => {
    const oldRun = oldById.get(run.id);
    return oldRun !== undefined && run.lastTransition?.sequence !== oldRun.lastTransition?.sequence;
  }).map(({ id }) => id));
}

function holdPulse(ids: Set<string>, duration: number, timers: Map<string, ReturnType<typeof setTimeout>>,
  update: Dispatch<SetStateAction<Set<string>>>) {
  if (!ids.size) return;
  update((current) => new Set([...current, ...ids]));
  for (const id of ids) {
    const previous = timers.get(id);
    if (previous) clearTimeout(previous);
    timers.set(id, setTimeout(() => {
      timers.delete(id);
      update((current) => {
        if (!current.has(id)) return current;
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    }, duration));
  }
}

function clearPulses(timers: Map<string, ReturnType<typeof setTimeout>>,
  update: Dispatch<SetStateAction<Set<string>>>) {
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
  update(new Set());
}

function relativeTime(value: string, now: number) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return '更新状态未知';
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (seconds < 5) return '刚刚更新';
  if (seconds < 60) return `${seconds} 秒前更新`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes} 分钟前更新` : `${Math.floor(minutes / 60)} 小时前更新`;
}

function Progress({ agents }: { agents: WorkflowAgentSummary[] }) {
  const done = agents.filter(({ status }) => settledAgentStatuses.has(status)).length;
  const percent = agents.length === 0 ? 0 : Math.round((done / agents.length) * 100);
  return <div className="af-dashboard-progress" role="img" aria-label={`任务进度 ${done} / ${agents.length}`}>
    <div className="af-dashboard-progress-track"><span style={{ width: `${percent}%` }} /></div>
    <span>{done}<i>/</i>{agents.length}<i>·</i>{percent}%</span>
  </div>;
}

function RunCard({ run, title, now, updateSequence, transitionPulse, changedAgents, openRun, openAgent }: {
  run: WorkflowRunSummary;
  title: string;
  now: number;
  updateSequence?: number;
  transitionPulse: boolean;
  changedAgents: Set<string>;
  openRun(run: WorkflowRunSummary): void;
  openAgent(parentSessionId: string, childSessionId: string): void;
}) {
  const running = run.agents.filter(({ status }) => status === 'running').length;
  const pending = run.agents.filter(({ status }) => status === 'pending').length;
  const failed = run.agents.filter(({ status }) => status === 'failed').length;
  const succeeded = run.agents.filter(({ status }) => status === 'succeeded').length;
  const waves = useMemo(() => {
    const grouped = new Map<string, { stateId: string; wave: number; agents: WorkflowAgentSummary[] }>();
    for (const agent of run.agents) {
      const key = `${agent.visitId}:${agent.wave}`;
      const group = grouped.get(key) ?? { stateId: agent.stateId, wave: agent.wave, agents: [] };
      group.agents.push(agent);
      grouped.set(key, group);
    }
    return [...grouped.values()];
  }, [run.agents]);

  return <article className="af-dashboard-run" data-status={run.status}>
    {updateSequence !== undefined && <span className="af-dashboard-update-trace" key={updateSequence} aria-hidden />}
    <header className="af-dashboard-run-head">
      <div className="af-dashboard-run-title">
        <span className="af-dashboard-run-icon"><GitBranch size={18} aria-hidden /></span>
        <span className="af-dashboard-run-copy">
          <span className="af-dashboard-workflow-name" title={run.workflowId}>{run.workflowId}</span>
          <span className="af-dashboard-run-meta">
            <code title={run.id}>RUN · {run.id.slice(0, 8)}</code>
            <i aria-hidden>·</i><span title={title}>{title}</span>
          </span>
        </span>
      </div>
      <Button type="button" variant="outline" size="sm" className="af-dashboard-open-run"
        aria-label={`打开 ${run.workflowId} 的完整状态图`} onClick={() => openRun(run)}>
        <span>打开状态图</span><ArrowUpRight size={15} aria-hidden />
      </Button>
    </header>

    <div className="af-dashboard-run-status">
      <span className="af-dashboard-status" data-status={run.status}>
        {run.status === 'running' ? <StateDot state="ongoing" /> : <Activity size={13} aria-hidden />}
        {runLabels[run.status]}
      </span>
      {run.approvalState?.status === 'waiting_approval' &&
        <span className="af-dashboard-approval"><ShieldCheck size={14} aria-hidden />等待审批 · {run.approvalState.stateId}</span>}
      <span className="af-dashboard-state-current" title={'当前状态 · ' + run.currentState}>状态 · {run.currentState}</span>
      <Progress agents={run.agents} />
      <time dateTime={run.updatedAt}>{relativeTime(run.updatedAt, now)}</time>
    </div>
    {run.lastTransition && <StateTransition run={run} pulse={transitionPulse} />}

    <div className="af-dashboard-agent-stats" aria-label="任务状态">
      {running > 0 && <span data-status="running"><StateDot state="ongoing" />{running} 运行中</span>}
      {pending > 0 && <span data-status="pending"><Clock3 size={13} aria-hidden />{pending} 等待</span>}
      {succeeded > 0 && <span data-status="succeeded"><Check size={13} aria-hidden />{succeeded} 完成</span>}
      {failed > 0 && <span data-status="failed"><CircleAlert size={13} aria-hidden />{failed} 失败</span>}
      {run.agents.length === 0 && <span>尚无任务节点</span>}
    </div>

    {waves.map(({ stateId, wave, agents }, index) => <section className="af-dashboard-wave" key={`${stateId}:${wave}:${index}`}
      data-active={run.status === 'running' || undefined}
      data-wave-changed={agents.some((agent) => changedAgents.has(`${run.id}\0${agent.visitId}\0${agent.stepId}`)) || undefined}
      aria-label={`${stateId} 第 ${wave} 波任务`}>
      <div className="af-dashboard-wave-title"><span>{stateId} · WAVE {String(wave).padStart(2, '0')}</span>
        {agents.length > 1 && <span>{agents.length} 个并行 Agent</span>}
      </div>
      <ul>
        {agents.map((agent) => {
          const childId = agent.sessionId;
          const sessionHandle = childId ? childId.slice(0, 8) : undefined;
          const agentChanged = changedAgents.has(`${run.id}\0${agent.visitId}\0${agent.stepId}`);
          return <li key={`${agent.visitId}:${agent.stepId}`} data-agent-changed={agentChanged || undefined}>
            {childId
              ? <button type="button" className="af-dashboard-agent" title={`打开 ${agent.roleName} 的 DSH 子会话`}
                onClick={() => openAgent(run.parentSessionId, childId)}>
                <span className="af-dashboard-agent-icon"><Bot size={15} aria-hidden /></span>
                <AgentCopy agent={agent} />
                <AgentStatus agent={agent} sessionHandle={sessionHandle} changed={agentChanged} />
                <ArrowUpRight size={14} aria-hidden />
              </button>
              : <div className="af-dashboard-agent" data-clickable="false">
                <span className="af-dashboard-agent-icon"><Bot size={15} aria-hidden /></span>
                <AgentCopy agent={agent} />
                <AgentStatus agent={agent} changed={agentChanged} />
              </div>}
          </li>;
        })}
      </ul>
    </section>)}
  </article>;
}

function StateTransition({ run, pulse }: { run: WorkflowRunSummary; pulse: boolean }) {
  const transition = run.lastTransition;
  const edge = transition && run.graph.transitions.find(({ from, to }) => from === transition.from && to === transition.to);
  if (!transition || !edge) return null;
  const source = run.graph.states.find(({ id }) => id === transition.from);
  const destination = run.graph.states.find(({ id }) => id === transition.to);
  return <div className="af-dashboard-transition" data-pulse={pulse || undefined} key={transition.sequence}
    aria-label={'状态转移 ' + transition.from + ' 到 ' + transition.to}>
    <span className="af-dashboard-state-node" data-kind={source?.kind}><small>FROM</small>{transition.from}</span>
    <span className="af-dashboard-state-edge" aria-hidden><small>{edge.event}</small><i /></span>
    <span className="af-dashboard-state-node af-dashboard-state-node-current" data-kind={destination?.kind}>
      <small>ACTIVE</small>{transition.to}
    </span>
  </div>;
}

function AgentCopy({ agent }: { agent: WorkflowAgentSummary }) {
  return <span className="af-dashboard-agent-copy">
    <strong title={agent.roleName}>{agent.roleName}</strong>
    <span title={`${agent.stateId} / ${agent.stepId}`}>{agent.stateId} / {agent.stepId}</span>
    {agent.provider && <span className="af-dashboard-provider" title={`提供商 · ${agent.provider}`}>{agent.provider}</span>}
  </span>;
}

function AgentStatus({ agent, sessionHandle, changed }: {
  agent: WorkflowAgentSummary; sessionHandle?: string; changed: boolean;
}) {
  return <span className="af-dashboard-agent-trailing">
    <span key={`${agent.status}:${changed}`} className="af-dashboard-agent-status" data-status={agent.status}
      data-status-changed={changed || undefined}>
      {agent.status === 'running' ? <StateDot state="ongoing" /> : null}
      {agentLabels[agent.status]}
      {agent.attempt > 1 && <small>第 {agent.attempt} 次</small>}
    </span>
    {sessionHandle && <code title={`DSH 子会话 ${agent.sessionId}`}>{sessionHandle}</code>}
  </span>;
}

export function registerWorkflowDashboard(ctx: DashboardContext, actions: DashboardActions) {
  ctx.effect(() => {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
    return () => style.remove();
  });
  function Dashboard() {
    const [runs, setRuns] = useState<WorkflowRunSummary[]>([]);
    const [error, setError] = useState('');
    const [retry, setRetry] = useState(0);
    const [now, setNow] = useState(Date.now());
    const [changedRunSet, setChangedRunSet] = useState<Set<string>>(new Set());
    const [changedAgentSet, setChangedAgentSet] = useState<Set<string>>(new Set());
    const [transitionRunSet, setTransitionRunSet] = useState<Set<string>>(new Set());
    const runPulseTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
    const agentPulseTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
    const transitionPulseTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
    const runsRef = useRef<WorkflowRunSummary[]>([]);
    const sequenceRef = useRef(-1);
    const sessionsSubscribe = (listener: () => void) => ctx.sessions.list.subscribe(listener);
    const sessionsSnapshot = () => ctx.sessions.list.getSnapshot();
    const sessions = useSyncExternalStore(sessionsSubscribe, sessionsSnapshot);

    useEffect(() => {
      const source = new EventSource('/aceflow/workflows/events');
      let reconnectTimer: ReturnType<typeof setTimeout>;
      const applySnapshot = (event: MessageEvent<string>) => {
        try {
          const frame = readWorkflowSnapshot(event.data);
          clearPulses(runPulseTimers.current, setChangedRunSet);
          clearPulses(agentPulseTimers.current, setChangedAgentSet);
          clearPulses(transitionPulseTimers.current, setTransitionRunSet);
          sequenceRef.current = frame.sequence;
          runsRef.current = frame.runs;
          setRuns(frame.runs);
          setNow(Date.now());
          setError('');
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      };
      const applyUpdate = (event: MessageEvent<string>) => {
        try {
          const frame = readWorkflowUpdate(event.data);
          if (frame.sequence <= sequenceRef.current) return;
          const previous = runsRef.current;
          const oldRun = previous.find(({ id }) => id === frame.runId);
          sequenceRef.current = frame.sequence;
          if (frame.summary === null) {
            const next = previous.filter(({ id }) => id !== frame.runId);
            runsRef.current = next;
            setRuns(next);
            clearPulses(runPulseTimers.current, setChangedRunSet);
            clearPulses(agentPulseTimers.current, setChangedAgentSet);
            clearPulses(transitionPulseTimers.current, setTransitionRunSet);
            reconnectTimer = setTimeout(() => {
              if (source.readyState === EventSource.CLOSED) return;
              source.close();
              sequenceRef.current = -1;
              setRetry((value) => value + 1);
            }, 0);
          } else if (oldRun === undefined || oldRun.revision < frame.revision) {
            const next = [frame.summary, ...previous.filter(({ id }) => id !== frame.runId)]
              .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)).slice(0, 50);
            runsRef.current = next;
            setRuns(next);
            holdPulse(changedRunIds(previous, next), 700, runPulseTimers.current, setChangedRunSet);
            holdPulse(changedAgentIds(previous, next), 460, agentPulseTimers.current, setChangedAgentSet);
            holdPulse(changedTransitionIds(previous, next), 760, transitionPulseTimers.current, setTransitionRunSet);
          }
          setNow(Date.now());
          setError('');
        } catch (cause) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      };
      source.addEventListener('snapshot', (event) => applySnapshot(event as MessageEvent<string>));
      source.addEventListener('update', (event) => applyUpdate(event as MessageEvent<string>));
      source.addEventListener('open', () => setError(''));
      source.addEventListener('error', () => setError('DSH 实时连接中断，正在重连'));
      return () => {
        source.close();
        clearTimeout(reconnectTimer);
        for (const timers of [runPulseTimers.current, agentPulseTimers.current, transitionPulseTimers.current]) {
          for (const timer of timers.values()) clearTimeout(timer);
          timers.clear();
        }
      };
    }, [retry]);

    const runningAgents = runs.reduce((sum, run) => sum + run.agents.filter(({ status }) => status === 'running').length, 0);
    const approvals = runs.filter((run) => run.status === 'waiting_approval').length;
    const attention = runs.filter((run) => run.status === 'interrupted').length;

    return <section className="af-dashboard-page" aria-label="工作流看板">
      <header className="af-dashboard-hero">
        <div className="af-dashboard-orbit" aria-hidden><i /><i /><i /></div>
        <div className="af-dashboard-hero-content">
          <div className="af-dashboard-eyebrow"><span /><span>ACEFLOW · LIVE OPERATIONS</span></div>
          <div className="af-dashboard-title-row">
            <span className="af-dashboard-title-icon"><LayoutDashboard size={22} aria-hidden /></span>
            <div><h1>工作流看板</h1><p>当前 DSH Host 的运行态 · 自动更新</p></div>
          </div>
          <div className="af-dashboard-metrics">
            <Metric label="活跃工作流" value={runs.length} icon={<GitBranch size={15} />} />
            <Metric label="执行中 Agent" value={runningAgents} icon={<Users size={15} />} />
            <Metric label="等待审批" value={approvals} icon={<ShieldCheck size={15} />} />
            <Metric label="待恢复" value={attention} icon={<CircleAlert size={15} />} />
          </div>
        </div>
      </header>

      <div className="af-dashboard-section-head">
        <div><h2><Activity size={17} aria-hidden />工作流运行</h2><p>最多展示最近更新的 50 项运行</p></div>
        <Button type="button" variant="toolbar" size="sm" icon={<RefreshCw size={14} />}
          aria-label="重新连接实时看板" title="重新连接" onClick={() => {
            sequenceRef.current = -1;
            setError('');
            setRetry((value) => value + 1);
          }} />
      </div>

      {error && <div className="af-dashboard-error" role="alert">
        <CircleAlert size={17} aria-hidden /><span>{error}</span>
        <Button type="button" variant="outline" size="sm" onClick={() => {
          sequenceRef.current = -1;
          setError('');
          setRetry((value) => value + 1);
        }}>重连</Button>
      </div>}

      {runs.length > 0 ? <div className="af-dashboard-runs">
        {runs.map((run) => {
          const row = sessions.byId[run.parentSessionId];
          const title = row?.title?.trim() || `会话 · ${run.parentSessionId.slice(0, 8)}`;
          return <RunCard key={run.id} run={run} title={title} now={now}
            updateSequence={changedRunSet.has(run.id) ? run.revision : undefined}
            transitionPulse={transitionRunSet.has(run.id)} changedAgents={changedAgentSet}
            openRun={actions.openRun} openAgent={actions.openAgent} />;
        })}
      </div> : !error ? <div className="af-dashboard-empty">
        <span><GitBranch size={22} aria-hidden /></span>
        <strong>当前没有活跃工作流</strong>
        <p>已确认的工作流会出现在这里，状态将随 Host 执行实时更新。</p>
      </div> : null}

      <footer className="af-dashboard-foot"><span className="af-dashboard-live-mark" />DSH Host 状态源 · {runs.length} / 50</footer>
    </section>;
  }

  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: dashboardPanelId }, Dashboard));
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: dashboardPanelId, order: 10, label: '看板',
  }, () => <LayoutDashboard size={17} />));
}

function Metric({ label, value, icon }: { label: string; value: number; icon: ReactNode }) {
  return <div className="af-dashboard-metric"><span>{icon}</span><strong key={value} data-count={value}>{value}</strong><small>{label}</small></div>;
}
