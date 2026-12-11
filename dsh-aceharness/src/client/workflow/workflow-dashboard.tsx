import { localized, translate, type CopyKey } from '../locale.js';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ComponentType, Dispatch, ReactNode, SetStateAction } from 'react';
import { Button, StateDot } from '@deepseek-ai/dsh-client-ui-primitives';
import {
  Activity, ArrowUpRight, Bot, Check, CircleAlert, Clock3, GitBranch,
  LayoutDashboard, MessageSquareText, RefreshCw, ShieldCheck, Users,
} from 'lucide-react';
import { activityExcerpt, type AgentActivity } from '../../shared/agent-activity.js';
import type { WorkflowAgentSummary, WorkflowRunStatus, WorkflowRunSummary } from '../../shared/workflow-types.js';
import css from './workflow-dashboard.css';
import type { LiveAgentActivity, WorkflowLiveStore } from './workflow-live.js';
import { OpcProgress, OpcTaskRows } from '../opc/opc-board.js';
import { AgentChecklistProgress, TaskProgress } from './agent-progress.js';
import { WorkbenchMotion } from './workbench-motion.js';
import { RoleAvatar } from '../roles/role-avatar.js';

export const dashboardPanelId = 'aceflow-workflow-dashboard';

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
  openOpc(sessionId: string): void;
  openAgent(parentSessionId: string, childSessionId: string): void;
}

const runLabels: Record<WorkflowRunStatus, CopyKey> = {
  running: 'status.running', waiting_approval: 'status.waitingApproval', cancelling: 'status.cancelling',
  interrupted: 'status.interrupted', succeeded: 'status.succeeded', failed: 'status.failed', cancelled: 'status.cancelled',
};
const agentLabels: Record<WorkflowAgentSummary['status'], CopyKey> = {
  pending: 'status.queued', running: 'status.running', succeeded: 'status.succeeded',
  failed: 'status.failed', interrupted: 'status.interrupted', cancelled: 'status.cancelled',
};
const toolActivityLabels: Record<Extract<AgentActivity, { kind: 'tool' }>['status'], CopyKey> = {
  running: 'activity.toolCall', succeeded: 'activity.toolDone', failed: 'activity.toolError',
};
const settledAgentStatuses = new Set<WorkflowAgentSummary['status']>(['succeeded', 'failed', 'cancelled', 'interrupted']);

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

function relativeTime(value: string, now: number) {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return translate('dashboard.updateUnknown');
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (seconds < 5) return translate('dashboard.updatedNow');
  if (seconds < 60) return translate('dashboard.updatedSeconds', { p0: seconds });
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? translate('dashboard.updatedMinutes', { p0: minutes }) : translate('dashboard.updatedHours', { p0: Math.floor(minutes / 60) });
}

function Progress({ agents }: { agents: WorkflowAgentSummary[] }) {
  const done = agents.filter(({ status }) => settledAgentStatuses.has(status)).length;
  const percent = agents.length === 0 ? 0 : Math.round((done / agents.length) * 100);
  return <div className="af-dashboard-progress" role="img" aria-label={translate('dashboard.taskProgress', { p0: done, p1: agents.length })}>
    <TaskProgress states={agents.map(agent => agent.status)} label={translate('dashboard.taskProgress', { p0: done, p1: agents.length })} />
    <span>{done}<i>/</i>{agents.length}<i>·</i>{percent}%</span>
  </div>;
}

function RunCard({ live, run, title, now, updateSequence, transitionPulse, changedAgents, openRun, openAgent }: {
  live: WorkflowLiveStore;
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
  const interrupted = run.agents.filter(({ status }) => status === 'interrupted').length;
  const succeeded = run.agents.filter(({ status }) => status === 'succeeded').length;
  const showAgentStats = running > 0 || pending > 0 || failed > 0 || interrupted > 0
    || run.agents.length === 0 || (run.status === 'running' && succeeded > 0);
  const waves = useMemo(() => {
    const grouped = new Map<string, { key: string; visitId: string; stateId: string; wave: number; agents: WorkflowAgentSummary[] }>();
    for (const agent of run.agents) {
      const key = `${agent.visitId}:${agent.wave}`;
      const group = grouped.get(key) ?? { key, visitId: agent.visitId, stateId: agent.stateId, wave: agent.wave, agents: [] };
      group.agents.push(agent);
      grouped.set(key, group);
    }
    return [...grouped.values()].sort((a, b) => a.stateId === b.stateId ? a.wave - b.wave : 0);
  }, [run.agents]);
  const focusedWave = useMemo(() => {
    const currentWaves = waves.filter(wave => wave.stateId === run.currentState);
    return currentWaves.find(wave => wave.agents.some(agent => agent.status === 'running'))
      ?? waves.find(wave => wave.agents.some(agent => agent.status === 'running'))
      ?? currentWaves.find(wave => wave.agents.some(agent => agent.status === 'failed' || agent.status === 'interrupted'))
      ?? (run.status === 'running' ? currentWaves.find(wave => wave.agents.some(agent => agent.status === 'pending')) : undefined)
      ?? currentWaves.at(-1)
      ?? waves.at(-1);
  }, [waves, run.currentState, run.status]);

  return <article className="af-dashboard-run" data-status={run.status}>
    {updateSequence !== undefined && <span className="af-dashboard-update-trace" key={updateSequence} aria-hidden />}
    <header className="af-dashboard-run-head">
      <div className="af-dashboard-run-title">
        <span className="af-dashboard-run-icon"><GitBranch size={18} aria-hidden /></span>
        <span className="af-dashboard-run-copy">
          <span className="af-dashboard-workflow-name" title={run.workflowId}>{run.workflowId}</span>
          <span className="af-dashboard-run-meta" title={run.id}>{title}</span>
        </span>
      </div>
      <Button type="button" variant="outline" size="sm" className="af-dashboard-open-run"
        aria-label={translate('dashboard.openNamedDetails', { p0: run.workflowId })} onClick={() => openRun(run)}>
        <span>{translate('dashboard.openDetails')}</span><ArrowUpRight size={15} aria-hidden />
      </Button>
    </header>

    <div className="af-dashboard-run-status">
      <span className="af-dashboard-status" data-status={run.status}>
        {run.status === 'running' ? <StateDot state="ongoing" /> : <Activity size={13} aria-hidden />}
        {translate(runLabels[run.status])}
      </span>
      {run.approvalState?.status === 'waiting_approval' &&
        <span className="af-dashboard-approval"><ShieldCheck size={14} aria-hidden />{translate('dashboard.approvalPrefix')} {run.approvalState.stateId}</span>}
      <span className="af-dashboard-state-current" title={translate('dashboard.currentStateTitle') + run.currentState}>{translate('dashboard.statePrefix')} {run.currentState}</span>
      <Progress agents={run.agents} />
      <time dateTime={run.updatedAt}>{relativeTime(run.updatedAt, now)}</time>
    </div>
    {run.lastTransition && <StateTransition run={run} pulse={transitionPulse} />}

    {showAgentStats && <div className="af-dashboard-agent-stats" aria-label={translate('dashboard.taskStatus')}>
      {running > 0 && <span data-status="running"><StateDot state="ongoing" />{translate('dashboard.runningCount', { count: running })}</span>}
      {pending > 0 && <span data-status="pending"><Clock3 size={13} aria-hidden />{translate('dashboard.waitingCount', { count: pending })}</span>}
      {succeeded > 0 && run.status === 'running' && <span data-status="succeeded"><Check size={13} aria-hidden />{translate('dashboard.finishedCount', { count: succeeded })}</span>}
      {failed > 0 && <span data-status="failed"><CircleAlert size={13} aria-hidden />{translate('dashboard.failedCount', { count: failed })}</span>}
      {interrupted > 0 && <span data-status="interrupted"><CircleAlert size={13} aria-hidden />{translate('dashboard.interruptedCount', { count: interrupted })}</span>}
      {run.agents.length === 0 && <span>{translate('dashboard.noTasks')}</span>}
    </div>}

    {focusedWave && <AgentLane live={live} run={run} wave={focusedWave} changedAgents={changedAgents} openAgent={openAgent} />}
  </article>;
}

function AgentLane({ live, run, wave, changedAgents, openAgent }: {
  live: WorkflowLiveStore;
  run: WorkflowRunSummary;
  wave: { key: string; stateId: string; wave: number; agents: WorkflowAgentSummary[] };
  changedAgents: Set<string>;
  openAgent(parentSessionId: string, childSessionId: string): void;
}) {
  const active = wave.agents.filter(agent => agent.status === 'running').length;
  const recent = run.status === 'succeeded' || run.status === 'cancelled';
  const heading = recent ? 'dashboard.recentWave' : 'dashboard.activeWave';
  return <section className="af-dashboard-agent-lane" aria-label={translate('dashboard.agentLane')}>
    <header className="af-dashboard-agent-lane-head">
      <strong>{translate(heading)}</strong>
      <span>{translate('dashboard.waveTasks', { p0: wave.stateId, p1: wave.wave })}</span>
      {active > 0 && <span className="af-dashboard-lane-live"><StateDot state="ongoing" />{translate('dashboard.runningCount', { count: active })}</span>}
    </header>
    <div className="af-dashboard-agent-track">
      {wave.agents.map((agent) => {
        const childId = agent.sessionId;
        const sessionHandle = childId ? childId.slice(0, 8) : undefined;
        const agentChanged = changedAgents.has(`${run.id}\0${agent.visitId}\0${agent.stepId}`);
        const card = <>
          <span className="af-dashboard-agent-topline">
            <span className="af-dashboard-agent-icon"><RoleAvatar id={agent.roleAvatar} /></span>
            <span className="af-dashboard-agent-copy">
              <strong title={agent.roleName}>{agent.roleName}</strong>
              <span title={`${agent.stateId} / ${agent.stepId}`}>{agent.stateId} / {agent.stepId}</span>
            </span>
            <AgentStatus agent={agent} sessionHandle={sessionHandle} changed={agentChanged} />
            {childId && <ArrowUpRight size={14} aria-hidden />}
          </span>
          <AgentChecklistProgress live={live} sessionId={agent.sessionId} status={agent.status}
            label={translate('dashboard.agentProgress', { p0: agent.roleName })} />
        </>;
        return childId
          ? <button type="button" className="af-dashboard-agent-card" key={`${agent.visitId}:${agent.stepId}`}
            data-status={agent.status} data-agent-changed={agentChanged || undefined}
            title={translate('dashboard.openAgent', { p0: agent.roleName })}
            onClick={() => openAgent(run.parentSessionId, childId)}>{card}</button>
          : <article className="af-dashboard-agent-card" key={`${agent.visitId}:${agent.stepId}`}
            data-status={agent.status} data-agent-changed={agentChanged || undefined}>{card}</article>;
      })}
    </div>
  </section>;
}

function AgentActivityFeed({ live, runs, activities, sessions, now, openAgent }: {
  live: WorkflowLiveStore;
  runs: WorkflowRunSummary[];
  activities: LiveAgentActivity[];
  sessions: SessionIndex;
  now: number;
  openAgent(parentSessionId: string, childSessionId: string): void;
}) {
  const entries = useMemo(() => {
    const latest = new Map(activities.map(({ sessionId, activity }) => [sessionId, activity]));
    return runs.flatMap(run => run.agents.flatMap(agent => {
      if (!agent.sessionId) return [];
      const activity = latest.get(agent.sessionId);
      if (!activity && !agent.output && agent.status !== 'running') return [];
      const eventTime = activity?.at ?? Date.parse(run.updatedAt);
      return [{ run, agent, activity, eventTime }];
    })).sort((a, b) => b.eventTime - a.eventTime).slice(0, 16);
  }, [runs, activities]);

  return <aside className="af-dashboard-activity-panel" aria-label={translate('dashboard.collaboration')}>
    <header className="af-dashboard-activity-head">
      <span className="af-dashboard-activity-icon"><Activity size={17} aria-hidden /></span>
      <span className="af-dashboard-activity-heading">
        <strong>{translate('dashboard.collaboration')}</strong>
        <small>{translate('dashboard.activityCount', { count: entries.length })}</small>
      </span>
      <span className="af-dashboard-activity-live"><span />{translate('dashboard.activityLive')}</span>
    </header>
    {entries.length ? <ol className="af-dashboard-feed">
      {entries.map(({ run, agent, activity, eventTime }) => {
        const label = activity?.kind === 'tool'
          ? translate(toolActivityLabels[activity.status])
          : activity || agent.output ? translate('activity.output') : translate('activity.waiting');
        const summary = activity?.kind === 'tool'
          ? activity.name
          : activity?.text ? activityExcerpt(activity.text) : (agent.output ? activityExcerpt(agent.output) : '');
        const at = Number.isFinite(eventTime) ? new Date(eventTime).toISOString() : run.updatedAt;
        const conversation = sessions.byId[run.parentSessionId];
        const conversationTitle = conversation?.displayTitle || conversation?.title || run.workflowId;
        return <li key={`${agent.sessionId}:${activity?.at ?? eventTime}`} data-status={agent.status}>
          <button type="button" className="af-dashboard-feed-entry" title={translate('dashboard.openAgent', { p0: agent.roleName })}
            onClick={() => openAgent(run.parentSessionId, agent.sessionId!)}>
            <span className="af-dashboard-feed-avatar"><RoleAvatar id={agent.roleAvatar} /></span>
            <span className="af-dashboard-feed-content">
              <span className="af-dashboard-feed-agent">
                <strong title={agent.roleName}>{agent.roleName}</strong>
                <AgentStatus agent={agent} changed={false} />
              </span>
              <span className="af-dashboard-feed-context" title={`${conversationTitle} · ${agent.stateId} / ${agent.stepId}`}>
                {conversationTitle}<i aria-hidden>·</i>{agent.stateId} / {agent.stepId}
              </span>
              <span className="af-dashboard-feed-output">
                <span>{label}</span>
                {summary && <strong title={summary}>{summary}</strong>}
              </span>
              <AgentChecklistProgress live={live} sessionId={agent.sessionId} status={agent.status}
                label={translate('dashboard.agentProgress', { p0: agent.roleName })} />
              <time dateTime={at}>{relativeTime(at, now)}</time>
            </span>
            <ArrowUpRight size={14} aria-hidden />
          </button>
        </li>;
      })}
    </ol> : <div className="af-dashboard-feed-empty">
      <span><MessageSquareText size={18} aria-hidden /></span>
      <strong>{translate('dashboard.activityEmpty')}</strong>
    </div>}
  </aside>;
}

function StateTransition({ run, pulse }: { run: WorkflowRunSummary; pulse: boolean }) {
  const transition = run.lastTransition;
  const edge = transition && run.graph.transitions.find(({ from, to }) => from === transition.from && to === transition.to);
  if (!transition || !edge) return null;
  const source = run.graph.states.find(({ id }) => id === transition.from);
  const destination = run.graph.states.find(({ id }) => id === transition.to);
  return <div className="af-dashboard-transition" data-pulse={pulse || undefined} key={transition.sequence}
    aria-label={translate('dashboard.transition', { from: transition.from, to: transition.to })}>
    <span className="af-dashboard-state-node" data-kind={source?.kind}><small>{translate('dashboard.from')}</small>{transition.from}</span>
    <span className="af-dashboard-state-edge" aria-hidden><small>{edge.event}</small><i /></span>
    <span className="af-dashboard-state-node af-dashboard-state-node-current" data-kind={destination?.kind}>
      <small>{translate('dashboard.target')}</small>{transition.to}
    </span>
  </div>;
}

function AgentStatus({ agent, sessionHandle, changed }: {
  agent: WorkflowAgentSummary; sessionHandle?: string; changed: boolean;
}) {
  return <span className="af-dashboard-agent-trailing">
    <span key={`${agent.status}:${changed}`} className="af-dashboard-agent-status" data-status={agent.status}
      data-status-changed={changed || undefined}>
      {agent.status === 'running' ? <StateDot state="ongoing" /> : null}
      {translate(agentLabels[agent.status])}
      {agent.attempt > 1 && <small>{translate('common.attempt', { p0: agent.attempt })}</small>}
    </span>
    {sessionHandle && <code title={translate('dashboard.dshSession', { p0: agent.sessionId })}>{sessionHandle}</code>}
  </span>;
}

export function registerWorkflowDashboard(ctx: DashboardContext, live: WorkflowLiveStore, actions: DashboardActions) {
  ctx.effect(() => {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
    return () => style.remove();
  });
  function Dashboard() {
    const { runs, errorKey } = useSyncExternalStore(live.subscribe, live.snapshot);
    const boards = useSyncExternalStore(live.subscribe, live.opcBoards);
    const activities = useSyncExternalStore(live.subscribeActivity, live.agentActivities);
    const [filter, setFilter] = useState<'all' | 'opc' | 'workflow'>('all');
    const error = errorKey ? translate(errorKey) : '';
    const [now, setNow] = useState(Date.now());
    const [changedRunSet, setChangedRunSet] = useState<Set<string>>(new Set());
    const [changedAgentSet, setChangedAgentSet] = useState<Set<string>>(new Set());
    const [transitionRunSet, setTransitionRunSet] = useState<Set<string>>(new Set());
    const runPulseTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
    const agentPulseTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
    const transitionPulseTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
    const runsRef = useRef<WorkflowRunSummary[]>([]);
    const sessionsSubscribe = (listener: () => void) => ctx.sessions.list.subscribe(listener);
    const sessionsSnapshot = () => ctx.sessions.list.getSnapshot();
    const sessions = useSyncExternalStore(sessionsSubscribe, sessionsSnapshot);

    useEffect(() => {
      const previous = runsRef.current;
      runsRef.current = runs;
      holdPulse(changedRunIds(previous, runs), 700, runPulseTimers.current, setChangedRunSet);
      holdPulse(changedAgentIds(previous, runs), 460, agentPulseTimers.current, setChangedAgentSet);
      holdPulse(changedTransitionIds(previous, runs), 760, transitionPulseTimers.current, setTransitionRunSet);
      setNow(Date.now());
    }, [runs]);
    useEffect(() => {
      const groups = [runPulseTimers.current, agentPulseTimers.current, transitionPulseTimers.current];
      return () => {
        for (const timers of groups) {
          for (const timer of timers.values()) clearTimeout(timer);
          timers.clear();
        }
      };
    }, []);

    const opcTasks = boards.flatMap(board => board.tasks);
    const runningAgents = runs.reduce((sum, run) => sum + run.agents.filter(({ status }) => status === 'running').length,
      opcTasks.filter(({ status }) => status === 'running').length);
    const approvals = runs.filter((run) => run.status === 'waiting_approval').length;
    const attention = runs.filter((run) => run.status === 'interrupted').length
      + opcTasks.filter(({ status }) => status === 'interrupted' || status === 'failed').length;
    const activeRuns = runs.filter(run => ['running', 'waiting_approval', 'cancelling'].includes(run.status)).length;
    const shownRuns = filter === 'opc' ? [] : runs;
    const shownBoards = filter === 'workflow' ? [] : boards;

    return <section className="af-dashboard-page" aria-label={translate('dashboard.workbench')}>
      <header className="af-dashboard-hero" data-live={!error && runningAgents > 0}>
        <WorkbenchMotion running={error ? 0 : runningAgents} />
        <div className="af-dashboard-hero-content">
          {!error && <div className="af-dashboard-eyebrow"><span /><span>{translate('dashboard.live')}</span></div>}
          <div className="af-dashboard-title-row">
            <span className="af-dashboard-title-icon"><LayoutDashboard size={22} aria-hidden /></span>
            <h1>{translate('dashboard.workbench')}</h1>
          </div>
          <div className="af-dashboard-metrics">
            <Metric label={translate('dashboard.active')} value={activeRuns} icon={<GitBranch size={15} />} />
            <Metric label={translate('dashboard.activeAgents')} value={runningAgents} icon={<Users size={15} />} />
            <Metric label={translate('status.waitingApproval')} value={approvals} icon={<ShieldCheck size={15} />} />
            <Metric label={translate('dashboard.needsAttention')} value={attention} icon={<CircleAlert size={15} />} />
          </div>
        </div>
      </header>

      <div className="af-dashboard-section-head">
        <div className="af-dashboard-filters" role="group" aria-label={translate('dashboard.recentRuns')}>
          {(['all', 'workflow', 'opc'] as const).map(id => <button type="button" key={id} aria-pressed={id === filter} onClick={() => setFilter(id)}>
            {translate(id === 'workflow' ? 'dashboard.runs' : id === 'opc' ? 'tasks.title' : 'dashboard.allRuns')}
          </button>)}
        </div>
        <Button type="button" variant="toolbar" size="sm" icon={<RefreshCw size={14} />}
          aria-label={translate('dashboard.reconnectLabel')} title={translate('dashboard.reconnect')} onClick={live.reconnect} />
      </div>

      {error && <div className="af-dashboard-error" role="alert">
        <CircleAlert size={17} aria-hidden /><span>{error}</span>
        <Button type="button" variant="outline" size="sm" onClick={live.reconnect}>{translate('dashboard.reconnect')}</Button>
      </div>}

      {shownRuns.length || shownBoards.length ? <div className="af-dashboard-overview">
        <div className="af-dashboard-runs">
          {shownRuns.map((run) => {
            const row = sessions.byId[run.parentSessionId];
            const title = row?.title?.trim() || translate('dashboard.session', { p0: run.parentSessionId.slice(0, 8) });
            return <RunCard key={run.id} run={run} live={live} title={title} now={now}
              updateSequence={changedRunSet.has(run.id) ? run.revision : undefined}
              transitionPulse={transitionRunSet.has(run.id)} changedAgents={changedAgentSet}
              openRun={actions.openRun} openAgent={actions.openAgent} />;
          })}
          {shownBoards.map(({ sessionId, tasks }) => {
            const title = sessions.byId[sessionId]?.displayTitle || sessions.byId[sessionId]?.title || translate('common.session');
            const status = tasks.every(task => task.status === 'succeeded') ? 'succeeded'
              : tasks.some(task => task.status === 'running') ? 'running'
                : tasks.some(task => task.status === 'failed' || task.status === 'interrupted') ? 'interrupted' : 'pending';
            return <article key={sessionId} className="af-dashboard-run af-dashboard-opc" data-status={status}>
              <header className="af-dashboard-run-head">
                <div className="af-dashboard-run-title">
                  <span className="af-dashboard-run-icon"><Users size={18} aria-hidden /></span>
                  <span className="af-dashboard-run-copy">
                    <strong className="af-dashboard-workflow-name" title={title}>{title}</strong>
                    <span className="af-dashboard-run-meta">{translate('tasks.title')}</span>
                  </span>
                </div>
                <Button type="button" variant="outline" size="sm" className="af-dashboard-open-run"
                  aria-label={translate('tasks.openBoard')} onClick={() => actions.openOpc(sessionId)}>
                  <span>{translate('tasks.openBoard')}</span><ArrowUpRight size={15} aria-hidden />
                </Button>
              </header>
              <OpcProgress tasks={tasks} />
              <OpcTaskRows tasks={tasks} open={id => actions.openAgent(sessionId, id)} />
            </article>;
          })}
        </div>
        <AgentActivityFeed live={live} runs={runs} activities={activities} sessions={sessions} now={now} openAgent={actions.openAgent} />
      </div> : !error ? <div className="af-dashboard-empty">
        <span><GitBranch size={22} aria-hidden /></span>
        <strong>{translate('dashboard.emptyActivity')}</strong>
      </div> : null}
    </section>;
  }

  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: dashboardPanelId }, localized(Dashboard)));
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: dashboardPanelId, order: 10, label: () => translate('sidebar.dashboard'),
  }, () => <LayoutDashboard size={17} />));
}

function Metric({ label, value, icon }: { label: string; value: number; icon: ReactNode }) {
  return <div className="af-dashboard-metric"><span>{icon}</span><strong key={value} data-count={value}>{value}</strong><small>{label}</small></div>;
}
