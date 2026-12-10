import { localized, translate, type AceFlowLocale } from '../locale.js';
import { useEffect, useId, useState, useSyncExternalStore } from 'react';
import type { ComponentType } from 'react';
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives';
import { Activity, Bot, ChevronDown, CircleAlert, CircleCheck, Ellipsis, GitBranch, Settings, Workflow } from 'lucide-react';
import css from './sidebar.css';
import { registerShortcutTooltips } from './shortcut-tooltip.js';
import { registerShortcutArt } from './shortcut-art.js';
import type { WorkflowLiveStore } from '../workflow/workflow-live.js';
import { workflowAgentLabels, workflowRunLabels } from '../workflow/workflow-status-copy.js';
import type { WorkflowAgentSummary } from '../../shared/workflow-types.js';
import type { OpcAttempt } from '../../shared/opc-types.js';
import { opcPresetId } from '../../shared/workflow-mode.js';
import { AgentChecklistProgress, TaskProgress, TaskSignal } from '../workflow/agent-progress.js';
import { RoleAvatar } from '../roles/role-avatar.js';
import { defaultRoleAvatar, type RoleAvatarId } from '../../shared/types.js';

type ChildMode = 'one-shot' | 'continuable' | 'unknown';
type Address = { parentSessionId: string; childSessionId: string; mode: ChildMode };
type Worker = { id: string; label?: string; mode: ChildMode };
type CatalogEntry = Worker | { id: string; mode: 'external'; label?: string };
type SessionRow = {
  id: string; displayTitle?: string; title?: string; parentId?: string; origin?: 'subagent';
  running?: boolean; updatedAt?: number; cwd?: string; blank?: boolean;
  projectionValues?: { agentPreset?: unknown };
};
type SessionCatalog = {
  byId: Record<string, SessionRow>;
  projectionsBySession?: Record<string, { values: { subagentCatalog?: readonly CatalogEntry[] } }>;
};
type Status = { running?: boolean; pendingInteraction?: unknown; completionUnread?: boolean };
type StatusProps = { useSessionStatus<T>(select: (state: ReadonlyMap<string, Status>) => T): T };
type Filter = 'all' | 'attention' | 'running';
const activityId = 'aceflow-agent-activity';
const filters = [
  { id: 'all', label: 'common.all', icon: Activity },
  { id: 'attention', label: 'sidebar.attention', icon: CircleAlert },
  { id: 'running', label: 'status.running', icon: Bot },
] as const;

interface SidebarLineageContext {
  locale: Pick<AceFlowLocale, 'subscribe'>;
  layout: { toggleSidebar(): void };
  effect(setup: () => () => void): unknown;
  sessions: {
    list: { getSnapshot(): SessionCatalog; subscribe(listener: () => void): () => void };
    subagentAddress(id: string): Address | undefined;
    refreshProjections(id: string): Promise<void>;
  };
  sidebarRight: { mounted: { getSnapshot(): string | undefined; subscribe(listener: () => void): () => void } };
  uiWorkspace: { openSession(target: string | Address): void };
  slots: {
    inject(name: string, register: () => unknown): unknown;
    register<Props>(slot: Record<string, unknown>, component: ComponentType<Props>): unknown;
  };
}

export function registerAceFlowSidebar(
  ctx: SidebarLineageContext, live: WorkflowLiveStore, openRun: (parentSessionId: string, runId: string) => void,
  openOpc: (parentSessionId: string) => void,
) {
  ctx.effect(() => {
    const style = document.createElement('style');
    const applyCopy = () => {
      const label = JSON.stringify(translate('sidebar.noActiveSubagents'));
      style.textContent = `${css}\n[data-slot='sidebar'] { --af-blank-session-label: ${label}; }`;
    };
    applyCopy();
    document.head.append(style);
    const unsubscribe = ctx.locale.subscribe(applyCopy);
    const removeTooltips = registerShortcutTooltips();
    const removeArt = registerShortcutArt();
    return () => {
      removeArt();
      removeTooltips();
      unsubscribe();
      style.remove();
    };
  });
  const subscribeSessions = (listener: () => void) => ctx.sessions.list.subscribe(listener);
  const readSessions = () => ctx.sessions.list.getSnapshot();
  const subscribeSelected = (listener: () => void) => ctx.sidebarRight.mounted.subscribe(listener);
  const readSelected = () => ctx.sidebarRight.mounted.getSnapshot();
  const indices = new WeakMap<SessionCatalog['byId'], Map<string, Worker[]>>();

  function listedChildren(snapshot: SessionCatalog, parentSessionId: string) {
    let index = indices.get(snapshot.byId);
    if (!index) {
      index = new Map();
      for (const session of Object.values(snapshot.byId)) {
        if (session.origin !== 'subagent' || !session.parentId) continue;
        const siblings = index.get(session.parentId) ?? [];
        siblings.push({ id: session.id, mode: 'unknown' });
        index.set(session.parentId, siblings);
      }
      indices.set(snapshot.byId, index);
    }
    return index.get(parentSessionId) ?? [];
  }

  function SessionLineage({ sessionId, useSessionStatus }: { sessionId: string } & StatusProps) {
    const snapshot = useSyncExternalStore(subscribeSessions, readSessions);
    const currentId = useSyncExternalStore(subscribeSelected, readSelected);
    const runs = useSyncExternalStore(live.subscribe, () => live.runsFor(sessionId));
    const opc = snapshot.byId[sessionId]?.projectionValues?.agentPreset === opcPresetId;
    const tasks = useSyncExternalStore(live.subscribe, () => live.opcTasks(sessionId));
    const listId = useId();
    const [expanded, setExpanded] = useState<boolean>();
    const projected = snapshot.projectionsBySession?.[sessionId]?.values.subagentCatalog ?? [];
    const displayTitle = snapshot.byId[sessionId]?.displayTitle ?? translate('common.session');
    const workers = new Map<string, Worker>();
    const projectedIds = new Set(projected.map(({ id }) => id));
    for (const entry of projected) if (entry.mode !== 'external') workers.set(entry.id, entry);
    for (const entry of listedChildren(snapshot, sessionId)) if (!projectedIds.has(entry.id)) workers.set(entry.id, entry);
    const workflowAgents = runs.flatMap(({ agents }) => agents);
    const workflowChildIds = new Set(workflowAgents.flatMap(({ sessionId }) => sessionId ? [sessionId] : []));
    const previousAttempts = new Map<string, OpcAttempt>();
    for (const task of tasks) {
      if (task.sessionId) workflowChildIds.add(task.sessionId);
      for (const attempt of task.previousAttempts ?? []) {
        previousAttempts.set(attempt.sessionId, attempt);
        if (!workers.has(attempt.sessionId)) {
          workers.set(attempt.sessionId, { id: attempt.sessionId, label: task.title, mode: 'continuable' });
        }
      }
    }
    const otherWorkers = [...workers.values()].filter(({ id }) => !workflowChildIds.has(id));
    const currentIsChild = currentId !== undefined && (workers.has(currentId) || workflowChildIds.has(currentId));
    const sessionStatuses = useSessionStatus((statuses) => statuses);
    const workerRunning = (id: string) => sessionStatuses.get(id)?.running ?? snapshot.byId[id]?.running;
    const running = otherWorkers.some(({ id }) => !previousAttempts.has(id) && workerRunning(id))
      || workflowAgents.some(({ status }) => status === 'running') || tasks.some(({ status }) => status === 'running');
    const childCount = otherWorkers.length + workflowAgents.length + tasks.length;
    const open = expanded ?? (childCount > 0 || runs.length > 0);

    useEffect(() => { if (opc) void live.loadBoard(sessionId); }, [opc, sessionId]);

    useEffect(() => {
      if (currentId === sessionId || currentIsChild) void ctx.sessions.refreshProjections(sessionId).catch(() => {});
    }, [sessionId, currentId, currentIsChild]);

    useEffect(() => {
      if (currentIsChild) setExpanded(true);
    }, [sessionId, currentIsChild]);

    if (!childCount && !runs.length) return <span className="af-lineage-children af-lineage-empty">{translate('sidebar.noActiveSubagents')}</span>;
    const label = translate('lineage.namedCount', { p0: displayTitle, p1: childCount });

    function workerRow(key: string, title: string, id: string | undefined, mode: ChildMode,
      status?: WorkflowAgentSummary['status'] | 'review', detail?: string, role?: string, avatar?: RoleAvatarId) {
      const statusText = status && translate(status === 'review' ? 'tasks.review' : workflowAgentLabels[status]);
      const details = [title, role, statusText, detail].filter(Boolean).join('\n');
      const content = <>
        <RoleAvatar id={avatar ?? defaultRoleAvatar(id ?? key)} />
        <span className="af-lineage-task-copy">
          <span className="af-lineage-name">{title}</span>
          {role && <small>{role}</small>}
          {status && statusText && <AgentChecklistProgress live={live} sessionId={id} status={status} label={statusText} />}
        </span>
        {status && <TaskSignal status={status} label={false} />}
      </>;
      return id ? <button key={key} type="button" role="treeitem" aria-selected={currentId === id}
        className="af-lineage-worker" data-status={status} title={details} onClick={(event) => {
          event.stopPropagation();
          const discovered = ctx.sessions.subagentAddress(id);
          ctx.uiWorkspace.openSession(discovered ?? { parentSessionId: sessionId, childSessionId: id, mode });
        }}>{content}</button> : <span key={key} className="af-lineage-worker" data-status={status} title={details}>{content}</span>;
    }

    return <span className="af-lineage">
      <button type="button" className="af-lineage-toggle" aria-expanded={open} aria-controls={listId}
        data-running={running} aria-label={label}
        title={translate('chat.agentCount', { p0: childCount })} onClick={(event) => {
          event.stopPropagation();
          setExpanded(!open);
          if (!open) void ctx.sessions.refreshProjections(sessionId).catch(() => {});
        }}>
        {runs.length ? <Workflow size={12} aria-hidden="true" /> : <GitBranch size={12} aria-hidden="true" />}
        <span>{childCount}</span><ChevronDown size={11} aria-hidden="true" />
      </button>
      <span id={listId} className="af-lineage-children" role="group" hidden={!open} aria-label={label}>
        {tasks.length > 0 && <span className="af-lineage-workflow">
          <button type="button" className="af-lineage-worker af-lineage-run" onClick={(event) => {
            event.stopPropagation();
            openOpc(sessionId);
          }}>
            <Bot size={12} aria-hidden="true" /><strong className="af-lineage-name">{translate('tasks.title')}</strong>
            <small className="af-lineage-state">{translate('tasks.progress', {
              p0: tasks.filter(({ status }) => status === 'succeeded').length, p1: tasks.length,
            })}</small>
          </button>
          <TaskProgress states={tasks.map(task => task.status)} label={translate('dashboard.taskStatus')} />
          {tasks.map((task) => workerRow(task.id, task.title, task.sessionId, 'continuable',
            task.status, [task.scope, task.acceptance, task.evidence, task.error].filter(Boolean).join('\n'), task.roleName, task.roleAvatar))}
        </span>}
        {runs.map((run) => <span key={run.id} className="af-lineage-workflow">
          <button type="button" className="af-lineage-worker af-lineage-run" title={translate('workflowMode.openRun', { p0: run.workflowId })}
            onClick={(event) => { event.stopPropagation(); openRun(sessionId, run.id); }}>
            <Workflow size={12} aria-hidden="true" />
            <strong className="af-lineage-name">{run.workflowId}</strong>
            <small className="af-lineage-state">{translate(workflowRunLabels[run.status])}</small>
          </button>
          {run.agents.length > 0 && <TaskProgress states={run.agents.map(agent => agent.status)} label={translate('dashboard.taskStatus')} />}
          {run.agents.map((agent) => workerRow(`${agent.visitId}/${agent.stepId}`,
            agent.stepId, agent.sessionId, 'continuable', agent.status, undefined, agent.roleName, agent.roleAvatar))}
        </span>)}
        {otherWorkers.map((worker) => {
          const session = snapshot.byId[worker.id];
          const attempt = previousAttempts.get(worker.id);
          const title = worker.label || session?.title || session?.displayTitle || attempt?.roleName || worker.id;
          const status = attempt?.status ?? (workerRunning(worker.id) ? 'running' : undefined);
          return workerRow(worker.id, title, worker.id, worker.mode, status, attempt?.error || attempt?.evidence,
            attempt?.roleName, attempt?.roleAvatar);
        })}
      </span>
    </span>;
  }

  function AgentActivity({ useSessionStatus }: StatusProps) {
    const { byId } = useSyncExternalStore(subscribeSessions, readSessions);
    const statuses = useSessionStatus((state) => state);
    const [filter, setFilter] = useState<Filter>('all');
    const items = Object.values(byId).flatMap((session) => {
      if (session.blank) return [];
      const status = statuses.get(session.id);
      const running = status?.running ?? session.running ?? false;
      const attention = Boolean(status?.pendingInteraction || status?.completionUnread);
      return running || attention ? [{ session, status, running, attention }] : [];
    }).sort((a, b) => Number(b.attention) - Number(a.attention) || (b.session.updatedAt ?? 0) - (a.session.updatedAt ?? 0));
    const visible = filter === 'all' ? items : items.filter((item) => item[filter]);
    return <section className="af-agent-activity">
      <header><span className="af-activity-icon"><Activity size={20} aria-hidden="true" /></span>
        <h1>{translate('sidebar.agentActivity')}</h1></header>
      <div className="af-activity-filters" role="group" aria-label={translate('sidebar.agentActivity')}>
        {filters.map(({ id, label, icon: Icon }) => <button type="button" key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>
          <Icon size={14} aria-hidden="true" /><span>{translate(label)}</span><span className="af-activity-count">
            {id === 'all' ? items.length : items.filter((item) => item[id]).length}
          </span>
        </button>)}
      </div>
      {visible.length ? <ul>{visible.map(({ session, status, running }) => {
        const parent = session.parentId ? byId[session.parentId] : undefined;
        const statusLabel = status?.pendingInteraction ? 'sidebar.attention' : running ? 'status.running' : 'sidebar.unreadCompletion';
        const Icon = status?.pendingInteraction ? CircleAlert : running ? Activity : CircleCheck;
        return <li key={session.id}><button type="button" onClick={() => {
          const address = ctx.sessions.subagentAddress(session.id);
          ctx.uiWorkspace.openSession(address ?? (session.origin === 'subagent' && session.parentId
            ? { parentSessionId: session.parentId, childSessionId: session.id, mode: 'unknown' } : session.id));
        }}>
          <span className="af-activity-status" data-status={statusLabel}><Icon size={16} aria-hidden="true" /></span>
          <span className="af-activity-copy"><strong>{session.displayTitle || session.title || session.id}</strong>
            {(parent || session.cwd) && <small>{parent?.displayTitle || parent?.title || session.cwd?.split(/[\\/]/).filter(Boolean).at(-1)}</small>}
          </span><span className="af-activity-label">{translate(statusLabel)}</span>
        </button></li>;
      })}</ul> : <p className="af-activity-empty">{translate('sidebar.noAgentActivity')}</p>}
    </section>;
  }

  function SettingsLauncher({ openSettings, settingsOpen }: { openSettings(): void; settingsOpen: boolean }) {
    const label = translate('sidebar.settings');
    return <Tooltip label={label}><button type="button" className="af-sidebar-settings" aria-label={label}
      aria-haspopup="dialog" aria-expanded={settingsOpen} onClick={() => openSettings()}>
      <Settings size={16} aria-hidden="true" /><span>{label}</span>
    </button></Tooltip>;
  }

  function DrawerLauncher({ tablet = false }: { tablet?: boolean }) {
    const label = translate('sidebar.open');
    return <Tooltip label={label}><button type="button" className={tablet ? 'af-sidebar-opener af-sidebar-tablet-opener' : 'af-sidebar-opener'}
      data-sidebar-opener={tablet ? undefined : ''}
      aria-label={label} aria-haspopup="dialog" onClick={() => ctx.layout.toggleSidebar()}>
      <Ellipsis size={21} aria-hidden="true" />
    </button></Tooltip>;
  }

  function TabletLauncher() {
    return <DrawerLauncher tablet />;
  }

  ctx.slots.inject('sidebar.session.row.trailing', () => ctx.slots.register({
    name: 'sidebar.session.row.trailing', id: 'aceflow-session-lineage',
  }, localized(SessionLineage)));
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: activityId }, localized(AgentActivity)));
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist', id: activityId, order: 22, label: () => translate('sidebar.agentActivity'),
  }, () => <Activity size={17} aria-hidden="true" />));
  ctx.slots.inject('settings.launcher', () => ctx.slots.register({ name: 'settings.launcher', priority: -5 }, localized(SettingsLauncher)));
  ctx.slots.inject('shell.leading', () => ctx.slots.register({ name: 'shell.leading', priority: -5 }, localized(DrawerLauncher)));
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({ name: 'shell.overlay', id: 'aceflow-tablet-sidebar-opener' }, localized(TabletLauncher)));
}
