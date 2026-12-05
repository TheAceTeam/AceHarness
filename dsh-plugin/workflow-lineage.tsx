import { useEffect, useId, useState, useSyncExternalStore } from 'react';
import type { ComponentType, ReactNode } from 'react';
import { Button } from '@deepseek-ai/dsh-client-ui-primitives';
import { ChevronDown, ChevronRight } from 'lucide-react';
import css from './workflow-lineage.css';

type ChildMode = 'one-shot' | 'continuable' | 'unknown';
type Address = { parentSessionId: string; childSessionId: string; mode: ChildMode };
type Worker = { id: string; label?: string; mode: ChildMode };
type CatalogEntry = Worker | { id: string; mode: 'external'; label?: string };
type SessionCatalog = {
  byId: Record<string, { id: string; displayTitle?: string; title?: string; parentId?: string; origin?: 'subagent'; running?: boolean }>;
  projectionsBySession?: Record<string, { values: { subagentCatalog?: readonly CatalogEntry[] } }>;
};

interface SidebarLineageContext {
  effect(setup: () => () => void): unknown;
  sessions: {
    list: { getSnapshot(): SessionCatalog; subscribe(listener: () => void): () => void };
    subagentAddress(id: string): Address | undefined;
    refreshProjections(id: string): Promise<void>;
  };
  sidebarRight: { mounted: { getSnapshot(): string | undefined; subscribe(listener: () => void): () => void } };
  uiWorkspace: { openSession(target: Address): void };
  slots: {
    inject(name: string, register: () => unknown): unknown;
    register<Props>(slot: Record<string, unknown>, component: ComponentType<Props>): unknown;
  };
}

export function registerWorkflowLineage(ctx: SidebarLineageContext) {
  ctx.effect(() => {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
    return () => style.remove();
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

  function SessionRowFrame({ sessionId, displayTitle, children }: { sessionId: string; displayTitle: string; children: ReactNode }) {
    const snapshot = useSyncExternalStore(subscribeSessions, readSessions);
    const currentId = useSyncExternalStore(subscribeSelected, readSelected);
    const listId = useId();
    const [expanded, setExpanded] = useState(false);
    const projected = snapshot.projectionsBySession?.[sessionId]?.values.subagentCatalog ?? [];
    const workers = new Map<string, Worker>();
    const projectedIds = new Set(projected.map(({ id }) => id));
    for (const entry of projected) if (entry.mode !== 'external') workers.set(entry.id, entry);
    for (const entry of listedChildren(snapshot, sessionId)) if (!projectedIds.has(entry.id)) workers.set(entry.id, entry);
    const currentIsChild = currentId !== undefined && workers.has(currentId);

    useEffect(() => {
      if (currentId === sessionId || currentIsChild) void ctx.sessions.refreshProjections(sessionId).catch(() => {});
    }, [sessionId, currentId, currentIsChild]);

    useEffect(() => {
      if (currentIsChild) setExpanded(true);
    }, [sessionId, currentIsChild]);

    if (!workers.size) return children;

    return <div className="af-lineage">
      <div className="af-lineage-parent">
        <Button variant="toolbar" size="sm" className="af-lineage-toggle" aria-expanded={expanded} aria-controls={listId}
          aria-label={`${displayTitle || '会话'}的 ${workers.size} 个子 Agent`} title={`${workers.size} 个子 Agent`}
          icon={expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />} onClick={() => setExpanded((value) => !value)} />
        <div className="af-lineage-native-row">{children}</div>
      </div>
      <div id={listId} className="af-lineage-children" role="group" hidden={!expanded}>
        {Array.from(workers.values(), (worker) => {
          const session = snapshot.byId[worker.id];
          const title = worker.label || session?.title || session?.displayTitle || worker.id;
          const selected = currentId === worker.id;
          return <button key={worker.id} type="button" role="treeitem" aria-selected={selected}
            className="af-lineage-worker" title={title} onClick={() => {
              const discovered = ctx.sessions.subagentAddress(worker.id);
              ctx.uiWorkspace.openSession(discovered ?? { parentSessionId: sessionId, childSessionId: worker.id, mode: worker.mode });
            }}>
            <span className="af-lineage-dot" data-running={session?.running === true} aria-label={session?.running ? '运行中' : undefined} />
            <span className="af-lineage-name">{title}</span>
          </button>;
        })}
      </div>
    </div>;
  }

  ctx.slots.inject('sidebar.session.row.frame', () => ctx.slots.register({
    name: 'sidebar.session.row.frame', id: 'aceflow-native-session-lineage',
  }, SessionRowFrame));
}
