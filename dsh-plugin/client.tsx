import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ComponentType } from 'react';
import { Button } from '@deepseek-ai/dsh-client-ui-primitives';
import { Bot, Check, Pencil, RefreshCw, Search, Sparkles, Trash2 } from 'lucide-react';
import { ConfirmModal } from '../src/components/ui/confirm-modal.js';
import css from './management.css';
import { Combobox } from './combobox.js';
import { AvatarPicker, RoleAvatar } from './role-avatar.js';
import { RoleSelector } from './role-selector.js';
import { errorMessage } from './types.js';
import type { ManagementActions, Role, RoleDraft, Snapshot } from './types.js';
import { findRoleCategory, ROLE_CATEGORIES, roleCategoryLabel } from './role-categories.js';
import { WorkflowPage } from './workflow-page.js';
import { WorkflowReviewAction } from './workflow-review.js';
import { registerComposerModelPicker } from './composer-model-picker.js';
import { registerAceHarnessTheme } from './theme.js';
import { registerWorkflowLineage } from './workflow-lineage.js';
import { registerWorkflowChatSummary } from './workflow-chat-summary.js';
import { registerWorkflowLibrary, stageWorkflowVersion } from './workflow-library-view.js';
import { registerWorkflowDashboard } from './workflow-dashboard.js';
import type { WorkflowRunSummary } from './workflow-dashboard.js';
import { registerOnboarding } from './onboarding-client.js';

const panelId = 'aceflow-agents';
const boardTabId = 'dsh-plugin-aceflow/workflow-board';
const boardProtocol = 'aceflow-board';
const boardAddressPrefix = `dsh-resource://${boardProtocol}/session/`;
const boardTitle = '工作流状态图';
const blank: RoleDraft = { name: '', description: '', systemPrompt: '' };

async function request<Action extends keyof ManagementActions>(
  action: Action, input: ManagementActions[Action]['input'], signal?: AbortSignal,
): Promise<ManagementActions[Action]['result']> {
  const response = await fetch('/aceflow/management', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, input }), signal,
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || '操作失败');
  return value;
}

function RoleInlineEditor({ initial, categories, submit, cancel, busy, sessionId }: {
  initial: Role;
  categories: Array<{ id: string; label: string }>;
  submit(role: RoleDraft): void; cancel(): void; busy: boolean; sessionId?: string;
}) {
  const [draft, setDraft] = useState(initial);
  const [skills, setSkills] = useState<ManagementActions['discoverSkills']['result']>([]);
  const [skillError, setSkillError] = useState('');
  const update = <Key extends keyof RoleDraft,>(name: Key, value: RoleDraft[Key]) =>
    setDraft((current) => ({ ...current, [name]: value }));
  const selectedSkills = draft.skills ?? [];
  const categoryValue = findRoleCategory(draft.categoryId)?.id ?? (draft.category ? 'custom' : '');
  const availableSkills = sessionId ? skills : [];
  const skillOptions = [
    ...availableSkills.map(({ name, description }) => ({ value: name, label: name, description })),
    ...selectedSkills.filter((name) => !availableSkills.some((skill) => skill.name === name)).map((name) => ({ value: name, label: name })),
  ];

  useEffect(() => {
    setSkills([]);
    setSkillError('');
    if (!sessionId) return;
    const controller = new AbortController();
    request('discoverSkills', { sessionId }, controller.signal).then((items) => {
      if (!controller.signal.aborted) setSkills(items.filter((item) => item.modelInvocable));
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setSkillError(errorMessage(failure));
    });
    return () => controller.abort();
  }, [sessionId]);

  return <form className="af-role-editor" onSubmit={(event) => { event.preventDefault(); if (!busy) submit(draft); }}>
    <div className="af-form-grid">
      <label className="af-field">角色名称<input required maxLength={100} value={draft.name} onChange={(e) => update('name', e.target.value)} /></label>
      <label className="af-field">分类<RoleSelector id="af-agent-category" label="分类" value={categoryValue} placeholder="未分类"
        options={[{ value: '', label: '未分类' }, ...categories.map(({ id, label }) => ({ value: id, label })), { value: 'custom', label: '自定义分类' }]}
        onValueChange={(value) => {
          const category = findRoleCategory(value);
          const selected = categories.find((candidate) => candidate.id === value);
          if (category) setDraft((current) => ({ ...current, categoryId: category.id, category: category.label }));
          else if (selected) setDraft((current) => ({ ...current, categoryId: undefined, category: selected.label }));
          else if (!value) setDraft((current) => ({ ...current, categoryId: undefined, category: undefined }));
          else setDraft((current) => ({ ...current, categoryId: undefined }));
        }} />
        {categoryValue === 'custom' && <input maxLength={100} aria-label="自定义分类名称" value={draft.category ?? ''}
          onChange={(e) => update('category', e.target.value)} placeholder="输入分类名称" />}
      </label>
    </div>
    <label className="af-field">角色说明<input maxLength={400} value={draft.description} onChange={(e) => update('description', e.target.value)} placeholder="选填" /></label>
    <div className="af-field">
      <label htmlFor="af-agent-skill">技能</label>
      <RoleSelector id="af-agent-skill" label="技能" value="" placeholder="添加技能" disabled={!sessionId && !selectedSkills.length}
        options={skillOptions} values={selectedSkills} emptyLabel="没有匹配的技能"
        onValueChange={() => {}} onValuesChange={(names) => update('skills', names)} />
      {(skillError || !sessionId) && <span className="af-model-meta">{skillError || '打开 DSH 主会话后可选用该工作区的技能'}</span>}
    </div>
    <label className="af-field">角色提示词<textarea rows={6} maxLength={30000} value={draft.systemPrompt} onChange={(e) => update('systemPrompt', e.target.value)} placeholder="选填" /></label>
    <div className="af-actions"><Button variant="outline" size="sm" onClick={cancel}>取消</Button>
      <Button variant="outline" type="submit" size="sm" icon={<Check size={14} />} disabled={busy}>保存</Button></div>
  </form>;
}

function ManagementPage({ sessionId, startCreator }: { sessionId?: string; startCreator(): void }) {
  const [data, setData] = useState<Snapshot | null>(null);
  const [editingRoleId, setEditingRoleId] = useState<string>();
  const [deleteTarget, setDeleteTarget] = useState<Role>();
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [load, setLoad] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    request('snapshot', undefined, controller.signal).then(setData).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    });
    return () => controller.abort();
  }, [load]);

  async function mutate<Action extends 'saveRole' | 'deleteRole'>(action: Action, input: ManagementActions[Action]['input']) {
    setBusy(true);
    setError('');
    try {
      setData(await request(action, input));
      return true;
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
    return false;
  }

  const editRole = (role: Role) => { setEditingRoleId(role.id); setError(''); };
  const customLabels = new Set(data?.roles.flatMap(({ category, categoryId }) => category && !findRoleCategory(categoryId) ? [category] : []) ?? []);
  const customCategories = [...customLabels].map((label) => ({ id: `custom:${label}`, label }))
    .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));
  const categories = [...ROLE_CATEGORIES, ...customCategories];
  const categoryOptions = [
    { value: '', label: '全部' },
    { value: 'uncategorized', label: '未分类' },
    ...ROLE_CATEGORIES.map(({ id, label }) => ({ value: `category:${id}`, label })),
    ...customCategories.map(({ id, label }) => ({ value: id, label })),
  ];
  const selectedCategory = categoryOptions.some(({ value }) => value === categoryFilter) ? categoryFilter : '';
  const query = search.trim().toLowerCase();
  const roles = data?.roles.filter((role) =>
    (!selectedCategory || (selectedCategory.startsWith('category:')
      ? role.categoryId === selectedCategory.slice('category:'.length)
      : selectedCategory.startsWith('custom:')
        ? !findRoleCategory(role.categoryId) && role.category === selectedCategory.slice('custom:'.length)
        : selectedCategory === 'uncategorized' && !role.category && !role.categoryId)) &&
    [role.name, role.description, roleCategoryLabel(role.categoryId, role.category)].some((value) => value?.toLowerCase().includes(query))
  ) ?? [];
  return <section className="af-page" aria-label="角色">
    <div className="af-content">
      <header className="af-header">
        <div className="af-title"><h1>角色</h1></div>
        <Button variant="outline" icon={<Sparkles size={16} />} disabled={!data} onClick={startCreator}>用 Creator 创建</Button>
      </header>
      {error && <div className="af-alert" role="alert">{error}{!data && <Button size="sm" onClick={() => { setError(''); setLoad(load + 1); }}>重试</Button>}</div>}
      {!data && !error && <div className="af-empty" role="status">正在读取角色…</div>}
      {data && <>
        <div className="af-list-bar"><label className="af-search"><Search size={16} /><input aria-label="搜索角色" placeholder="搜索名称、说明或分类" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
          <div className="af-actions">
            <RoleSelector id="af-role-category" label="分类" value={selectedCategory} placeholder="全部" emptyLabel="没有匹配的分类"
              options={categoryOptions} onValueChange={setCategoryFilter} />
            <span>{roles.length} 个角色</span>
          </div>
        </div>
        {roles.length ? <ul className="af-card-grid">{roles.map((role) =>
          <li key={role.id} className="af-role-card">
            <header className="af-role-card-header">
              <AvatarPicker compact value={role.avatar} select={(avatar) => void mutate('saveRole', { ...role, avatar })} />
              <div className="af-role-copy"><strong>{role.name}</strong><span>{roleCategoryLabel(role.categoryId, role.category)}</span></div>
            </header>
            {editingRoleId === role.id ? <RoleInlineEditor initial={role} categories={categories}
              submit={(draft) => { void mutate('saveRole', draft).then((saved) => { if (saved) setEditingRoleId(undefined); }); }}
              cancel={() => setEditingRoleId(undefined)} busy={busy} sessionId={sessionId} /> : <>
              {role.description && <p>{role.description}</p>}
              <footer className="af-role-card-actions">
                <Button variant="outline" size="sm" icon={<Pencil size={14} />} onClick={() => editRole(role)}>编辑</Button>
                <Button variant="toolbar" size="sm" icon={<Trash2 size={14} />} onClick={() => setDeleteTarget(role)}>删除</Button>
              </footer>
            </>}
          </li>
        )}</ul> : <div className="af-empty"><Bot size={24} /><span>{query || selectedCategory ? '没有匹配的角色' : '暂无角色'}</span></div>}
      </>}
      {deleteTarget && <ConfirmModal open variant="delete" title="删除角色" objectName={deleteTarget.name}
        consequence="删除后，此角色将从角色选择器中移除。" confirmLabel="删除角色" cancelLabel="取消" loading={busy}
        onOpenChange={(open) => { if (!open && !busy) setDeleteTarget(undefined); }}
        onConfirm={async () => { if (await mutate('deleteRole', { id: deleteTarget.id })) setDeleteTarget(undefined); }} />}
    </div>
  </section>;
}

type SessionRow = { id: string; title?: string; displayTitle?: string; origin?: 'subagent'; parentId?: string; retainedBy: { mainView?: number } };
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
  if (!response.ok) throw new Error(value.error || '读取工作流启动状态失败');
  return value;
}

function SessionRolePicker({ sessionId }: { sessionId: string }) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [roleId, setRoleId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      request('snapshot', undefined, controller.signal), request('sessionRole', { sessionId }, controller.signal),
    ]).then(([catalog, selected]) => {
      if (controller.signal.aborted) return;
      setSnapshot(catalog);
      setRoleId(selected.id ?? '');
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    });
    return () => controller.abort();
  }, [sessionId, revision]);

  async function select(id: string) {
    if (pending.current || id === roleId) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const selected = await request('selectSessionRole', { sessionId, id });
      setRoleId(selected.id ?? '');
    } catch (failure) { setError(errorMessage(failure)); }
    finally { pending.current = false; setBusy(false); }
  }

  const roles = snapshot?.roles ?? [];
  const options = [{ id: '', name: '默认角色', icon: <Bot size={15} /> }, ...roles.map((role) => {
    return {
      id: role.id, name: role.name,
      icon: <span style={{ display: 'grid', width: 18, height: 18, placeContent: 'center' }}>
        <span style={{ transform: 'scale(.56)' }}><RoleAvatar id={role.avatar} /></span>
      </span>,
      detail: role.category,
    };
  })];
  return <div className="af-actions" style={{ flexShrink: 0, maxWidth: 240 }}>
    {error && !snapshot ? <Button variant="toolbar" size="sm" icon={<RefreshCw size={14} />} title={error} onClick={() => {
      setError('');
      setRevision((value) => value + 1);
    }}>重试角色</Button> : <Combobox id={`af-session-role-${sessionId}`} label="主 Agent 角色" value={roleId}
      placeholder="选择角色" options={options} select={(id) => void select(id)} disabled={!snapshot || busy} />}
    {error && snapshot && <span className="af-alert" role="alert" title={error}>{error}</span>}
  </div>;
}

export const inject = ['slots', 'sessions', 'resources', 'sidebarRight', 'sidebarRightTabs', 'uiWorkspace', 'layout'];

export function apply(ctx: Pick<Parameters<typeof registerComposerModelPicker>[0], 'inject'> &
  Pick<Parameters<typeof registerOnboarding>[0], 'get'> &
  Pick<Parameters<typeof registerAceHarnessTheme>[0], 'inject'> & {
  effect(apply: () => () => void): unknown;
  layout: { selectPanel(id: string | null): void };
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
    startSession(target?: string, options?: { clearPreviousDraft?: boolean; agentPreset?: string }): void;
  };
  resources: {
    register(provider: {
      protocol: string;
      open(address: string, context: { signal: AbortSignal }): AsyncIterable<{ ok: true; value: BoardResource }>;
    }): () => void;
  };
  sidebarRight: {
    mounted: { getSnapshot(): string | undefined; subscribe(listener: () => void): () => void };
    openResource(address: string, options?: SidebarOpenOptions): void;
  };
  sidebarRightTabs: {
    register(definition: {
      id: string; kind: string; patterns: string[]; canOpen(address: string): boolean;
      title(address: string): string; keepMounted?: boolean;
    }): () => void;
  };
  slots: {
    inject(name: string, register: () => unknown): () => void;
    register<Props>(slot: Record<string, unknown>, component: ComponentType<Props>): unknown;
  };
}) {
  registerComposerModelPicker(ctx);
  registerAceHarnessTheme(ctx);
  registerWorkflowLineage(ctx);
  let pendingDashboardRun: BoardResource | undefined;
  const openPendingDashboardRun = () => {
    const pending = pendingDashboardRun;
    if (!pending || ctx.sidebarRight.mounted.getSnapshot() !== pending.parentSessionId) return;
    pendingDashboardRun = undefined;
    ctx.sidebarRight.openResource(workflowBoardAddress(pending));
  };
  ctx.effect(() => ctx.sidebarRight.mounted.subscribe(openPendingDashboardRun));
  registerWorkflowDashboard(ctx, {
    openRun: (run) => {
      pendingDashboardRun = { parentSessionId: run.parentSessionId, runId: run.id };
      ctx.layout.selectPanel(null);
      ctx.uiWorkspace.openSession(run.parentSessionId);
      openPendingDashboardRun();
    },
    openAgent: (parentSessionId, childSessionId) => {
      ctx.layout.selectPanel(null);
      const address = ctx.sessions.subagentAddress(childSessionId) ?? { parentSessionId, childSessionId, mode: 'unknown' };
      ctx.uiWorkspace.openSession(address);
    },
  });
  registerOnboarding(ctx);
  registerWorkflowChatSummary(ctx, {
    openBoard: (parentSessionId, runId) => ctx.sidebarRight.openResource(workflowBoardAddress({ parentSessionId, runId })),
    openChild: (parentSessionId, childSessionId) => {
      const address = ctx.sessions.subagentAddress(childSessionId) ?? { parentSessionId, childSessionId, mode: 'unknown' };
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

  async function bringWorkflowIntoConversation(sessionId: string, id: string) {
    const prompt = await stageWorkflowVersion(sessionId, id);
    if (readLibrarySession() !== sessionId) throw new Error('当前对话已切换，请重新选择');
    const binding = ctx.sessions.binding(sessionId);
    const conversation = ctx.get('conversation');
    if (!binding || !conversation) throw new Error('当前对话尚未就绪，请重新打开后再试');
    const result = conversation.input.requestDraftInitialization(binding, { prompt, whenDraftExists: 'append' });
    if (result !== 'applied') throw new Error('当前对话暂时无法写入草稿，请稍后重试');
    ctx.uiWorkspace.openSession(sessionId);
  }

  registerWorkflowLibrary(ctx, () => ({
    sessionId: useSyncExternalStore(subscribeSessions, readLibrarySession),
    bringIntoConversation: bringWorkflowIntoConversation,
  }));

  function RolePanel() {
    const sessionId = useSyncExternalStore(subscribeSessions, readMainSession);
    return <ManagementPage sessionId={sessionId} startCreator={() => ctx.uiWorkspace.startSession(undefined, {
      clearPreviousDraft: false, agentPreset: 'cordis',
    })} />;
  }

  function WorkflowBoardTab({ sessionId, useTabInfo, useResource }: BoardTabProps) {
    const { tab } = useTabInfo();
    const { value } = useResource(tab.contentId);
    if (!value || value.parentSessionId !== sessionId) return null;
    return <WorkflowPage parentSessionId={value.parentSessionId} initialRunId={value.runId} onOpenSession={(id) => {
        const address = ctx.sessions.subagentAddress(id) ?? { parentSessionId: sessionId, childSessionId: id, mode: 'unknown' };
        tab.actions.openResource(nativeChildAddress(address), { kind: 'subagentchat', preferNewPane: true });
      }} />;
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
            ctx.sidebarRight.openResource(workflowBoardAddress({ parentSessionId: sessionId, runId: activation.id }));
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

  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: panelId }, RolePanel));
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: panelId, order: 20, label: '角色' }, () => <Bot size={17} />));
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
    title: () => boardTitle,
    keepMounted: true,
  }));
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab', key: boardTabId,
  }, WorkflowBoardTab)));
  ctx.slots.inject('conversation.session.header.actions', () => ctx.slots.register({
    name: 'conversation.session.header.actions', id: 'aceflow-session-actions', order: 0,
  }, HeaderActions));
  ctx.slots.inject('conversation.plan-review.actions', () => ctx.slots.register({
    name: 'conversation.plan-review.actions', id: 'aceflow-edit-workflow-assignments', order: 20,
  }, WorkflowReviewAction));
}
