import { roleCategoryName, translate, useCopy } from '../locale.js';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { CSSProperties } from 'react';
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import { Bot, Check, ChevronDown, Pencil, Search, Sparkles, Trash2 } from 'lucide-react';
import { findRoleCategory, ROLE_CATEGORIES } from '../../shared/role-categories.js';
import { errorMessage } from '../../shared/types.js';
import type { ManagementActions, Role, Snapshot } from '../../shared/types.js';
import { RoleEditorModal } from './role-editor-modal.js';
import { requestRole } from './api.js';
import { AvatarPicker } from './role-avatar.js';
import { RoleSelector } from './role-selector.js';
import type { WorkflowLiveStore } from '../workflow/workflow-live.js';
import { TaskSignal } from '../workflow/agent-progress.js';

export function RolePage({ sessionId, startCreator, live }: { sessionId?: string; startCreator(): void; live: WorkflowLiveStore }) {
  const [data, setData] = useState<Snapshot | null>(null);
  const [editingRoleId, setEditingRoleId] = useState<string>();
  const [creatingRole, setCreatingRole] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Role>();
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [load, setLoad] = useState(0);
  const boards = useSyncExternalStore(live.subscribe, live.opcBoards);
  const runs = useSyncExternalStore(live.subscribe, () => live.snapshot().runs);
  const assignments = useMemo(() => {
    const byRole = new Map<string, number>();
    const agents = [...boards.flatMap(board => board.tasks), ...runs.flatMap(run => run.agents)];
    for (const { roleId, status } of agents) {
      if (status === 'running') byRole.set(roleId, (byRole.get(roleId) ?? 0) + 1);
    }
    return byRole;
  }, [boards, runs]);
  useEffect(() => {
    const controller = new AbortController();
    requestRole('snapshot', undefined, controller.signal).then(setData).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    });
    return () => controller.abort();
  }, [load]);

  async function mutate<Action extends 'saveRole' | 'deleteRole'>(action: Action, input: ManagementActions[Action]['input']) {
    setBusy(true);
    setError('');
    try {
      setData(await requestRole(action, input));
      return true;
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
    return false;
  }

  async function createRole(role: ManagementActions['createRole']['input']['role']) {
    setBusy(true);
    setError('');
    try {
      await requestRole('createRole', { role, sessionId: sessionId ?? '' });
      setData(await requestRole('snapshot', undefined));
      setCreatingRole(false);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  const editRole = (role: Role) => { setEditingRoleId(role.id); setError(''); };
  const closeDelete = () => { if (!busy) { setDeleteTarget(undefined); setError(''); } };
  const { locale } = useCopy();
  const customLabels = new Set(data?.roles.flatMap(({ category, categoryId }) => category && !(findRoleCategory(categoryId) ?? findRoleCategory(category)) ? [category] : []) ?? []);
  const customCategories = [...customLabels].map((label) => ({ id: `custom:${label}`, label }))
    .sort((a, b) => a.label.localeCompare(b.label, locale));
  const categories = [...ROLE_CATEGORIES, ...customCategories];
  const categoryOptions = [
    { value: '', label: translate('common.all') },
    { value: 'uncategorized', label: translate('roles.uncategorized') },
    ...ROLE_CATEGORIES.map(({ id, label }) => ({ value: `category:${id}`, label: roleCategoryName(id, label) })),
    ...customCategories.map(({ id, label }) => ({ value: id, label })),
  ];
  const selectedCategory = categoryOptions.some(({ value }) => value === categoryFilter) ? categoryFilter : '';
  const query = search.trim().toLowerCase();
  const roles = data?.roles.filter((role) =>
    (!selectedCategory || (selectedCategory.startsWith('category:')
      ? (findRoleCategory(role.categoryId) ?? findRoleCategory(role.category))?.id === selectedCategory.slice('category:'.length)
      : selectedCategory.startsWith('custom:')
        ? !findRoleCategory(role.categoryId) && role.category === selectedCategory.slice('custom:'.length)
        : selectedCategory === 'uncategorized' && !role.category && !role.categoryId)) &&
    [role.name, role.description, roleCategoryName(role.categoryId, role.category)].some((value) => value?.toLowerCase().includes(query))
  ) ?? [];
  return <section className="af-page" aria-label={translate('roles.title')}>
    <div className="af-content">
      <header className="af-header">
        <div className="af-title"><h1>{translate('roles.title')}</h1></div>
        <div className="af-actions">
          <Button variant="outline" disabled={!data} onClick={() => { setError(''); setCreatingRole(true); }}>{translate('roles.createDirect')}</Button>
          <Button variant="outline" icon={<Sparkles size={16} />} disabled={!data} onClick={startCreator}>{translate('roles.create')}</Button>
        </div>
      </header>
      {error && !deleteTarget && <div className="af-alert" role="alert">{error}{!data && <Button size="sm" onClick={() => { setError(''); setLoad(load + 1); }}>{translate('common.retry')}</Button>}</div>}
      {!data && !error && <div className="af-empty" role="status">{translate('roles.loading')}</div>}
      {data && <>
        <div className="af-list-bar"><label className="af-search"><Search size={16} /><input aria-label={translate('roles.search')} placeholder={translate('roles.searchPlaceholder')} value={search} onChange={(e) => setSearch(e.target.value)} /></label>
          <div className="af-actions">
            <RoleSelector id="af-role-category" label={translate('roles.category')} value={selectedCategory} placeholder={translate('common.all')} emptyLabel={translate('roles.noCategories')}
              options={categoryOptions} onValueChange={setCategoryFilter} />
            <span>{translate('roles.count', { count: roles.length })}</span>
          </div>
        </div>
        {roles.length ? <ul className="af-card-grid">{roles.map((role, index) => {
          const active = assignments.get(role.id) ?? 0;
          const category = findRoleCategory(role.categoryId) ?? findRoleCategory(role.category);
          const palette = category ? ROLE_CATEGORIES.indexOf(category) % 5 : 0;
          return <li key={role.id} className="af-role-card" data-palette={palette} data-active={active > 0}
            style={{ '--af-role-delay': `${Math.min(index, 9) * 32}ms` } as CSSProperties}>
            <header className="af-role-card-header">
              <AvatarPicker disabled={busy} value={role.avatar} select={(avatar) => void mutate('saveRole', { ...role, avatar })} />
              <div className="af-role-copy"><strong>{role.name}</strong><span>{roleCategoryName(role.categoryId, role.category)}</span></div>
              {active > 0 && <span className="af-role-active" title={translate('roles.activeTasks', { p0: active })}>
                <TaskSignal status="running" label={false} /><span>{active}</span>
              </span>}
            </header>
            <>
              {role.description && <p>{role.description}</p>}
              {!!role.skills?.length && <ul className="af-role-skills" aria-label={translate('roles.skills')}>
                {role.skills.map(skill => <li key={skill}>{skill}</li>)}
              </ul>}
              {role.systemPrompt && <details className="af-role-brief">
                <summary><ChevronDown size={13} aria-hidden />{translate('roles.prompt')}</summary>
                <p>{role.systemPrompt}</p>
              </details>}
              <footer className="af-role-card-actions">
                <Button variant="outline" size="sm" icon={<Pencil size={14} />} onClick={() => editRole(role)}>{translate('common.edit')}</Button>
                <Button variant="toolbar" size="sm" icon={<Trash2 size={14} />} disabled={busy}
                  onClick={() => { setError(''); setDeleteTarget(role); }}>{translate('common.delete')}</Button>
              </footer>
            </>
          </li>;
        })}</ul> : <div className="af-empty"><Bot size={24} /><span>{query || selectedCategory ? translate('roles.noMatches') : translate('roles.empty')}</span></div>}
      </>}
      {creatingRole && <RoleEditorModal categories={categories} sessionId={sessionId} busy={busy} error={error}
        onSubmit={(draft) => { void createRole(draft); }}
        onClose={() => { if (!busy) { setCreatingRole(false); setError(''); } }} />}
      {editingRoleId && data?.roles.find(({ id }) => id === editingRoleId) && <RoleEditorModal
        initial={data.roles.find(({ id }) => id === editingRoleId)!} categories={categories} sessionId={sessionId} busy={busy} error={error}
        onSubmit={(draft) => { void mutate('saveRole', draft).then((saved) => { if (saved) setEditingRoleId(undefined); }); }}
        onClose={() => { if (!busy) { setEditingRoleId(undefined); setError(''); } }} />}
      {deleteTarget && <Modal open title={translate('roles.delete')} description={translate('roles.deleteConsequence')}
        closeLabel={translate('common.close')} onClose={closeDelete} footer={<>
          <Button variant="outline" disabled={busy} data-modal-autofocus onClick={closeDelete}>{translate('common.cancel')}</Button>
          <Button variant="outline" className="af-role-delete-action" disabled={busy} onClick={() => {
            void mutate('deleteRole', { id: deleteTarget.id }).then((deleted) => { if (deleted) setDeleteTarget(undefined); });
          }}>{translate(busy ? 'roles.deleting' : 'roles.delete')}</Button>
        </>}>
        <strong>{deleteTarget.name}</strong>
        {error && <div className="af-alert" role="alert">{error}</div>}
      </Modal>}
    </div>
  </section>;
}
