import { localized, translate } from '../locale.js';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ComponentType, ReactNode } from 'react';
import { Button, StateDot } from '@deepseek-ai/dsh-client-ui-primitives';
import {
  Activity, ArrowLeft, ArrowUpRight, CircleAlert, GitBranch, LayoutDashboard,
  MessageSquareText, Search, Users, Workflow, Wrench,
} from 'lucide-react';
import { activityExcerpt, type AgentActivity, type AgentTimelineEvent } from '../../shared/agent-activity.js';
import type { OpcTask, OpcTaskStatus } from '../../shared/opc-types.js';
import type { WorkflowRunSummary } from '../../shared/workflow-types.js';
import type { RoleAvatarId } from '../../shared/types.js';
import css from './workflow-dashboard.css';
import type { WorkflowLiveStore } from './workflow-live.js';
import { OpcProgress } from '../opc/opc-board.js';
import { AgentChecklistProgress, TaskSignal } from './agent-progress.js';
import { WorkbenchMotion } from './workbench-motion.js';
import { RoleAvatar } from '../roles/role-avatar.js';

export const dashboardPanelId = 'aceflow-workflow-dashboard';

interface SessionProjection {
  tokenUsage?: { uncachedInputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number };
  subagentTiming?: { settledMs: number; active?: { since: number; through: number }; lastTurnCompleted?: boolean };
  subagentCatalog?: readonly { id: string; createdAt: number; mode: 'one-shot' | 'continuable' | 'external' | 'unknown'; label?: string; name?: string }[];
}

interface SessionSummary {
  id: string;
  title?: string;
  displayTitle?: string;
  parentId?: string;
  origin?: 'subagent';
  running?: boolean;
  updatedAt?: number;
  projectionValues?: SessionProjection;
}

interface SessionIndex {
  byId: Record<string, SessionSummary>;
  projectionsBySession?: Record<string, { values: { subagentCatalog?: SessionProjection['subagentCatalog'] } }>;
}

interface DashboardContext {
  effect(setup: () => () => void): unknown;
  sessions: {
    list: { getSnapshot(): SessionIndex; subscribe(listener: () => void): () => void };
    refreshProjections(id: string): Promise<void>;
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

type NodeStatus = OpcTaskStatus | 'idle' | 'cancelling' | 'waiting_approval';
type NodeMode = 'workflow' | 'opc' | 'native';

interface AgentNode {
  key: string;
  parentSessionId: string;
  relationParentId?: string;
  sessionId?: string;
  name: string;
  title: string;
  task?: string;
  scope?: string;
  deliverable?: string;
  acceptance?: string;
  dependsOn: string[];
  status: NodeStatus;
  mode: NodeMode;
  avatar?: RoleAvatarId;
  provider?: string;
  output?: string;
  run?: WorkflowRunSummary;
  opcSessionId?: string;
  tokens?: number;
  elapsedMs?: number;
  toolCalls: number;
  updatedAt?: number;
  progress?: { value: number; completed: number; total: number };
}

interface AgentTeam {
  parentSessionId: string;
  title: string;
  running: boolean;
  nodes: AgentNode[];
  runs: WorkflowRunSummary[];
  boardSessionIds: string[];
  tokens?: number;
  elapsedMs?: number;
  updatedAt?: number;
}

interface WorkItem {
  key: string;
  nodeKey: string;
  team: AgentTeam;
  node: AgentNode;
}

interface TimelineRecord {
  id: string;
  nodeKey: string;
  sessionId?: string;
  at: number;
  kind: AgentTimelineEvent['kind'] | 'task-state';
  label: string;
  text?: string;
  status?: AgentTimelineEvent['status'];
  source: 'captured' | 'snapshot';
}

const nodeLabels: Record<NodeStatus, CopyKey> = {
  pending: 'status.queued', running: 'status.running', review: 'tasks.review', succeeded: 'status.succeeded',
  failed: 'status.failed', interrupted: 'status.interrupted', cancelled: 'status.cancelled', idle: 'dashboard.agentInactive',
  cancelling: 'status.cancelling', waiting_approval: 'status.waitingApproval',
};

function timeLabel(value: number) {
  return new Date(value).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function latestTimestamp(...values: Array<number | string | undefined>) {
  const timestamps = values.map(value => typeof value === 'number' ? value : value ? Date.parse(value) : NaN)
    .filter(Number.isFinite);
  return timestamps.length ? Math.max(...timestamps) : undefined;
}

function relativeTime(value: number | string | undefined) {
  if (value === undefined) return translate('dashboard.updateUnknown');
  const timestamp = typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(timestamp)) return translate('dashboard.updateUnknown');
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (seconds < 5) return translate('dashboard.updatedNow');
  if (seconds < 60) return translate('dashboard.updatedSeconds', { p0: seconds });
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? translate('dashboard.updatedMinutes', { p0: minutes }) : translate('dashboard.updatedHours', { p0: Math.floor(minutes / 60) });
}

function tokenTotal(session?: SessionSummary) {
  const usage = session?.projectionValues?.tokenUsage;
  return usage ? usage.uncachedInputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens : undefined;
}

function formatTokens(value: number) {
  if (value >= 1_000_000) return translate('dashboard.tokensMillions', { p0: (value / 1_000_000).toFixed(1) });
  if (value >= 1_000) return translate('dashboard.tokensThousands', { p0: (value / 1_000).toFixed(1) });
  return translate('dashboard.tokens', { p0: value });
}

function elapsedTime(session?: SessionSummary, now = Date.now()) {
  const timing = session?.projectionValues?.subagentTiming;
  if (!timing) return undefined;
  return timing.settledMs + (timing.active ? Math.max(0, now - timing.active.since) : 0);
}

function formatDuration(ms: number) {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return translate('dashboard.durationSeconds', { p0: seconds });
  const minutes = Math.floor(seconds / 60);
  return minutes < 60
    ? translate('dashboard.durationMinutes', { p0: minutes, p1: String(seconds % 60).padStart(2, '0') })
    : translate('dashboard.durationHours', { p0: Math.floor(minutes / 60), p1: String(minutes % 60).padStart(2, '0') });
}

function progressFor(status: NodeStatus, live: AgentActivity | undefined): AgentNode['progress'] {
  if (live?.checklist?.total) return { value: live.checklist.completed / live.checklist.total, completed: live.checklist.completed, total: live.checklist.total };
  if (status === 'succeeded') return { value: 1, completed: 1, total: 1 };
  if (status === 'pending') return { value: 0, completed: 0, total: 1 };
  return undefined;
}

function buildAgentTeams(
  runs: WorkflowRunSummary[], boards: Array<{ sessionId: string; tasks: OpcTask[] }>,
  sessions: SessionIndex, timeline: AgentTimelineEvent[], activities: { sessionId: string; activity: AgentActivity }[],
  now = Date.now(),
): AgentTeam[] {
  const teams = new Map<string, AgentTeam>();
  const getTeam = (parentSessionId: string) => {
    let team = teams.get(parentSessionId);
    if (!team) {
      const parent = sessions.byId[parentSessionId];
      team = {
        parentSessionId,
        title: parent?.displayTitle || parent?.title || translate('dashboard.session', { p0: parentSessionId.slice(0, 8) }),
        running: false, nodes: [], runs: [], boardSessionIds: [], tokens: tokenTotal(parent),
        elapsedMs: elapsedTime(parent, now),
      };
      teams.set(parentSessionId, team);
    }
    return team;
  };
  const latestActivity = new Map(activities.map(entry => [entry.sessionId, entry.activity]));
  const addNode = (team: AgentTeam, node: AgentNode) => {
    const existing = node.mode === 'native' && node.sessionId && team.nodes.find(entry => entry.sessionId === node.sessionId);
    if (existing) {
      if (node.task) Object.assign(existing, node);
      return existing;
    }
    team.nodes.push(node);
    return node;
  };

  for (const run of runs) {
    const team = getTeam(run.parentSessionId);
    team.runs.push(run);
    team.updatedAt = Math.max(team.updatedAt ?? 0, Date.parse(run.updatedAt));
    team.running ||= ['running', 'waiting_approval', 'cancelling'].includes(run.status);
    for (const agent of run.agents) {
      team.running ||= ['running', 'waiting_approval', 'cancelling'].includes(agent.status);
      const session = agent.sessionId ? sessions.byId[agent.sessionId] : undefined;
      const activity = agent.sessionId ? latestActivity.get(agent.sessionId) : undefined;
      addNode(team, {
        key: `workflow:${run.id}:${agent.visitId}:${agent.stepId}`,
        parentSessionId: run.parentSessionId, relationParentId: session?.parentId ?? run.parentSessionId, sessionId: agent.sessionId,
        name: agent.roleName, title: agent.task || agent.stepId, task: agent.task,
        deliverable: agent.deliverable, dependsOn: agent.dependsOn ?? [], status: agent.status,
        mode: 'workflow', avatar: agent.roleAvatar as RoleAvatarId | undefined,
        provider: agent.provider, output: agent.output, run,
        tokens: tokenTotal(session), elapsedMs: elapsedTime(session, now),
        updatedAt: session?.updatedAt,
        toolCalls: agent.sessionId ? timeline.filter(event => event.sessionId === agent.sessionId && event.kind === 'tool-call').length : 0,
        progress: progressFor(agent.status, activity),
      });
    }
  }

  const workSessionIds = new Set<string>();
  for (const team of teams.values()) for (const node of team.nodes) if (node.sessionId) workSessionIds.add(node.sessionId);

  for (const board of boards) {
    const team = getTeam(board.sessionId);
    team.boardSessionIds.push(board.sessionId);
    team.updatedAt = Math.max(team.updatedAt ?? 0, ...board.tasks.map(task => task.sessionId ? sessions.byId[task.sessionId]?.updatedAt ?? 0 : 0));
    team.running ||= board.tasks.some(task => task.status === 'running');
    for (const task of board.tasks) {
      const session = task.sessionId ? sessions.byId[task.sessionId] : undefined;
      const activity = task.sessionId ? latestActivity.get(task.sessionId) : undefined;
      addNode(team, {
        key: `opc:${board.sessionId}:${task.id}`,
        parentSessionId: board.sessionId, relationParentId: session?.parentId ?? board.sessionId, sessionId: task.sessionId,
        name: task.roleName, title: task.title, task: task.scope || task.title, scope: task.scope,
        deliverable: task.deliverable, acceptance: task.acceptance, dependsOn: task.dependsOn,
        status: task.status, mode: 'opc', avatar: task.roleAvatar, provider: task.route?.provider,
        output: task.output || task.resultPreview || task.evidence, opcSessionId: board.sessionId,
        tokens: tokenTotal(session), elapsedMs: elapsedTime(session, now),
        updatedAt: latestTimestamp(session?.updatedAt, task.reviewedAt, task.finishedAt, task.startedAt),
        toolCalls: task.sessionId ? timeline.filter(event => event.sessionId === task.sessionId && event.kind === 'tool-call').length : 0,
        progress: progressFor(task.status, activity),
      });
      if (task.sessionId) workSessionIds.add(task.sessionId);
      for (const attempt of task.previousAttempts ?? []) {
        if (workSessionIds.has(attempt.sessionId)) continue;
        const previousSession = sessions.byId[attempt.sessionId];
        const previousStatus: NodeStatus = previousSession?.running ? 'running' : attempt.status;
        addNode(team, {
          key: `opc-attempt:${board.sessionId}:${task.id}:${attempt.sessionId}`,
          parentSessionId: board.sessionId, relationParentId: previousSession?.parentId ?? board.sessionId,
          sessionId: attempt.sessionId, name: attempt.roleName || task.roleName,
          title: task.title, task: task.title, dependsOn: [], status: previousStatus, mode: 'native',
          avatar: attempt.roleAvatar ?? task.roleAvatar, output: attempt.evidence || attempt.error,
          tokens: tokenTotal(previousSession), elapsedMs: elapsedTime(previousSession, now),
          updatedAt: latestTimestamp(previousSession?.updatedAt, attempt.finishedAt),
          toolCalls: timeline.filter(event => event.sessionId === attempt.sessionId && event.kind === 'tool-call').length,
          progress: progressFor(previousStatus, latestActivity.get(attempt.sessionId)),
        });
      }
    }
  }

  const nativeSeen = new Set<string>();
  for (const session of Object.values(sessions.byId)) {
    if (session.origin !== 'subagent' || !session.parentId) continue;
    let root: SessionSummary | undefined = session;
    const visited = new Set<string>();
    while (root?.origin === 'subagent' && root.parentId && sessions.byId[root.parentId] && !visited.has(root.id)) {
      visited.add(root.id);
      root = sessions.byId[root.parentId];
    }
    if (!root) continue;
    const rootId = root.id;
    const team = getTeam(rootId);
    team.running ||= Boolean(session.running);
    if (workSessionIds.has(session.id) || nativeSeen.has(session.id)) continue;
    nativeSeen.add(session.id);
    const timing = session.projectionValues?.subagentTiming;
    const status: NodeStatus = session.running ? 'running' : timing?.lastTurnCompleted ? 'succeeded' : 'idle';
    const activity = latestActivity.get(session.id);
    addNode(team, {
      key: session.id, parentSessionId: rootId, relationParentId: session.parentId, sessionId: session.id,
      name: session.displayTitle || session.title || session.id.slice(0, 8), title: session.displayTitle || session.title || session.id,
      dependsOn: [], status, mode: 'native', output: activity?.kind === 'output' ? activity.text : undefined,
      tokens: tokenTotal(session), elapsedMs: elapsedTime(session, now),
      updatedAt: session.updatedAt,
      toolCalls: timeline.filter(event => event.sessionId === session.id && event.kind === 'tool-call').length,
      progress: progressFor(status, activity),
    });
  }

  for (const [parentSessionId, snapshot] of Object.entries(sessions.projectionsBySession ?? {})) {
    const entries = snapshot.values.subagentCatalog ?? [];
    for (const entry of entries) {
      if (entry.mode === 'external' || workSessionIds.has(entry.id) || nativeSeen.has(entry.id)) continue;
      const session = sessions.byId[entry.id];
      let rootId = parentSessionId;
      let root = sessions.byId[parentSessionId];
      const visited = new Set<string>();
      while (root?.origin === 'subagent' && root.parentId && sessions.byId[root.parentId] && !visited.has(root.id)) {
        visited.add(root.id);
        root = sessions.byId[root.parentId];
        rootId = root.id;
      }
      const rootTeam = getTeam(rootId);
      nativeSeen.add(entry.id);
      const status: NodeStatus = session?.running ? 'running'
        : session?.projectionValues?.subagentTiming?.lastTurnCompleted ? 'succeeded' : 'idle';
      rootTeam.running ||= Boolean(session?.running);
      const activity = latestActivity.get(entry.id);
      addNode(rootTeam, {
        key: entry.id, parentSessionId: rootTeam.parentSessionId, relationParentId: session?.parentId ?? parentSessionId,
        sessionId: entry.id, name: entry.name || entry.label || session?.displayTitle || session?.title || entry.id.slice(0, 8),
        title: entry.label || session?.displayTitle || session?.title || entry.id,
        dependsOn: [], status, mode: 'native', avatar: undefined,
        output: activity?.kind === 'output' ? activity.text : undefined,
        tokens: tokenTotal(session), elapsedMs: elapsedTime(session, now), updatedAt: session?.updatedAt ?? entry.createdAt,
        toolCalls: timeline.filter(event => event.sessionId === entry.id && event.kind === 'tool-call').length,
        progress: progressFor(status, activity),
      });
    }
  }

  return [...teams.values()].filter(team => team.nodes.length).sort((a, b) => {
    const aUpdated = Math.max(a.updatedAt ?? 0, ...a.runs.map(run => Date.parse(run.updatedAt)), ...a.nodes.map(node => node.updatedAt ?? 0));
    const bUpdated = Math.max(b.updatedAt ?? 0, ...b.runs.map(run => Date.parse(run.updatedAt)), ...b.nodes.map(node => node.updatedAt ?? 0));
    return bUpdated - aUpdated;
  });
}

function nodeStatusLabel(status: NodeStatus) { return translate(nodeLabels[status]); }

function Metric({ label, value, icon, tone }: { label: string; value: number; icon: ReactNode; tone: string }) {
  return <div className="af-dashboard-metric" data-tone={tone}>
    <span>{icon}</span><strong key={value} data-count={value}>{value}</strong><small>{label}</small>
  </div>;
}

function AgentTeamCard({ team, timeline, onOpen, styleIndex }: {
  team: AgentTeam; timeline: AgentTimelineEvent[]; onOpen(): void; styleIndex: number;
}) {
  const workNodes = team.nodes.filter(node => node.mode !== 'native');
  const completed = workNodes.filter(node => node.status === 'succeeded').length;
  const progress = workNodes.length
    ? Math.round(workNodes.reduce((sum, node) => sum + (node.status === 'succeeded' ? 1 : node.progress?.value ?? 0), 0) / workNodes.length * 100)
    : undefined;
  const inactiveState = (['failed', 'interrupted', 'cancelled', 'review', 'pending', 'idle'] as const)
    .find(status => workNodes.some(node => node.status === status));
  const allComplete = workNodes.length > 0
    ? completed === workNodes.length
    : team.nodes.length > 0 && team.nodes.every(node => node.status === 'succeeded');
  const state: NodeStatus | 'completed' | 'stopped' = allComplete ? 'completed'
    : team.runs.some(run => run.status === 'waiting_approval') ? 'waiting_approval'
    : team.runs.some(run => run.status === 'cancelling') ? 'cancelling'
      : team.running ? 'running' : inactiveState ?? 'stopped';
  const running = team.nodes.filter(node => node.status === 'running').length;
  const ids = new Set(team.nodes.map(node => node.sessionId).filter((id): id is string => Boolean(id)));
  const latest = timeline.filter(event => ids.has(event.sessionId)).sort((a, b) => b.at - a.at)[0];
  const latestNode = latest ? team.nodes.find(node => node.sessionId === latest.sessionId) : undefined;
  const fallback = team.nodes.find(node => node.output)?.output;
  const summary = latest?.kind === 'message' ? activityExcerpt(latest.text ?? '')
    : latest ? `${eventLabel(latest)} · ${latest.label}` : fallback ? activityExcerpt(fallback) : translate('dashboard.noCapturedActivity');
  const updatedAt = Math.max(latest?.at ?? 0, team.updatedAt ?? 0, ...team.nodes.map(node => node.updatedAt ?? 0));
  const modes = (['workflow', 'opc', 'native'] as const).filter(mode => team.nodes.some(node => node.mode === mode));
  const stateLabel = state === 'completed' ? translate('dashboard.teamCompleted')
    : state === 'stopped' ? translate('dashboard.teamStopped') : nodeStatusLabel(state);
  const isActive = state === 'running' || state === 'waiting_approval' || state === 'cancelling';
  return <button type="button" className="af-team-overview-card" data-active={isActive} data-state={state} data-index={styleIndex % 5} onClick={onOpen}>
    <span className="af-team-card-topline"><span key={state} className="af-team-card-live" data-live={isActive} data-state={state}><i />{stateLabel}</span>
      <span className="af-team-card-time">{updatedAt ? relativeTime(updatedAt) : translate('dashboard.updateUnknown')}</span></span>
    <span className="af-team-card-titleline"><strong title={team.title}>{team.title}</strong><ArrowUpRight size={16} aria-hidden /></span>
    <span className="af-team-card-modes">{modes.map(mode => <span key={mode} data-mode={mode}>{translate(mode === 'workflow' ? 'dashboard.modeWorkflow' : mode === 'opc' ? 'dashboard.modeOpc' : 'dashboard.nativeAgent')}</span>)}</span>
    <span className="af-team-card-progress">{progress !== undefined ? <><i><b style={{ width: `${progress}%` }} /></i><strong key={progress} data-count={progress}>{progress}%</strong><small>{translate('dashboard.completedTasks', { p0: completed, p1: workNodes.length })}</small></> : <small>{translate('dashboard.agentCount', { count: team.nodes.length })}</small>}</span>
    <span className="af-team-card-bottom"><span className="af-team-card-avatars">{team.nodes.slice(0, 5).map(node => <span key={`${node.key}:${node.status}`} data-status={node.status} title={`${node.name} · ${nodeStatusLabel(node.status)}`}><RoleAvatar id={node.avatar ?? 'group1'} /></span>)}{team.nodes.length > 5 && <i>+{team.nodes.length - 5}</i>}</span>
      <span className="af-team-card-agent-count">{translate('dashboard.runningOfAgents', { p0: running, p1: team.nodes.length })}</span>
      {team.tokens !== undefined && <span className="af-team-card-token">{formatTokens(team.tokens)}</span>}
    </span>
    <span className="af-team-card-activity" key={latest?.id ?? `${team.parentSessionId}:summary`} data-event={latest?.id}>
      <span className="af-team-card-activity-icon" data-kind={latest?.kind ?? 'message'}>{latest?.kind === 'tool-call' || latest?.kind === 'tool-result' ? <Wrench size={12} aria-hidden /> : <MessageSquareText size={12} aria-hidden />}</span>
      <span><small>{latestNode?.name || translate('dashboard.latestActivity')}</small><strong>{summary}</strong></span>
      <em>{latest ? relativeTime(latest.at) : translate('dashboard.noCapturedActivity')}</em>
    </span>
  </button>;
}

function AgentNetworkTeam({ team, selectedKey, onSelect }: {
  team: AgentTeam; selectedKey?: string; onSelect(node: AgentNode): void;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const cards = useRef(new Map<string, HTMLButtonElement>());
  const [geometry, setGeometry] = useState({ width: 0, height: 0, paths: [] as { key: string; d: string; active: boolean }[] });
  const activeTasks = team.nodes.filter(node => node.status === 'running').length;
  const measurableTasks = team.nodes.filter(node => node.mode !== 'native');
  const completedTasks = measurableTasks.filter(node => node.status === 'succeeded').length;
  const percent = measurableTasks.length ? Math.round(completedTasks / measurableTasks.length * 100) : undefined;

  useLayoutEffect(() => {
    const update = () => {
      const parent = surface.current;
      const rootElement = root.current;
      if (!parent || !rootElement) return;
      const bounds = parent.getBoundingClientRect();
      const rootBounds = rootElement.getBoundingClientRect();
      const paths = team.nodes.flatMap(node => {
        const card = cards.current.get(node.key);
        if (!card) return [];
        const parentNode = team.nodes.find(item => item.sessionId === node.relationParentId);
        const parentElement = parentNode ? cards.current.get(parentNode.key) : rootElement;
        const parentBounds = parentElement?.getBoundingClientRect() ?? rootBounds;
        const sx = parentBounds.left - bounds.left + parentBounds.width / 2;
        const sy = parentBounds.bottom - bounds.top;
        const rect = card.getBoundingClientRect();
        const tx = rect.left - bounds.left + rect.width / 2;
        const ty = rect.top - bounds.top;
        const dy = Math.max(28, (ty - sy) * .46);
        return [{ key: node.key, d: `M ${sx} ${sy} C ${sx} ${sy + dy}, ${tx} ${ty - dy}, ${tx} ${ty}`, active: node.status === 'running' }];
      });
      setGeometry({ width: bounds.width, height: bounds.height, paths });
    };
    update();
    const observer = new ResizeObserver(update);
    if (surface.current) observer.observe(surface.current);
    if (root.current) observer.observe(root.current);
    for (const card of cards.current.values()) observer.observe(card);
    return () => observer.disconnect();
  }, [team.nodes]);

  return <section className="af-network-team">
    <div className="af-network-canvas" ref={surface}>
      <svg className="af-network-links" width={geometry.width} height={geometry.height} viewBox={`0 0 ${geometry.width} ${geometry.height}`} aria-hidden="true">
        <defs>
          {geometry.paths.map(path => <linearGradient id={`af-link-${team.parentSessionId}-${path.key}`} key={path.key} x1="0" x2="1">
            <stop offset="0%" stopColor="var(--afd-accent)" stopOpacity=".28" /><stop offset="100%" stopColor={path.active ? 'var(--afd-success)' : 'var(--afd-accent)'} stopOpacity={path.active ? '.95' : '.5'} />
          </linearGradient>)}
        </defs>
        {geometry.paths.map(path => <path key={path.key} d={path.d} className={path.active ? 'af-network-edge is-active' : 'af-network-edge'} stroke={`url(#af-link-${team.parentSessionId}-${path.key})`} />)}
      </svg>
      <article className="af-network-root" ref={root} data-live={team.running}>
        <span className="af-network-root-orbit"><span /></span>
        <span className="af-network-root-copy"><small>{translate('dashboard.coordinator')}</small><strong>{team.title}</strong>
          <span>{translate('dashboard.agentCount', { count: team.nodes.length })} · {translate('dashboard.runningCount', { count: activeTasks })}</span></span>
        {percent !== undefined && <span className="af-network-root-progress"><strong>{percent}%</strong><i><b style={{ width: `${percent}%` }} /></i></span>}
        <span className="af-network-root-meta">{team.tokens !== undefined && <span>{formatTokens(team.tokens)}</span>}{team.elapsedMs !== undefined && <span>{formatDuration(team.elapsedMs)}</span>}</span>
      </article>
      <div className="af-network-nodes">
        {team.nodes.map(node => <button type="button" key={node.key} className="af-network-node" ref={element => {
          if (element) cards.current.set(node.key, element);
          else cards.current.delete(node.key);
        }} data-status={node.status} data-selected={selectedKey === node.key} data-mode={node.mode} onClick={() => onSelect(node)}>
          <span className="af-network-node-head"><span className="af-network-avatar"><RoleAvatar id={node.avatar ?? 'group1'} /></span>
            <span className="af-network-node-copy"><strong title={node.name}>{node.name}</strong><small title={node.title}>{node.title}</small></span>
            <span className="af-network-node-status"><TaskSignal status={node.status === 'idle' ? 'pending' : node.status} label={false} /></span>
          </span>
          {node.progress && <span className="af-network-node-progress"><i><b style={{ width: `${Math.round(node.progress.value * 100)}%` }} /></i><strong>{Math.round(node.progress.value * 100)}%</strong></span>}
          <span className="af-network-node-meta">
            {node.tokens !== undefined && <span>{formatTokens(node.tokens)}</span>}
            {node.elapsedMs !== undefined && <span>{formatDuration(node.elapsedMs)}</span>}
            {node.toolCalls > 0 && <span><Wrench size={10} aria-hidden />{translate('dashboard.toolCallCount', { count: node.toolCalls })}</span>}
          </span>
        </button>)}
      </div>
    </div>
  </section>;
}

function AgentNetwork({ teams, selectedKey, onSelect, filter, setFilter, query, setQuery }: {
  teams: AgentTeam[]; selectedKey?: string; onSelect(node: AgentNode): void;
  filter: 'all' | 'running'; setFilter(value: 'all' | 'running'): void;
  query: string; setQuery(value: string): void;
}) {
  const visible = teams.map(team => ({ ...team, nodes: team.nodes.filter(node => (filter === 'all' || node.status === 'running')
    && (!query || `${node.name} ${node.title} ${node.task ?? ''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()))) }))
    .filter(team => team.nodes.length);
  const count = visible.reduce((sum, team) => sum + team.nodes.length, 0);
  return <section className="af-dashboard-panel af-network-panel" aria-label={translate('dashboard.network')}>
    <header className="af-dashboard-panel-head">
      <span className="af-dashboard-panel-icon"><Users size={17} aria-hidden /></span>
      <span><strong>{translate('dashboard.network')}</strong><small>{translate('dashboard.networkHint')}</small></span>
      <div className="af-dashboard-filter-pills">
        {(['all', 'running'] as const).map(value => <button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{translate(value === 'all' ? 'dashboard.allAgents' : 'dashboard.runningAgents')}</button>)}
      </div>
      <label className="af-dashboard-search"><Search size={14} aria-hidden /><input value={query} onChange={event => setQuery(event.target.value)} placeholder={translate('dashboard.searchAgents')} /></label>
    </header>
    <div className="af-network-list">
      {visible.length ? visible.map(team => <AgentNetworkTeam key={team.parentSessionId} team={team} selectedKey={selectedKey} onSelect={onSelect} />)
        : <div className="af-dashboard-panel-empty"><Users size={20} aria-hidden /><span>{translate(filter === 'running' ? 'dashboard.noRunningAgents' : 'dashboard.noAgents')}</span></div>}
    </div>
    <footer className="af-network-footer"><span>{translate('dashboard.agentCount', { count })}</span><span>{translate('dashboard.relationshipLive')}</span></footer>
  </section>;
}

function eventLabel(event: Pick<TimelineRecord, 'kind'>) {
  if (event.kind === 'task-state') return translate('dashboard.taskStateSnapshot');
  return translate(event.kind === 'message' ? 'dashboard.eventMessage' : event.kind === 'tool-call' ? 'dashboard.eventToolCall' : 'dashboard.eventToolResult');
}

function recordsForNodes(
  nodes: AgentNode[], timeline: AgentTimelineEvent[], activities: Array<{ sessionId: string; activity: AgentActivity }>,
): TimelineRecord[] {
  const activityBySession = new Map(activities.map(entry => [entry.sessionId, entry.activity]));
  const records: TimelineRecord[] = [];
  for (const node of nodes) {
    const captured = node.sessionId ? timeline.filter(event => event.sessionId === node.sessionId) : [];
    for (const event of captured) records.push({
      id: `captured:${event.id}:${node.key}`, nodeKey: node.key, sessionId: event.sessionId,
      at: event.at, kind: event.kind, label: event.label, text: event.text, status: event.status, source: 'captured',
    });
    const capturedAt = captured.reduce((latest, event) => Math.max(latest, event.at), 0);
    const activity = node.sessionId ? activityBySession.get(node.sessionId) : undefined;
    const activityRecord: TimelineRecord | undefined = activity && activity.at > capturedAt ? {
      id: `activity:${node.key}:${activity.at}`, nodeKey: node.key, sessionId: node.sessionId,
      at: activity.at,
      kind: activity.kind === 'output' ? 'message' : activity.status === 'running' ? 'tool-call' : 'tool-result',
      label: activity.kind === 'output' ? 'assistant' : activity.name,
      text: activity.kind === 'output' ? activity.text : undefined,
      status: activity.kind === 'tool' ? activity.status : undefined,
      source: 'snapshot',
    } : undefined;
    const taskRecord: TimelineRecord | undefined = node.updatedAt !== undefined && Number.isFinite(node.updatedAt) && node.updatedAt > capturedAt ? {
      id: `task:${node.key}:${node.updatedAt}`, nodeKey: node.key, sessionId: node.sessionId,
      at: node.updatedAt, kind: 'task-state', label: nodeStatusLabel(node.status),
      text: node.output || node.task || node.title, source: 'snapshot',
    } : undefined;
    const snapshot = activityRecord && (!taskRecord || activityRecord.at >= taskRecord.at) ? activityRecord : taskRecord;
    if (snapshot) records.push(snapshot);
  }
  return records;
}

function CollaborationTimeline({ teams, timeline, activities, selectedKey, onSelect, modeFilter, setModeFilter, eventFilter, setEventFilter, query, setQuery, sort, setSort }: {
  teams: AgentTeam[]; timeline: AgentTimelineEvent[]; activities: Array<{ sessionId: string; activity: AgentActivity }>;
  selectedKey?: string; onSelect(node: AgentNode): void;
  modeFilter: 'all' | 'workflow' | 'opc'; setModeFilter(value: 'all' | 'workflow' | 'opc'): void;
  eventFilter: 'all' | 'message' | 'tool'; setEventFilter(value: 'all' | 'message' | 'tool'): void;
  query: string; setQuery(value: string): void; sort: 'oldest' | 'newest'; setSort(value: 'oldest' | 'newest'): void;
}) {
  const nodes = teams.flatMap(team => team.nodes).filter(node => (!selectedKey || node.key === selectedKey)
    && (modeFilter === 'all' || (modeFilter === 'workflow' ? node.mode === 'workflow' : node.mode === 'opc'))
    && (!query || `${node.name} ${node.title} ${node.task ?? ''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())));
  const records = recordsForNodes(nodes, timeline, activities).filter(record => eventFilter === 'all'
    || (eventFilter === 'message' ? record.kind === 'message' : record.kind === 'tool-call' || record.kind === 'tool-result'));
  const capturedCount = records.filter(record => record.source === 'captured').length;
  const snapshotCount = records.length - capturedCount;
  const times = records.map(event => event.at);
  const firstEventAt = times.length ? Math.min(...times) : 0;
  const lastEventAt = times.length ? Math.max(...times) : 0;
  const eventSpan = lastEventAt - firstEventAt;
  const timePadding = Math.max(0, (4000 - eventSpan) / 2);
  const start = firstEventAt - timePadding;
  const end = lastEventAt + timePadding;
  const span = Math.max(4000, end - start);
  const eventByNode = new Map<string, TimelineRecord[]>();
  for (const event of records) {
    const items = eventByNode.get(event.nodeKey) ?? [];
    items.push(event);
    eventByNode.set(event.nodeKey, items);
  }
  for (const events of eventByNode.values()) events.sort((a, b) => a.at - b.at);
  const orderedNodes = nodes
    .filter(node => eventByNode.has(node.key))
    .sort((a, b) => {
      const aEvents = eventByNode.get(a.key)!;
      const bEvents = eventByNode.get(b.key)!;
      const aAt = sort === 'oldest' ? aEvents[0].at : aEvents[aEvents.length - 1].at;
      const bAt = sort === 'oldest' ? bEvents[0].at : bEvents[bEvents.length - 1].at;
      return sort === 'oldest' ? aAt - bAt : bAt - aAt;
    });
  const hasActiveFilter = Boolean(query) || selectedKey !== undefined || modeFilter !== 'all' || eventFilter !== 'all';
  const emptyMessage = hasActiveFilter || timeline.length || activities.length || nodes.some(node => node.updatedAt !== undefined)
    ? 'dashboard.noMatchingEvents' : 'dashboard.noCapturedActivity';
  return <section className="af-dashboard-panel af-collab-panel" data-empty={records.length === 0} aria-label={translate('dashboard.collaboration')}>
    <header className="af-dashboard-panel-head af-collab-head">
      <span className="af-dashboard-panel-icon"><Activity size={17} aria-hidden /></span>
      <span><strong>{translate('dashboard.collaboration')}</strong><small>{translate('dashboard.eventCount', { captured: capturedCount, snapshots: snapshotCount })}</small></span>
      <label className="af-dashboard-search"><Search size={14} aria-hidden /><input value={query} onChange={event => setQuery(event.target.value)} placeholder={translate('dashboard.searchAgents')} /></label>
      <div className="af-dashboard-sort-pills">{(['oldest', 'newest'] as const).map(value => <button key={value} type="button" aria-pressed={sort === value} onClick={() => setSort(value)}>{translate(value === 'oldest' ? 'dashboard.oldest' : 'dashboard.newest')}</button>)}</div>
    </header>
    <div className="af-timeline-mode-filters">{(['all', 'workflow', 'opc'] as const).map(value => <button key={value} type="button" aria-pressed={modeFilter === value} onClick={() => setModeFilter(value)}>{translate(value === 'all' ? 'dashboard.allCollaboration' : value === 'workflow' ? 'dashboard.modeWorkflow' : 'dashboard.modeOpc')}</button>)}</div>
    <div className="af-timeline-legend"><span data-kind="message"><i />{translate('dashboard.eventMessage')}</span><span data-kind="tool-call"><i />{translate('dashboard.eventToolCall')}</span><span data-kind="tool-result"><i />{translate('dashboard.eventToolResult')}</span><span data-kind="task-state" data-source="snapshot"><i />{translate('dashboard.taskStateSnapshot')}</span><div>{(['all', 'message', 'tool'] as const).map(value => <button key={value} type="button" aria-pressed={eventFilter === value} onClick={() => setEventFilter(value)}>{translate(value === 'all' ? 'dashboard.allEvents' : value === 'message' ? 'dashboard.messagesOnly' : 'dashboard.toolsOnly')}</button>)}</div></div>
    {records.length > 0 && <div className="af-timeline-axis"><span /><span className="af-timeline-axis-track">{[0, .25, .5, .75, 1].map(part => <time key={part}>{timeLabel(start + span * part)}</time>)}</span><span /></div>}
    {records.length > 0 ? <div className="af-timeline-lanes">
      {orderedNodes.map(node => {
        const events = eventByNode.get(node.key) ?? [];
        return <button type="button" key={node.key} className="af-timeline-lane" data-selected={selectedKey === node.key} onClick={() => onSelect(node)}>
          <span className="af-timeline-lane-agent"><span className="af-dashboard-feed-avatar"><RoleAvatar id={node.avatar ?? 'group1'} /></span><span><strong>{node.name}</strong><small>{node.task || node.title}</small></span></span>
          <span className="af-timeline-track"><i className="af-timeline-track-line" />{events.map(event => <i key={event.id} className="af-timeline-event" data-kind={event.kind} data-source={event.source} style={{ left: `${((event.at - start) / span) * 100}%` }} title={`${timeLabel(event.at)} · ${eventLabel(event)} · ${event.label}${event.text ? ` · ${event.text}` : ''}`} onClick={e => { e.stopPropagation(); onSelect(node); }}><span /></i>)}
            {node.status === 'running' && <i className="af-timeline-live-packet" aria-hidden />}</span>
          <span className="af-timeline-lane-count">{events.length}</span>
        </button>;
      })}
    </div> : <div className="af-timeline-empty"><Activity size={19} aria-hidden /><span>{translate(emptyMessage)}</span></div>}
    <footer className="af-timeline-foot"><span>{translate('dashboard.timelineScope')}</span><span>{translate('dashboard.liveTimeline')}</span></footer>
  </section>;
}

function CollaborationTasks({ teams, expandedKey, setExpandedKey, filter, setFilter, openNode }: {
  teams: AgentTeam[]; expandedKey?: string; setExpandedKey(key?: string): void;
  filter: 'all' | 'running' | 'pending' | 'completed'; setFilter(value: 'all' | 'running' | 'pending' | 'completed'): void;
  openNode(node: AgentNode): void;
}) {
  const items: WorkItem[] = teams.flatMap(team => team.nodes.filter(node => node.mode !== 'native').map(node => ({ key: node.key, nodeKey: node.key, team, node })));
  const visible = items.filter(item => filter === 'all'
    || filter === 'running' && item.node.status === 'running'
    || filter === 'pending' && ['pending', 'review', 'idle'].includes(item.node.status)
    || filter === 'completed' && item.node.status === 'succeeded');
  const counts = {
    all: items.length,
    running: items.filter(item => item.node.status === 'running').length,
    pending: items.filter(item => ['pending', 'review', 'idle'].includes(item.node.status)).length,
    completed: items.filter(item => item.node.status === 'succeeded').length,
  };
  return <details className="af-dashboard-task-dock">
    <summary><span className="af-dashboard-panel-icon"><GitBranch size={16} aria-hidden /></span><span><strong>{translate('dashboard.coordinationTasks')}</strong><small>{translate('dashboard.taskDockSummary', { all: counts.all, running: counts.running, completed: counts.completed })}</small></span><span className="af-dashboard-task-dock-chevron">⌄</span></summary>
    <div className="af-task-dock-body">
      <div className="af-dashboard-filter-pills">{(['all', 'running', 'pending', 'completed'] as const).map(value => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>{translate(value === 'all' ? 'dashboard.allEvents' : value === 'running' ? 'status.running' : value === 'pending' ? 'status.queued' : 'status.succeeded')} <span>{counts[value]}</span></button>)}</div>
      <ol className="af-task-dock-list">{visible.map(({ key, node, team }) => {
        const expanded = expandedKey === key;
        const dependencyNames = node.dependsOn.map(id => team.nodes.find(item => item.key === id || item.sessionId === id)?.task || id);
        return <li key={key} data-status={node.status} data-expanded={expanded}>
          <button type="button" className="af-task-dock-row" aria-expanded={expanded} onClick={() => setExpandedKey(expanded ? undefined : key)}>
            <TaskSignal status={node.status === 'idle' ? 'pending' : node.status} label={false} />
            <span className="af-task-dock-title"><strong>{node.task || node.title}</strong><small>{node.name} · {translate(node.mode === 'workflow' ? 'dashboard.modeWorkflow' : 'dashboard.modeOpc')}</small></span>
            <span className="af-dashboard-agent-status" data-status={node.status}>{nodeStatusLabel(node.status)}</span>
            <span className="af-task-dock-chevron">⌄</span>
          </button>
          {expanded && <div className="af-task-dock-detail">
            {node.scope && <p><strong>{translate('tasks.scope')} </strong>{node.scope}</p>}
            {node.deliverable && <p><strong>{translate('dashboard.deliverable')} </strong>{node.deliverable}</p>}
            {node.acceptance && <p><strong>{translate('tasks.acceptance')} </strong>{node.acceptance}</p>}
            {dependencyNames.length > 0 && <p><strong>{translate('dashboard.prerequisites')} </strong>{dependencyNames.join(' · ')}</p>}
            {node.output && <p><strong>{translate('tasks.result')} </strong>{node.output}</p>}
            <button type="button" className="af-task-dock-open" onClick={() => openNode(node)}>{translate('dashboard.openDetails')} <ArrowUpRight size={13} aria-hidden /></button>
          </div>}
        </li>;
      })}</ol>
      {!visible.length && <p className="af-dashboard-panel-empty">{translate('dashboard.noTasksForFilter')}</p>}
    </div>
  </details>;
}

function AgentDetailPanel({ node, records, close, openAgent, openRun, openOpc }: {
  node: AgentNode; records: TimelineRecord[]; close(): void;
  openAgent(parentId: string, childId: string): void; openRun(run: WorkflowRunSummary): void; openOpc(sessionId: string): void;
}) {
  const events = records.filter(event => event.nodeKey === node.key).sort((a, b) => a.at - b.at).slice(-12).reverse();
  const openConversation = node.sessionId ? () => openAgent(node.parentSessionId, node.sessionId!) : undefined;
  return <aside className="af-agent-detail-panel" aria-label={translate('dashboard.agentDetails')}>
      <header>
        <Button type="button" variant="outline" size="sm" className="af-agent-detail-back" onClick={close}><ArrowLeft size={14} aria-hidden />{translate('dashboard.backToTimeline')}</Button>
        <div className="af-agent-detail-identity"><span className="af-network-avatar"><RoleAvatar id={node.avatar ?? 'group1'} /></span><span><small>{translate(node.mode === 'workflow' ? 'dashboard.modeWorkflow' : node.mode === 'opc' ? 'dashboard.modeOpc' : 'dashboard.nativeAgent')}</small><strong>{node.name}</strong></span></div>
      </header>
      <div className="af-agent-detail-scroll">
        <div className="af-detail-state"><TaskSignal status={node.status === 'idle' ? 'pending' : node.status} /><span>{node.provider}</span></div>
        <section><h3>{translate('dashboard.assignedWork')}</h3><p>{node.task || node.title}</p>
          {node.scope && <p><strong>{translate('tasks.scope')}</strong>{node.scope}</p>}
          {node.deliverable && <p><strong>{translate('dashboard.deliverable')}</strong>{node.deliverable}</p>}
          {node.acceptance && <p><strong>{translate('tasks.acceptance')}</strong>{node.acceptance}</p>}
          {node.dependsOn.length > 0 && <p><strong>{translate('dashboard.prerequisites')}</strong>{node.dependsOn.join(' · ')}</p>}
        </section>
        {node.progress && <section><h3>{translate('dashboard.progress')}</h3><div className="af-detail-progress"><i><b style={{ width: `${Math.round(node.progress.value * 100)}%` }} /></i><strong>{Math.round(node.progress.value * 100)}%</strong></div>{node.progress.total > 1 && <small>{translate('dashboard.checklistProgress', { p0: node.progress.completed, p1: node.progress.total })}</small>}</section>}
        {(node.tokens !== undefined || node.elapsedMs !== undefined || node.toolCalls > 0) && <section><h3>{translate('dashboard.agentMetrics')}</h3><div className="af-agent-detail-metrics">{node.tokens !== undefined && <span>{formatTokens(node.tokens)}</span>}{node.elapsedMs !== undefined && <span>{formatDuration(node.elapsedMs)}</span>}{node.toolCalls > 0 && <span>{translate('dashboard.toolCallCount', { count: node.toolCalls })}</span>}</div></section>}
        {node.output && <section><h3>{translate('tasks.result')}</h3><p className="af-detail-output">{node.output}</p></section>}
        <section><h3>{translate('dashboard.activityHistory')}</h3>{events.length ? <ol className="af-detail-events">{events.map(event => <li key={event.id} data-kind={event.kind} data-source={event.source}><time>{timeLabel(event.at)}</time><strong>{eventLabel(event)} · {event.label}</strong>{event.source === 'snapshot' && <small>{translate('dashboard.snapshotSource')}</small>}{event.text && <p>{event.text}</p>}</li>)}</ol> : <p className="af-detail-muted">{translate('dashboard.noCapturedActivity')}</p>}</section>
      </div>
      <footer>
        {node.run && <Button type="button" variant="outline" size="sm" onClick={() => openRun(node.run!)}><Workflow size={14} aria-hidden />{translate('dashboard.openStateDiagram')}</Button>}
        {node.opcSessionId && <Button type="button" variant="outline" size="sm" onClick={() => openOpc(node.opcSessionId!)}><GitBranch size={14} aria-hidden />{translate('dashboard.openDependencyGraph')}</Button>}
        {openConversation && <Button type="button" variant="outline" size="sm" onClick={openConversation}><ArrowUpRight size={14} aria-hidden />{translate('dashboard.openConversation')}</Button>}
      </footer>
  </aside>;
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
    const timeline = useSyncExternalStore(live.subscribeActivity, live.agentTimeline);
    const error = errorKey ? translate(errorKey) : '';
    const sessionsSubscribe = (listener: () => void) => ctx.sessions.list.subscribe(listener);
    const sessionsSnapshot = () => ctx.sessions.list.getSnapshot();
    const sessions = useSyncExternalStore(sessionsSubscribe, sessionsSnapshot);
    const [now, setNow] = useState(Date.now());
    const [pulse, setPulse] = useState(0);
    const [selectedKey, setSelectedKey] = useState<string>();
    const [networkFilter, setNetworkFilter] = useState<'all' | 'running'>('all');
    const [networkQuery, setNetworkQuery] = useState('');
    const [timelineQuery, setTimelineQuery] = useState('');
    const [timelineMode, setTimelineMode] = useState<'all' | 'workflow' | 'opc'>('all');
    const [timelineType, setTimelineType] = useState<'all' | 'message' | 'tool'>('all');
    const [timelineSort, setTimelineSort] = useState<'oldest' | 'newest'>('oldest');
    const [taskFilter, setTaskFilter] = useState<'all' | 'running' | 'pending' | 'completed'>('all');
    const [expandedTask, setExpandedTask] = useState<string>();
    const [selectedConversationId, setSelectedConversationId] = useState<string>();
    const [overviewQuery, setOverviewQuery] = useState('');
    const [overviewMode, setOverviewMode] = useState<'all' | 'workflow' | 'opc' | 'native'>('all');
    const teams = useMemo(() => buildAgentTeams(runs, boards, sessions, timeline, activities, now), [runs, boards, sessions, timeline, activities, now]);
    const selectedTeam = teams.find(team => team.parentSessionId === selectedConversationId);
    const detailTeams = selectedTeam ? [selectedTeam] : [];
    const overviewTeams = teams;
    const visibleTeams = overviewTeams.filter(team => {
      const matchesQuery = !overviewQuery || `${team.title} ${team.nodes.map(node => `${node.name} ${node.title}`).join(' ')}`.toLocaleLowerCase().includes(overviewQuery.toLocaleLowerCase());
      const modes = new Set(team.nodes.map(node => node.mode));
      const matchesMode = overviewMode === 'all' || modes.has(overviewMode);
      return matchesQuery && matchesMode;
    });
    const allNodes = teams.flatMap(team => team.nodes);
    const detailNodes = detailTeams.flatMap(team => team.nodes);
    const runningAgents = allNodes.filter(node => node.status === 'running').length;
    const detailRunningAgents = detailNodes.filter(node => node.status === 'running').length;
    const selectedNode = detailNodes.find(node => node.key === selectedKey);
    const messages = timeline.filter(event => event.kind === 'message').length;
    const handleSelect = (node: AgentNode) => setSelectedKey(node.key);

    useEffect(() => {
      if (selectedConversationId) void ctx.sessions.refreshProjections(selectedConversationId).catch(() => {});
    }, [selectedConversationId]);

    useEffect(() => {
      if (selectedConversationId && !selectedTeam) {
        setSelectedConversationId(undefined);
        setSelectedKey(undefined);
      }
      if (selectedKey && !detailNodes.some(node => node.key === selectedKey)) setSelectedKey(undefined);
    }, [selectedConversationId, selectedTeam, selectedKey, detailNodes]);

    useEffect(() => {
      setPulse(value => value + 1);
    }, [runs, boards, timeline]);
    useEffect(() => {
      if (!runningAgents && !timeline.length) return;
      const timer = setInterval(() => setNow(Date.now()), 1000);
      return () => clearInterval(timer);
    }, [runningAgents, timeline.length]);
    return <section className="af-dashboard-page" aria-label={translate('dashboard.workbench')} data-update={pulse}>
      <header className="af-dashboard-hero" data-live={!error && (selectedConversationId ? detailRunningAgents : runningAgents) > 0}>
        <WorkbenchMotion running={error ? 0 : selectedConversationId ? detailRunningAgents : runningAgents} />
        <div className="af-dashboard-hero-content">
          {!error && <div className="af-dashboard-eyebrow"><span /><span>{translate('dashboard.live')}</span></div>}
          <div className="af-dashboard-title-row"><span className="af-dashboard-title-icon"><Users size={22} aria-hidden /></span><div><h1>{selectedTeam ? selectedTeam.title : translate('dashboard.workbench')}</h1><p>{selectedTeam ? translate('dashboard.teamDetailSubtitle') : translate('dashboard.workbenchSubtitle')}</p></div></div>
        </div>
        <div className="af-dashboard-metrics">
          <Metric label={translate('dashboard.agentCountLabel')} value={overviewTeams.reduce((sum, team) => sum + team.nodes.length, 0) + overviewTeams.length} icon={<Users size={15} />} tone="purple" />
          <Metric label={translate('dashboard.activeAgents')} value={overviewTeams.reduce((sum, team) => sum + team.nodes.filter(node => node.status === 'running').length, 0)} icon={<Activity size={15} />} tone="teal" />
          <Metric label={translate('dashboard.workItems')} value={overviewTeams.reduce((sum, team) => sum + team.nodes.filter(node => node.mode !== 'native').length, 0)} icon={<GitBranch size={15} />} tone="blue" />
          <Metric label={translate('dashboard.messages')} value={messages} icon={<MessageSquareText size={15} />} tone="violet" />
        </div>
      </header>

      {error && <div className="af-dashboard-error" role="alert"><CircleAlert size={17} aria-hidden /><span>{error}</span><Button type="button" variant="outline" size="sm" onClick={live.reconnect}>{translate('dashboard.reconnect')}</Button></div>}
      {selectedTeam ? <main className="af-dashboard-main af-dashboard-detail-view">
        <header className="af-dashboard-detail-nav"><Button type="button" variant="outline" size="sm" onClick={() => { setSelectedConversationId(undefined); setSelectedKey(undefined); }}><GitBranch size={14} aria-hidden />{translate('dashboard.backToOverview')}</Button><span><strong>{selectedTeam.title}</strong><small>{translate('dashboard.agentCount', { count: selectedTeam.nodes.length })}</small></span></header>
        <div className="af-dashboard-main-grid">
          <AgentNetwork teams={detailTeams} selectedKey={selectedKey} onSelect={handleSelect} filter={networkFilter} setFilter={setNetworkFilter} query={networkQuery} setQuery={setNetworkQuery} />
          {selectedNode ? <AgentDetailPanel node={selectedNode} records={recordsForNodes([selectedNode], timeline, activities)} close={() => setSelectedKey(undefined)} openAgent={actions.openAgent} openRun={actions.openRun} openOpc={actions.openOpc} />
            : <CollaborationTimeline teams={detailTeams} timeline={timeline} activities={activities} selectedKey={selectedKey} onSelect={handleSelect} modeFilter={timelineMode} setModeFilter={setTimelineMode} eventFilter={timelineType} setEventFilter={setTimelineType} query={timelineQuery} setQuery={setTimelineQuery} sort={timelineSort} setSort={setTimelineSort} />}
        </div>
        <CollaborationTasks teams={detailTeams} expandedKey={expandedTask} setExpandedKey={setExpandedTask} filter={taskFilter} setFilter={setTaskFilter} openNode={handleSelect} />
      </main> : <main className="af-dashboard-overview-view">
        <header className="af-dashboard-overview-head"><span><strong>{translate('dashboard.collaborationOverview')}</strong><small>{translate('dashboard.collaborationOverviewHint', { count: overviewTeams.length })}</small></span><label className="af-dashboard-search"><Search size={14} aria-hidden /><input value={overviewQuery} onChange={event => setOverviewQuery(event.target.value)} placeholder={translate('dashboard.searchCollaboration')} /></label></header>
        <div className="af-dashboard-overview-filters">{(['all', 'workflow', 'opc', 'native'] as const).map(mode => <button key={mode} type="button" aria-pressed={overviewMode === mode} onClick={() => setOverviewMode(mode)}>{translate(mode === 'all' ? 'dashboard.allCollaboration' : mode === 'workflow' ? 'dashboard.modeWorkflow' : mode === 'opc' ? 'dashboard.modeOpc' : 'dashboard.nativeAgent')}</button>)}</div>
        {visibleTeams.length ? <div className="af-team-waterfall">{visibleTeams.map((team, index) => <AgentTeamCard key={team.parentSessionId} team={team} timeline={timeline} onOpen={() => { setSelectedConversationId(team.parentSessionId); setSelectedKey(undefined); }} styleIndex={index} />)}</div>
          : <div className="af-dashboard-overview-empty"><span><Users size={21} aria-hidden /></span><strong>{translate('dashboard.noCollaboration')}</strong><p>{translate('dashboard.noCollaborationHint')}</p></div>}
      </main>}
    </section>;
  }

  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: dashboardPanelId }, localized(Dashboard)));
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: dashboardPanelId, order: 10, label: () => translate('sidebar.dashboard'),
  }, () => <LayoutDashboard size={17} />));
}
