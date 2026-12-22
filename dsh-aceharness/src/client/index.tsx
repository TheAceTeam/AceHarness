import { localized, registerCopy, translate, type AceFlowLocale } from './locale.js';
import { useEffect, useSyncExternalStore } from 'react';
import type { ComponentType } from 'react';
import { Bot } from 'lucide-react';
import css from './roles/management.css';
import { RolePage } from './roles/role-page.js';
import { SessionRolePicker } from './roles/session-role-picker.js';
import { WorkflowPage } from './workflow/workflow-page.js';
import { selectWorkflowReview, WorkflowReviewAction } from './workflow/workflow-review.js';
import { registerComposerModelPicker } from './composer/composer-model-picker.js';
import { registerProviderAuthErrors } from './composer/provider-auth-errors.js';
import { registerAceHarnessTheme } from './theme/theme.js';
import { registerAceFlowSidebar } from './sidebar/sidebar.js';
import { registerWorkflowChatSummary } from './workflow/workflow-chat-summary.js';
import { registerWorkflowLibrary, stageWorkflowVersion } from './workflow/workflow-library-view.js';
import { registerWorkflowDashboard } from './workflow/workflow-dashboard.js';
import { registerOnboarding } from './onboarding/onboarding.js';
import { createWorkflowLiveStore } from './workflow/workflow-live.js';
import { registerWorkflowModeCopy } from './workflow/workflow-mode-copy.js';
import { OpcBoard, installOpcBoardStyles } from './opc/opc-board.js';
import { registerBoardGuides } from './sidebar/board-guides.js';
import { installAgentProgressStyles } from './workflow/agent-progress.js';
import { workflowPresetId } from '../shared/workflow-mode.js';

const panelId = 'aceflow-agents';
const boardTabId = 'dsh-aceharness/workflow-board';
const boardProtocol = 'aceflow-board';
const boardAddressPrefix = `dsh-resource://${boardProtocol}/session/`;

type SessionRow = {
  id: string; title?: string; displayTitle?: string; origin?: 'subagent'; parentId?: string; blank?: boolean;
  running?: boolean; updatedAt?: number; retainedBy: { mainView?: number };
  projectionValues?: {
    agentPreset?: unknown;
    tokenUsage?: { uncachedInputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number };
    subagentTiming?: { settledMs: number; active?: { since: number; through: number }; lastTurnCompleted?: boolean };
  };
};
type SessionsSnapshot = { byId: Record<string, SessionRow> };
type SessionAddress = { parentSessionId: string; childSessionId: string; mode: 'continuable' | 'one-shot' | 'unknown' };
type SessionHeaderProps = {
  sessionId: string;
  useSession<T>(selector: (snapshot: { subagent: unknown }) => T): T;
  useSessions<T>(selector: (snapshot: SessionsSnapshot) => T): T;
};
type BoardResource = { parentSessionId: string; runId: string };
type WorkflowActivation = { id: string; active: boolean; createdAt: string };
type SidebarOpenOptions = { kind?: string; preferNewPane?: boolean };
type BoardTabProps = {
  sessionId: string;
  useResource(address: string): { value?: BoardResource };
  useTabInfo(): {
    tab: {
      contentId: string;
      actions: { openResource(address: string, options?: SidebarOpenOptions): void };
    };
  };
};

function workflowBoardAddress({ parentSessionId, runId }: BoardResource): string {
  return `${boardAddressPrefix}${encodeURIComponent(parentSessionId)}/run/${encodeURIComponent(runId)}`;
}

const opcBoardId = 'opc-tasks';
const workflowSessionBoardId = 'workflow-runs';

function readBoardResource(address: string): BoardResource | undefined {
  if (!address.startsWith(boardAddressPrefix)) return;
  try {
    const [sessionPart, runPart] = address.slice(boardAddressPrefix.length).split('/run/');
    if (!sessionPart || !runPart) return;
    const resource = { parentSessionId: decodeURIComponent(sessionPart), runId: decodeURIComponent(runPart) };
    if (workflowBoardAddress(resource) === address) return resource;
  } catch {
    return undefined;
  }
}

function nativeChildAddress({ parentSessionId, childSessionId, mode }: SessionAddress): string {
  const query = new URLSearchParams({ parent: parentSessionId, mode });
  return `dsh-resource://subagentchat/session/${encodeURIComponent(childSessionId)}?${query}`;
}

async function requestWorkflowActivation(parentSessionId: string, signal: AbortSignal): Promise<WorkflowActivation | null> {
  const response = await fetch('/aceflow/workflows', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'activation', input: { parentSessionId } }), signal,
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || translate('workflow.activationError'));
  return value;
}

export const inject = ['locale', 'slots', 'sessions', 'resources', 'sidebarRight', 'sidebarRightTabs', 'uiWorkspace', 'layout'];

export function apply(ctx: Pick<Parameters<typeof registerComposerModelPicker>[0], 'inject'> &
  Pick<Parameters<typeof registerOnboarding>[0], 'get'> &
  Pick<Parameters<typeof registerAceHarnessTheme>[0], 'inject'> & {
  locale: AceFlowLocale;
  effect(apply: () => () => void): unknown;
  layout: { selectPanel(id: string | null): void; toggleSidebar(): void };
  get(key: 'conversation'): {
    input: {
      requestDraftInitialization(binding: unknown, options: { prompt: string; whenDraftExists: 'append' }): 'applied' | 'preserved' | 'blocked';
    };
  } | undefined;
  sessions: {
    list: { getSnapshot(): SessionsSnapshot; subscribe(listener: () => void): () => void };
    binding(id: string): unknown;
    subagentAddress(id: string): SessionAddress | undefined;
    refreshProjections(id: string): Promise<void>;
  };
  uiWorkspace: {
    openSession(target: string | SessionAddress): void;
    startSession(target?: string, options?: { clearPreviousDraft?: boolean; whenDraftExists?: 'replace' | 'append' | 'keep'; prompt?: string; agentPreset?: string }): void;
  };
  resources: {
    register(provider: {
      protocol: string;
      open(address: string, context: { signal: AbortSignal }): AsyncIterable<{ ok: true; value: BoardResource }>;
    }): () => void;
  };
  sidebarRight: Pick<Parameters<typeof registerBoardGuides>[0]['sidebarRight'], 'mounted' | 'openTabs'> & {
    openResource(address: string, options?: SidebarOpenOptions): void;
  };
  sidebarRightTabs: Parameters<typeof registerBoardGuides>[0]['sidebarRightTabs'];
  slots: {
    inject(name: string, register: () => unknown): () => void;
    register<Props>(slot: Record<string, unknown>, component: ComponentType<Props>): unknown;
  };
}) {
  ctx.effect(() => registerCopy(ctx.locale));
  registerComposerModelPicker(ctx);
  registerProviderAuthErrors(ctx.slots);
  registerAceHarnessTheme(ctx);
  const live = createWorkflowLiveStore();
  ctx.effect(live.connect);
  ctx.effect(installAgentProgressStyles);
  ctx.effect(installOpcBoardStyles);
  ctx.effect(() => registerWorkflowModeCopy(ctx.locale));
  let pendingDashboardRun: BoardResource | undefined;
  let boardFrame = 0;
  let boardDeadline = 0;
  function openPendingDashboardRun() {
    cancelAnimationFrame(boardFrame);
    const pending = pendingDashboardRun;
    if (!pending || ctx.sidebarRight.mounted.getSnapshot() !== pending.parentSessionId) return;
    boardFrame = requestAnimationFrame(() => {
      if (pendingDashboardRun !== pending || ctx.sidebarRight.mounted.getSnapshot() !== pending.parentSessionId) return;
      try {
        ctx.sidebarRight.openResource(workflowBoardAddress(pending));
        pendingDashboardRun = undefined;
      } catch (error) {
        if (error instanceof Error && error.message === 'sidebarRight: no session surface is mounted' && performance.now() < boardDeadline) {
          openPendingDashboardRun();
        } else {
          pendingDashboardRun = undefined;
          console.error('Could not open ACEHarness board', error);
        }
      }
    });
  }
  ctx.effect(() => {
    const unsubscribe = ctx.sidebarRight.mounted.subscribe(openPendingDashboardRun);
    return () => { unsubscribe(); cancelAnimationFrame(boardFrame); };
  });
  function openWorkflowRun(run: BoardResource) {
    pendingDashboardRun = run;
    boardDeadline = performance.now() + 2000;
    ctx.uiWorkspace.openSession(run.parentSessionId);
    openPendingDashboardRun();
  }
  const openOpc = (parentSessionId: string) => openWorkflowRun({ parentSessionId, runId: opcBoardId });
  registerAceFlowSidebar(ctx, live, (parentSessionId, runId) => openWorkflowRun({ parentSessionId, runId }), openOpc);
  registerWorkflowDashboard(ctx, live, {
    openOpc,
    openRun: (run) => {
      openWorkflowRun({ parentSessionId: run.parentSessionId, runId: run.id });
    },
    openAgent: (parentSessionId, childSessionId) => {
      ctx.layout.selectPanel(null);
      const address = ctx.sessions.subagentAddress(childSessionId) ?? { parentSessionId, childSessionId, mode: 'continuable' };
      ctx.uiWorkspace.openSession(address);
    },
  });
  registerOnboarding(ctx);
  registerWorkflowChatSummary(ctx, {
    openBoard: (parentSessionId, runId) => ctx.sidebarRight.openResource(workflowBoardAddress({ parentSessionId, runId })),
    openChild: (parentSessionId, childSessionId) => {
      const address = ctx.sessions.subagentAddress(childSessionId) ?? { parentSessionId, childSessionId, mode: 'continuable' };
      ctx.uiWorkspace.openSession(address);
    },
  });
  ctx.effect(() => {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
    return () => style.remove();
  });
  const subscribeSessions = (listener: () => void) => ctx.sessions.list.subscribe(listener);
  const subscribeCurrent = (listener: () => void) => ctx.sidebarRight.mounted.subscribe(listener);
  const readVisibleConversation = () => ctx.sidebarRight.mounted.getSnapshot();
  const readMainSession = () => {
    const { byId } = ctx.sessions.list.getSnapshot();
    let session = Object.values(byId).find(({ retainedBy }) => (retainedBy.mainView ?? 0) > 0);
    const visited = new Set<string>();
    while (session && (session.origin === 'subagent' || ctx.sessions.subagentAddress(session.id))) {
      if (visited.has(session.id)) return undefined;
      visited.add(session.id);
      const parentId = ctx.sessions.subagentAddress(session.id)?.parentSessionId ?? session.parentId;
      if (!parentId) return undefined;
      session = byId[parentId];
    }
    return session?.id;
  };

  function readLibrarySession(): string | undefined {
    const { byId } = ctx.sessions.list.getSnapshot();
    const session = Object.values(byId).find(({ retainedBy }) => (retainedBy.mainView ?? 0) > 0);
    if (!session || session.origin === 'subagent' || ctx.sessions.subagentAddress(session.id)) return undefined;
    return session.id;
  }

  async function createWorkflowConversation(id: string) {
    const previousMain = readMainSession();
    const initialSessions = ctx.sessions.list.getSnapshot().byId;
    const previousWasBlank = previousMain ? initialSessions[previousMain]?.blank === true : false;
    const knownSessions = new Set(Object.keys(initialSessions));
    const prompt = translate('library.draftPrompt', { p0: id });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe: (() => void) | undefined;
    const created = new Promise<string>((resolve, reject) => {
      const finish = (value?: string, error?: Error) => {
        if (timer) clearTimeout(timer);
        unsubscribe?.();
        if (value) resolve(value);
        else reject(error ?? new Error(translate('library.sessionUnavailable')));
      };
      const check = () => {
        const { byId } = ctx.sessions.list.getSnapshot();
        const current = Object.values(byId).find(session =>
          session.origin !== 'subagent' && (session.retainedBy.mainView ?? 0) > 0 &&
          (!knownSessions.has(session.id) || (session.blank === true && (session.id !== previousMain || previousWasBlank))));
        if (current) finish(current.id);
      };
      unsubscribe = ctx.sessions.list.subscribe(check);
      timer = setTimeout(() => finish(undefined, new Error(translate('library.sessionUnavailable'))), 15_000);
      check();
    });
    ctx.uiWorkspace.startSession(undefined, {
      clearPreviousDraft: true, prompt, agentPreset: workflowPresetId,
    });
    const sessionId = await created;
    await stageWorkflowVersion(sessionId, id);
    ctx.uiWorkspace.openSession(sessionId);
  }

  registerWorkflowLibrary(ctx, () => ({
    sessionId: useSyncExternalStore(subscribeSessions, readLibrarySession),
    createWorkflowConversation,
  }));

  function RolePanel() {
    const sessionId = useSyncExternalStore(subscribeSessions, readMainSession);
    return <RolePage live={live} sessionId={sessionId} startCreator={() => ctx.uiWorkspace.startSession(undefined, {
      clearPreviousDraft: true, agentPreset: 'cordis',
    })} />;
  }

  function WorkflowBoardTab({ sessionId, useTabInfo, useResource }: BoardTabProps) {
    const { tab } = useTabInfo();
    const { value } = useResource(tab.contentId);
    if (!value || value.parentSessionId !== sessionId) return null;
    const openChild = (id: string) => {
      const address = ctx.sessions.subagentAddress(id) ?? { parentSessionId: sessionId, childSessionId: id, mode: 'continuable' };
      tab.actions.openResource(nativeChildAddress(address), { kind: 'subagentchat', preferNewPane: true });
    };
    return value.runId === opcBoardId
      ? <OpcBoard key={sessionId} live={live} sessionId={sessionId} openChild={openChild} />
      : <WorkflowPage liveStore={live} parentSessionId={value.parentSessionId}
        initialRunId={value.runId === workflowSessionBoardId ? undefined : value.runId} onOpenSession={openChild} />;
  }


  const handledActivations = new Map<string, string>();

  function WorkflowActivationListener({ sessionId }: { sessionId: string }) {
    const visible = useSyncExternalStore(subscribeCurrent, readVisibleConversation) === sessionId;
    useEffect(() => {
      if (!visible) return;
      const controller = new AbortController();
      const since = Date.now();
      const storageKey = `aceflow:opened-workflow:${sessionId}`;
      let handled = handledActivations.get(sessionId);
      try { handled ??= sessionStorage.getItem(storageKey) ?? undefined; } catch { /* In-memory fallback. */ }
      let timer: ReturnType<typeof setTimeout>;
      async function poll() {
        try {
          const activation = await requestWorkflowActivation(sessionId, controller.signal);
          if (controller.signal.aborted || readVisibleConversation() !== sessionId) return;
          if (activation && activation.id !== handled && (activation.active || Date.parse(activation.createdAt) >= since)) {
            const sessionBoard = workflowBoardAddress({ parentSessionId: sessionId, runId: workflowSessionBoardId });
            const runBoard = workflowBoardAddress({ parentSessionId: sessionId, runId: activation.id });
            const alreadyOpen = ctx.sidebarRight.openTabs.getSnapshot().some(({ sessionId: owner, contentId }) =>
              owner === sessionId && (contentId === sessionBoard || contentId === runBoard));
            if (!alreadyOpen) ctx.sidebarRight.openResource(runBoard);
            handled = activation.id;
            handledActivations.set(sessionId, handled);
            try { sessionStorage.setItem(storageKey, handled); } catch { /* In-memory fallback. */ }
          }
        } catch { /* Retry while this conversation is selected. */ }
        if (!controller.signal.aborted) timer = setTimeout(poll, 1500);
      }
      void poll();
      return () => { controller.abort(); clearTimeout(timer); };
    }, [sessionId, visible]);
    return null;
  }

  function HeaderActions({ sessionId, useSession, useSessions }: SessionHeaderProps) {
    const isAddressedChild = useSession(({ subagent }) => subagent != null);
    const isListedChild = useSessions(({ byId }) => byId[sessionId]?.origin === 'subagent');
    if (isAddressedChild || isListedChild) return null;
    return <div className="af-actions" style={{ flexShrink: 0 }}>
      <SessionRolePicker key={sessionId} sessionId={sessionId} />
      <WorkflowActivationListener key={sessionId} sessionId={sessionId} />
    </div>;
  }

  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: panelId }, localized(RolePanel)));
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: panelId, order: 20, label: () => translate('roles.title') }, () => <Bot size={17} />));
  ctx.effect(() => ctx.resources.register({
    protocol: boardProtocol,
    async *open(address, { signal }) {
      const value = readBoardResource(address);
      if (value && !signal.aborted) yield { ok: true, value };
    },
  }));
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: boardTabId,
    kind: boardProtocol,
    patterns: [`${boardAddressPrefix}**`],
    canOpen: (address) => readBoardResource(address) !== undefined,
    title: (address) => translate(readBoardResource(address)?.runId === opcBoardId ? 'tasks.title' : 'dashboard.title'),
    keepMounted: true,
  }));
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab', key: boardTabId,
  }, localized(WorkflowBoardTab))));
  registerBoardGuides(ctx, live, {
    opc: (parentSessionId) => workflowBoardAddress({ parentSessionId, runId: opcBoardId }),
    workflow: (parentSessionId) => workflowBoardAddress({ parentSessionId, runId: workflowSessionBoardId }),
  });
  ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
    name: 'conversation.session.header.actions', id: 'aceflow-session-actions', order: 0,
  }, localized(HeaderActions)));
  ctx.slots.inject('conversation.composer', () => ctx.slots.register({
    // Current DSH chains sort by priority. Older hosts use order.
    name: 'conversation.composer', priority: -20, order: -20, select: selectWorkflowReview,
  }, localized(WorkflowReviewAction)));
}
