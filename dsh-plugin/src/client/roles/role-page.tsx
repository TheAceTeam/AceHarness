import { roleCategoryName, translate, useCopy } from '../locale.js';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { CSSProperties } from 'react';
import { Button } from '@deepseek-ai/dsh-client-ui-primitives';
import { Bot, Check, ChevronDown, Pencil, Search, Sparkles, Trash2 } from 'lucide-react';
import { ConfirmModal } from '@/components/ui/confirm-modal.js';
import { findRoleCategory, ROLE_CATEGORIES } from '../../shared/role-categories.js';
import { errorMessage } from '../../shared/types.js';
import type { ManagementActions, Role, RoleDraft, Snapshot } from '../../shared/types.js';
import { requestRole } from './api.js';
import { AvatarPicker } from './role-avatar.js';
import { RoleSelector } from './role-selector.js';
import type { WorkflowLiveStore } from '../workflow/workflow-live.js';
import { TaskSignal } from '../workflow/agent-progress.js';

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
  const categoryValue = (findRoleCategory(draft.categoryId) ?? findRoleCategory(draft.category))?.id ?? (draft.category ? 'custom' : '');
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
    requestRole('discoverSkills', { sessionId }, controller.signal).then((items) => {
      if (!controller.signal.aborted) setSkills(items.filter((item) => item.modelInvocable));
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setSkillError(errorMessage(failure));
    });
    return () => controller.abort();
  }, [sessionId]);

  return <form className="af-role-editor" onSubmit={(event) => { event.preventDefault(); if (!busy) submit(draft); }}>
    <div className="af-form-grid">
      <label className="af-field">{translate('roles.name')}<input required maxLength={100} value={draft.name} onChange={(e) => update('name', e.target.value)} /></label>
      <label className="af-field">{translate('roles.category')}<RoleSelector id="af-agent-category" label={translate('roles.category')} value={categoryValue} placeholder={translate('roles.uncategorized')}
        options={[{ value: '', label: translate('roles.uncategorized') }, ...categories.map(({ id, label }) => ({ value: id, label: roleCategoryName(id, label) })), { value: 'custom', label: translate('roles.customCategory') }]}
        onValueChange={(value) => {
          const category = findRoleCategory(value);
          const selected = categories.find((candidate) => candidate.id === value);
          if (category) setDraft((current) => ({ ...current, categoryId: category.id, category: category.label }));
          else if (selected) setDraft((current) => ({ ...current, categoryId: undefined, category: selected.label }));
          else if (!value) setDraft((current) => ({ ...current, categoryId: undefined, category: undefined }));
          else setDraft((current) => ({ ...current, categoryId: undefined }));
        }} />
        {categoryValue === 'custom' && <input maxLength={100} aria-label={translate('roles.customCategoryName')} value={draft.category ?? ''}
          onChange={(e) => update('category', e.target.value)} placeholder={translate('roles.enterCategory')} />}
      </label>
    </div>
    <label className="af-field">{translate('roles.description')}<input maxLength={400} value={draft.description} onChange={(e) => update('description', e.target.value)} placeholder={translate('common.optional')} /></label>
    <div className="af-field">
      <label htmlFor="af-agent-skill">{translate('roles.skills')}</label>
      <RoleSelector id="af-agent-skill" label={translate('roles.skills')} value="" placeholder={translate('roles.addSkills')} disabled={!sessionId && !selectedSkills.length}
        options={skillOptions} values={selectedSkills} emptyLabel={translate('roles.noSkills')}
        onValueChange={() => {}} onValuesChange={(names) => update('skills', names)} />
      {(skillError || !sessionId) && <span className="af-model-meta">{skillError || translate('roles.skillsHint')}</span>}
    </div>
    <label className="af-field">{translate('roles.prompt')}<textarea rows={6} maxLength={30000} value={draft.systemPrompt} onChange={(e) => update('systemPrompt', e.target.value)} placeholder={translate('common.optional')} /></label>
    <div className="af-actions"><Button variant="outline" size="sm" onClick={cancel}>{translate('common.cancel')}</Button>
      <Button variant="outline" type="submit" size="sm" icon={<Check size={14} />} disabled={busy}>{translate('common.save')}</Button></div>
  </form>;
}

export function RolePage({ sessionId, startCreator, live }: { sessionId?: string; startCreator(): void; live: WorkflowLiveStore }) {
  const [data, setData] = useState<Snapshot | null>(null);
  const [editingRoleId, setEditingRoleId] = useState<string>();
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

  const editRole = (role: Role) => { setEditingRoleId(role.id); setError(''); };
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
        <Button variant="outline" icon={<Sparkles size={16} />} disabled={!data} onClick={startCreator}>{translate('roles.create')}</Button>
      </header>
      {error && <div className="af-alert" role="alert">{error}{!data && <Button size="sm" onClick={() => { setError(''); setLoad(load + 1); }}>{translate('common.retry')}</Button>}</div>}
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
          return <li key={role.id} className="af-role-card" data-palette={palette} data-active={active > 0} data-editing={editingRoleId === role.id}
            style={{ '--af-role-delay': `${Math.min(index, 9) * 32}ms` } as CSSProperties}>
            <header className="af-role-card-header">
              <AvatarPicker compact value={role.avatar} select={(avatar) => void mutate('saveRole', { ...role, avatar })} />
              <div className="af-role-copy"><strong>{role.name}</strong><span>{roleCategoryName(role.categoryId, role.category)}</span></div>
              {active > 0 && <span className="af-role-active" title={translate('roles.activeTasks', { p0: active })}>
                <TaskSignal status="running" label={false} /><span>{active}</span>
              </span>}
            </header>
            {editingRoleId === role.id ? <RoleInlineEditor initial={role} categories={categories}
              submit={(draft) => { void mutate('saveRole', draft).then((saved) => { if (saved) setEditingRoleId(undefined); }); }}
              cancel={() => setEditingRoleId(undefined)} busy={busy} sessionId={sessionId} /> : <>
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
                <Button variant="toolbar" size="sm" icon={<Trash2 size={14} />} onClick={() => setDeleteTarget(role)}>{translate('common.delete')}</Button>
              </footer>
            </>}
          </li>;
        })}</ul> : <div className="af-empty"><Bot size={24} /><span>{query || selectedCategory ? translate('roles.noMatches') : translate('roles.empty')}</span></div>}
      </>}
      {deleteTarget && <ConfirmModal open variant="delete" title={translate('roles.delete')} objectName={deleteTarget.name}
        consequence={translate('roles.deleteConsequence')} confirmLabel={translate('roles.delete')} cancelLabel={translate('common.cancel')}
        loading={busy} loadingLabel={translate('roles.deleting')}
        onOpenChange={(open) => { if (!open && !busy) setDeleteTarget(undefined); }}
        onConfirm={async () => { if (await mutate('deleteRole', { id: deleteTarget.id })) setDeleteTarget(undefined); }} />}
    </div>
  </section>;
}
