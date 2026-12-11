import { useLayoutEffect, type ComponentType } from 'react';
import { ListTodo, Workflow } from 'lucide-react';
import { opcPresetId, workflowPresetId } from '../../shared/workflow-mode.js';
import { translate } from '../locale.js';
import type { WorkflowLiveStore } from '../workflow/workflow-live.js';

type Source<T> = { getSnapshot(): T; subscribe(listener: () => void): () => void };
type LauncherProps = {
  sessionId: string;
  useTabInfo(): { tab: { visible: boolean; actions: {
    openResource(address: string, options: { replaceTab: true }): void;
    close(): void;
  } } };
};

type SidebarTabDefinition = {
  id: string;
  kind: string;
  patterns?: string[];
  canOpen?(address: string): boolean;
  title(address: string): string;
  keepMounted?: boolean;
  guide?: readonly { id: string; order: number; title: () => string; icon: typeof ListTodo }[];
};

interface BoardSidebarContext {
  effect(setup: () => () => void): unknown;
  sessions: {
    list: Source<{ byId: Record<string, { origin?: 'subagent'; projectionValues?: { agentPreset?: unknown } }> }>;
    subagentAddress(id: string): unknown;
  };
  sidebarRight: {
    mounted: Source<string | undefined>;
    openTabs: Source<readonly { sessionId: string; contentId: string }[]>;
    openResource(address: string): void;
  };
  sidebarRightTabs: {
    register(definition: SidebarTabDefinition): () => void;
  };
  slots: {
    inject(name: string, register: () => unknown): () => void;
    register<Props>(slot: Record<string, unknown>, component: ComponentType<Props>): unknown;
  };
}

type BoardAddress = (sessionId: string) => string;

export function registerBoardGuides(ctx: BoardSidebarContext, live: WorkflowLiveStore, addresses: {
  opc: BoardAddress;
  workflow: BoardAddress;
}) {
  const guides = [
    { id: 'tasks', kind: 'aceharness-opc-board-launch', registration: 'dsh-aceharness/opc-board-launch',
      title: () => translate('tasks.boardTitle'), icon: ListTodo, address: addresses.opc, available: isOpc },
    { id: 'workflow', kind: 'aceharness-workflow-board-launch', registration: 'dsh-aceharness/workflow-board-launch',
      title: () => translate('dashboard.title'), icon: Workflow, address: addresses.workflow, available: canOpenWorkflow },
  ];

  function mainSession(sessionId: string) {
    const session = ctx.sessions.list.getSnapshot().byId[sessionId];
    if (session && session.origin !== 'subagent' && !ctx.sessions.subagentAddress(sessionId)) return session;
  }

  function isOpc(sessionId: string) {
    return mainSession(sessionId)?.projectionValues?.agentPreset === opcPresetId;
  }

  function canOpenWorkflow(sessionId: string) {
    const session = mainSession(sessionId);
    return !!session && (session.projectionValues?.agentPreset === workflowPresetId || live.runsFor(sessionId).length > 0);
  }

  function currentOpc() {
    const sessionId = ctx.sidebarRight.mounted.getSnapshot();
    return sessionId !== undefined && isOpc(sessionId) ? sessionId : undefined;
  }

  for (const guide of guides) {
    function LaunchBoard({ sessionId, useTabInfo }: LauncherProps) {
      const { tab: { visible, actions } } = useTabInfo();
      useLayoutEffect(() => {
        if (!visible) return;
        if (guide.available(sessionId)) actions.openResource(guide.address(sessionId), { replaceTab: true });
        actions.close();
      }, [actions, sessionId, visible]);
      return null;
    }
    ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
      name: 'sidebar.right.pane.tab', key: guide.registration,
    }, LaunchBoard)));
  }

  ctx.effect(() => {
    const activeGuides = new Map<string, () => void>();
    let frame = 0;
    let openingSession: string | undefined;
    let openDeadline = 0;
    const pending = new Set<string>();
    const opened = new Set<string>();

    function rememberOpenBoards() {
      for (const { sessionId, contentId } of ctx.sidebarRight.openTabs.getSnapshot()) {
        if (contentId !== addresses.opc(sessionId)) continue;
        opened.add(sessionId);
        pending.delete(sessionId);
      }
    }

    function openPendingBoard() {
      frame = 0;
      const sessionId = currentOpc();
      if (sessionId === undefined || !pending.has(sessionId)) return;
      if (openingSession !== sessionId) {
        openingSession = sessionId;
        openDeadline = performance.now() + 2000;
      }
      try {
        ctx.sidebarRight.openResource(addresses.opc(sessionId));
        opened.add(sessionId);
        pending.delete(sessionId);
      } catch (error) {
        const awaitingSurface = error instanceof Error && error.message === 'sidebarRight: no session surface is mounted';
        if (awaitingSurface && performance.now() < openDeadline) {
          frame = requestAnimationFrame(openPendingBoard);
          return;
        }
        pending.delete(sessionId);
        console.error('Could not open the ACEHarness task board', error);
      }
    }

    function queueOpcBoard() {
      const sessionId = currentOpc();
      if (openingSession !== sessionId) openingSession = undefined;
      if (sessionId !== undefined && pending.has(sessionId) && !frame) frame = requestAnimationFrame(openPendingBoard);
    }

    function updateCurrent() {
      const sessionId = ctx.sidebarRight.mounted.getSnapshot();
      // RC5 guide entries are global. A transient page lets the guide use its
      // native card and menu while each board retains its session resource.
      for (const guide of guides) {
        const active = activeGuides.get(guide.id);
        if (sessionId === undefined || !guide.available(sessionId)) {
          active?.();
          activeGuides.delete(guide.id);
        } else if (!active) {
          activeGuides.set(guide.id, ctx.sidebarRightTabs.register({
            id: guide.registration, kind: guide.kind, title: guide.title,
            guide: [{ id: guide.id, order: 15, title: guide.title, icon: guide.icon }],
          }));
        }
      }
      queueOpcBoard();
    }

    const unsubscribeFirstBatch = live.subscribeOpcFirstBatch((sessionId) => {
      if (opened.has(sessionId)) return;
      pending.add(sessionId);
      queueOpcBoard();
    });
    const unsubscribeTabs = ctx.sidebarRight.openTabs.subscribe(rememberOpenBoards);
    const unsubscribeMounted = ctx.sidebarRight.mounted.subscribe(updateCurrent);
    const unsubscribeSessions = ctx.sessions.list.subscribe(updateCurrent);
    const unsubscribeWorkflows = live.subscribe(updateCurrent);
    rememberOpenBoards();
    updateCurrent();
    return () => {
      unsubscribeFirstBatch();
      unsubscribeTabs();
      unsubscribeMounted();
      unsubscribeSessions();
      unsubscribeWorkflows();
      cancelAnimationFrame(frame);
      for (const dispose of activeGuides.values()) dispose();
    };
  });
}
