import { localized, translate, useCopy } from '../locale.js';
import { useEffect, useMemo, useState, type ComponentType } from 'react';
import { Button, Modal, SegmentedTabs } from '@deepseek-ai/dsh-client-ui-primitives';
import { ArrowUpRight, Check, ChevronRight, CircleAlert, Copy, Download, GitBranch, Pencil, Plus, RefreshCw, Search, Workflow } from 'lucide-react';
import graphCss from 'reactflow/dist/style.css';
import aceDiagramCss from './ace-diagram.css';
import css from './workflow-library.css';
import { WorkflowGraph } from './workflow-graph.js';
import { WorkflowPreview, type WorkflowPreviewMode } from './workflow-preview.js';
import type { WorkflowEditorPreview, WorkflowLibraryDetail, WorkflowLibraryItem, WorkflowSource } from '../../shared/workflow-types.js';
import { errorMessage, type Role, type RoleDraft } from '../../shared/types.js';
import { ROLE_CATEGORIES } from '../../shared/role-categories.js';
import { requestRole } from '../roles/api.js';
import { RoleEditorModal } from '../roles/role-editor-modal.js';
import { RoleSelector } from '../roles/role-selector.js';
import { LangxEditor } from './langx-editor.js';

type Actions = {
  list: { input: undefined; result: WorkflowLibraryItem[] };
  get: { input: { id: string }; result: WorkflowLibraryDetail };
  stage: { input: { id: string; sessionId: string }; result: { id: string } };
  example: { input: undefined; result: WorkflowSource };
  preview: { input: WorkflowSource & { sessionId: string }; result: WorkflowEditorPreview };
  create: { input: WorkflowSource & { sessionId: string }; result: { item: WorkflowLibraryItem; duplicate: boolean } };
  update: { input: WorkflowSource & { id: string; expectedDigest: string; sessionId: string }; result: { item: WorkflowLibraryItem; duplicate: boolean } };
  bindRole: { input: WorkflowSource & { reference: string; roleId: string; sessionId: string }; result: string };
  createRole: { input: { config: RoleDraft; sessionId: string }; result: Role };
};

type WorkflowSourceLanguage = 'langx' | 'yaml';

async function request<Action extends keyof Actions>(action: Action, input: Actions[Action]['input'], signal?: AbortSignal): Promise<Actions[Action]['result']> {
  const response = await fetch('/aceflow/library', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, input }), signal,
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || translate('library.loadError'));
  return value;
}

function downloadSource({ source, sourceLanguage, definition }: WorkflowLibraryDetail) {
  const isLangX = sourceLanguage === 'langx';
  const type = isLangX ? 'text/markdown;charset=utf-8' : 'application/yaml;charset=utf-8';
  const url = URL.createObjectURL(new Blob([source], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${definition.id}.${isLangX ? 'lx' : 'yaml'}`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function DefinitionPreview({ detail }: { detail: WorkflowLibraryDetail }) {
  const [selection, setSelection] = useState<{ stateId: string; stepId?: string }>();
  const state = selection && detail.definition.states[selection.stateId];
  const step = state?.steps.find(({ id }) => id === selection?.stepId);
  const roles: Role[] = [];
  return <>
    <WorkflowGraph definition={detail.definition} roles={roles} select={(stateId, stepId) => setSelection({ stateId, stepId })} />
    {state && <div className="afl-selection">
      <strong>{state.id}{step && ` / ${step.id}`}</strong>
      {(step || state.approval) && <p>{step?.task ?? state.approval}</p>}
    </div>}
  </>;
}

function WorkflowEditorModal({ open, target, sessionId, roles, createdRole, onClose, onSaved, onCreateRole }: {
  open: boolean;
  target?: { id?: string; digest?: string; source: string; sourceLanguage: WorkflowSourceLanguage };
  sessionId?: string;
  roles: Role[];
  createdRole?: { reference: string; roleId: string };
  onClose(): void;
  onSaved(item: WorkflowLibraryItem): void;
  onCreateRole(reference: string): void;
}) {
  const [source, setSource] = useState('');
  const [language, setLanguage] = useState<WorkflowSourceLanguage>('langx');
  const [previewMode, setPreviewMode] = useState<WorkflowPreviewMode>('graph');
  const [preview, setPreview] = useState<WorkflowEditorPreview>();
  const [error, setError] = useState('');
  const [roleChoices, setRoleChoices] = useState<Record<string, string>>({});
  const [previewBusy, setPreviewBusy] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setSource(target?.source ?? '');
    setLanguage(target?.sourceLanguage ?? 'langx');
    setPreview(undefined);
    setError('');
    setRoleChoices({});
  }, [target?.id, target?.source, target?.sourceLanguage]);

  useEffect(() => {
    if (!createdRole) return;
    setRoleChoices(current => ({ ...current, [createdRole.reference]: createdRole.roleId }));
  }, [createdRole]);

  function commitPreview(result: WorkflowEditorPreview) {
    setSource(result.source);
    setPreview(result);
    setRoleChoices(current => Object.fromEntries(result.roleReferences.map(role => [
      role.sourceReference, current[role.sourceReference] || (role.missing ? '' : role.roleId),
    ])));
  }

  async function previewSource(nextSource = source, nextLanguage = language, commit = true): Promise<WorkflowEditorPreview | undefined> {
    setPreviewBusy(true);
    setError('');
    try {
      const result = await request('preview', { source: nextSource, sourceLanguage: nextLanguage, sessionId: sessionId ?? '' });
      if (commit) commitPreview(result);
      return result;
    } catch (failure) {
      setError(errorMessage(failure));
      return undefined;
    } finally { setPreviewBusy(false); }
  }

  async function selectLanguage(next: WorkflowSourceLanguage) {
    if (next === language) return;
    const currentPreview = preview ?? await previewSource(source, language, false);
    if (!currentPreview) return;
    const converted = next === 'yaml' ? currentPreview.compiledSource : currentPreview.canonicalLangxSource;
    if (!converted) {
      setError(next === 'langx' ? translate('library.langxNotAvailable') : translate('library.yamlNotAvailable'));
      commitPreview(currentPreview);
      return;
    }
    const convertedPreview = await previewSource(converted, next, false);
    if (!convertedPreview) return;
    commitPreview(convertedPreview);
    setLanguage(next);
  }

  async function bindRole(reference: string) {
    const roleId = roleChoices[reference];
    if (!roleId) return;
    setError('');
    try {
      const updated = await request('bindRole', { source, sourceLanguage: language, reference, roleId, sessionId: sessionId ?? '' });
      setSource(updated);
      await previewSource(updated, language);
    } catch (failure) { setError(errorMessage(failure)); }
  }

  async function save() {
    if (!source.trim() || previewBusy) return;
    setSaving(true);
    setError('');
    try {
      const latest = await previewSource(source, language, false);
      if (!latest) return;
      commitPreview(latest);
      if (latest.roleReferences.some(role => role.missing)) {
        setError(translate('library.missingRolesHint'));
        return;
      }
      const input = { source: latest.source, sourceLanguage: language, sessionId: sessionId ?? '' };
      const result = target?.id && target.digest
        ? await request('update', { ...input, id: target.id, expectedDigest: target.digest })
        : await request('create', input);
      onSaved(result.item);
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setSaving(false); }
  }

  const missingRoles = preview?.roleReferences.filter(role => role.missing) ?? [];
  const roleOptions = roles.map(role => ({ id: role.id, name: role.name }));

  return <Modal open={open} title={target?.id ? translate('library.editWorkflow') : translate('library.newWorkflow')}
    closeLabel={translate('common.close')} onClose={() => { if (!saving && !previewBusy) onClose(); }}
    className="afl-workflow-editor-modal" contentClassName="afl-workflow-editor-content">
    <div className="afl-editor-toolbar">
      <SegmentedTabs<WorkflowSourceLanguage> value={language} onChange={value => void selectLanguage(value)} size="sm"
        label={translate('library.sourceLanguage')} items={[
          { value: 'langx', label: 'LangX', id: 'afl-editor-langx-tab', panelId: 'afl-editor-source' },
          { value: 'yaml', label: 'YAML', id: 'afl-editor-yaml-tab', panelId: 'afl-editor-source' },
        ]} />
    </div>
    <label className="afl-editor-field">
      <span>{translate('library.source')}</span>
      {language === 'langx'
        ? <LangxEditor value={source} ariaLabel={translate('library.source')} onChange={next => { setSource(next); setPreview(undefined); setError(''); }} />
        : <textarea id="afl-editor-source" aria-label={translate('library.source')} spellCheck={false}
          value={source} onChange={event => { setSource(event.target.value); setPreview(undefined); setError(''); }}
          maxLength={150_000} placeholder={translate('library.sourcePlaceholder')} />}
    </label>
    {error && <div className="afl-notice" data-error role="alert"><CircleAlert size={15} aria-hidden />{error}</div>}
    {preview && <>
      <div className="afl-editor-result" role="status"><Check size={15} aria-hidden />{translate('library.sourceValid', {
        states: Object.keys(preview.definition.states).length,
        tasks: Object.values(preview.definition.states).reduce((sum, state) => sum + state.steps.length, 0),
      })}</div>
      {missingRoles.length > 0 && <section className="afl-editor-roles" aria-label={translate('library.missingRoles')}>
        <h3>{translate('library.missingRoles')}</h3>
        <p>{translate('library.missingRolesHint')}</p>
        {missingRoles.map(role => <div className="afl-editor-role-row" key={role.sourceReference}>
          <code title={role.roleId}>{role.roleId}</code>
          <RoleSelector id={`afl-bind-role-${role.sourceReference}`} label={translate('library.bindRole')}
            value={roleChoices[role.sourceReference] ?? ''} placeholder={translate('library.bindRole')}
            options={roleOptions.map(option => ({ value: option.id, label: option.name }))}
            emptyLabel={translate('library.noSavedRoles')} onValueChange={value => setRoleChoices(current => {
              const next = { ...current };
              if (value) next[role.sourceReference] = value;
              else delete next[role.sourceReference];
              return next;
            })} />
          <Button size="sm" variant="outline" onClick={() => onCreateRole(role.sourceReference)}>
            <Plus size={14} aria-hidden />{translate('library.createRole')}
          </Button>
          <Button size="sm" variant="outline" disabled={!roleChoices[role.sourceReference]} onClick={() => void bindRole(role.sourceReference)}>
            {translate('library.applyRole')}
          </Button>
        </div>)}
      </section>}
      <div className="afl-editor-graph"><WorkflowPreview graph={<WorkflowGraph definition={preview.definition} roles={roles}
        select={() => {}} />} source={preview} mode={previewMode} onModeChange={setPreviewMode} /></div>
    </>}
    <div className="afl-editor-actions">
      <Button variant="outline" disabled={previewBusy || saving} onClick={onClose}>{translate('common.cancel')}</Button>
      <Button variant="primary" disabled={!preview || saving || previewBusy || missingRoles.length > 0}
        onClick={() => void save()}>{translate(saving ? 'library.savingWorkflow' : 'common.save')}</Button>
    </div>
  </Modal>;
}

function LibraryPage({ sessionId, createWorkflowConversation }: {
  sessionId?: string; createWorkflowConversation(id: string): Promise<void>;
}) {
  const { locale } = useCopy();
  const dateFormat = useMemo(() => new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }), [locale]);
  const [items, setItems] = useState<WorkflowLibraryItem[]>();
  const [picked, setPicked] = useState('');
  const [query, setQuery] = useState('');
  const [detail, setDetail] = useState<WorkflowLibraryDetail>();
  const [roles, setRoles] = useState<Role[]>([]);
  const [view, setView] = useState<WorkflowPreviewMode>('graph');
  const [refresh, setRefresh] = useState(0);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorTarget, setEditorTarget] = useState<{ id?: string; digest?: string; source: string; sourceLanguage: WorkflowSourceLanguage }>();
  const [roleEditorReference, setRoleEditorReference] = useState<string>();
  const [roleBusy, setRoleBusy] = useState(false);
  const [roleError, setRoleError] = useState('');
  const [createdRole, setCreatedRole] = useState<{ reference: string; roleId: string }>();
  const [listError, setListError] = useState('');
  const [previewError, setPreviewError] = useState('');
  const [actionFeedback, setActionFeedback] = useState<{ key: 'library.copied' | 'library.clipboardError' | 'library.workflowSaved' } | { error: string }>();
  const [bringing, setBringing] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setListError('');
    void request('list', undefined, controller.signal).then(setItems, (failure: unknown) => {
      if (!controller.signal.aborted) setListError(errorMessage(failure));
    });
    return () => controller.abort();
  }, [refresh]);

  useEffect(() => {
    const controller = new AbortController();
    requestRole('snapshot', undefined, controller.signal).then(snapshot => {
      if (!controller.signal.aborted) setRoles(snapshot.roles);
    }).catch(() => undefined);
    return () => controller.abort();
  }, [refresh]);

  const normalized = query.trim().toLowerCase();
  const visible = items?.filter(({ name }) => name.toLowerCase().includes(normalized)) ?? [];
  const selected = visible.find(({ id }) => id === picked) ?? visible[0];
  const selectedId = selected?.id;
  const current = detail?.id === selectedId ? detail : undefined;

  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    setPreviewError('');
    setActionFeedback(undefined);
    void request('get', { id: selectedId }, controller.signal).then((value) => {
      if (!controller.signal.aborted) setDetail(value);
    }, (failure: unknown) => {
      if (!controller.signal.aborted) setPreviewError(errorMessage(failure));
    });
    return () => controller.abort();
  }, [selectedId, refresh]);

  async function copySource(source: string) {
    try {
      await navigator.clipboard.writeText(source);
      setActionFeedback({ key: 'library.copied' });
    } catch {
      setView('yaml');
      setActionFeedback({ key: 'library.clipboardError' });
    }
  }

  async function createConversation(id: string) {
    setBringing(true);
    setActionFeedback(undefined);
    try { await createWorkflowConversation(id); }
    catch (failure) { setActionFeedback({ error: errorMessage(failure) }); }
    finally { setBringing(false); }
  }

  async function createWorkflow() {
    setActionFeedback(undefined);
    try {
      const example = await request('example', undefined);
      setEditorTarget({ source: example.source, sourceLanguage: 'langx' });
      setCreatedRole(undefined);
      setEditorOpen(true);
    } catch (failure) { setActionFeedback({ error: errorMessage(failure) }); }
  }

  async function createRole(role: RoleDraft) {
    setRoleBusy(true);
    setRoleError('');
    try {
      const created = await request('createRole', { config: role, sessionId: sessionId ?? '' });
      setRoles(current => [...current.filter(item => item.id !== created.id), created]);
      if (roleEditorReference) setCreatedRole({ reference: roleEditorReference, roleId: created.id });
      setRoleEditorReference(undefined);
      setEditorOpen(true);
    } catch (failure) { setRoleError(errorMessage(failure)); }
    finally { setRoleBusy(false); }
  }

  function savedWorkflow(item: WorkflowLibraryItem) {
    setEditorOpen(false);
    setEditorTarget(undefined);
    setPicked(item.id);
    setQuery('');
    setActionFeedback({ key: 'library.workflowSaved' });
    setRefresh(value => value + 1);
  }

  const feedback = actionFeedback && ('key' in actionFeedback
    ? { text: translate(actionFeedback.key), error: actionFeedback.key === 'library.clipboardError' }
    : { text: actionFeedback.error, error: true });

  return <section className="afl-page" aria-label={translate('library.title')}>
    <header className="afl-heading">
      <h1>{translate('sidebar.workflows')}</h1>
      <Button size="sm" variant="outline" icon={<Plus size={15} aria-hidden />}
        onClick={() => void createWorkflow()}>{translate('library.newWorkflow')}</Button>
      <Button className="afl-refresh" size="sm" variant="outline" icon={<RefreshCw size={15} aria-hidden />}
        onClick={() => setRefresh((value) => value + 1)}>{translate('common.refresh')}</Button>
    </header>
    {listError && <div className="afl-notice" data-error role="alert"><CircleAlert size={15} aria-hidden />{listError}</div>}
    {!items && !listError && <div className="afl-empty" role="status">{translate('library.loading')}</div>}
    {items?.length === 0 && <div className="afl-empty">
      <Workflow size={28} aria-hidden /><h2>{translate('library.empty')}</h2>
      <Button size="sm" variant="primary" icon={<Plus size={15} aria-hidden />}
        onClick={() => void createWorkflow()}>{translate('library.newWorkflow')}</Button>
    </div>}
    {!!items?.length && <div className="afl-workbench">
      <aside className="afl-list-panel" aria-label={translate('library.versions')}>
        <label className="afl-search"><Search size={16} aria-hidden />
          <input aria-label={translate('library.search')} placeholder={translate('library.search')} value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        <ul>{visible.map((item) => <li key={item.id}>
          <button type="button" className="afl-list-row" aria-pressed={item.id === selectedId} onClick={() => setPicked(item.id)}>
            <GitBranch size={16} aria-hidden />
            <div><strong>{item.name}</strong><span>{translate('library.countStates', { count: item.stateCount })} · {translate('library.countTasks', { count: item.stepCount })}</span>
              <span>{translate('library.savedAt')} {dateFormat.format(new Date(item.savedAt))}</span></div>
            <ChevronRight size={14} aria-hidden />
          </button>
        </li>)}</ul>
        {!visible.length && <p className="afl-no-match">{translate('library.noMatches')}</p>}
      </aside>
      {selected && <article className="afl-preview">
        <header className="afl-preview-heading">
          <div><h2>{selected.name}</h2><p><span>{translate('library.countStates', { count: selected.stateCount })}</span><span>{translate('library.countTasks', { count: selected.stepCount })}</span></p></div>
          <div className="afl-preview-actions">
            <Button size="sm" variant="outline" icon={<Pencil size={14} aria-hidden />} disabled={!current}
              onClick={() => { if (current) { setCreatedRole(undefined); setEditorTarget({ id: current.id, digest: current.digest, source: current.source, sourceLanguage: current.sourceLanguage ?? 'yaml' }); setEditorOpen(true); } }}>
              {translate('common.edit')}
            </Button>
            <Button size="sm" variant="primary" icon={<ArrowUpRight size={15} aria-hidden />} disabled={!current || bringing}
              onClick={() => { if (current) void createConversation(selected.id); }}>{bringing ? translate('library.creatingConversation') : translate('library.createConversation')}</Button>
          </div>
        </header>
        {feedback && <div className="afl-notice" data-error={feedback.error || undefined} role={feedback.error ? 'alert' : 'status'}>{feedback.text}</div>}
        {previewError ? <div className="afl-notice" data-error role="alert"><CircleAlert size={15} aria-hidden />{previewError}</div>
          : !current ? <div className="afl-empty" role="status">{translate('library.loadingVersion')}</div>
          : <WorkflowPreview graph={<DefinitionPreview key={current.id} detail={current} />} source={current}
            mode={view} onModeChange={setView} actions={<div className="afl-preview-actions">
              <Button size="sm" variant="ghost" icon={actionFeedback && 'key' in actionFeedback && actionFeedback.key === 'library.copied' ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                onClick={() => void copySource(current.source)}>{translate('common.copy')}</Button>
              <Button size="sm" variant="ghost" icon={<Download size={14} aria-hidden />}
                onClick={() => downloadSource(current)}>{translate('common.download')}</Button>
            </div>} />}
        <p className="afl-hint">{translate('library.createConversationHint')}</p>
      </article>}
    </div>}
    {feedback && (!selected || !current) && <div className="afl-notice" data-error={feedback.error || undefined} role={feedback.error ? 'alert' : 'status'}>{feedback.text}</div>}
    <WorkflowEditorModal open={editorOpen} target={editorTarget} sessionId={sessionId} roles={roles} createdRole={createdRole}
      onClose={() => { setEditorOpen(false); setEditorTarget(undefined); }} onSaved={savedWorkflow}
      onCreateRole={reference => { setRoleEditorReference(reference); setRoleError(''); setEditorOpen(false); }} />
    {roleEditorReference && <RoleEditorModal title={translate('library.createRole')} sessionId={sessionId} categories={ROLE_CATEGORIES}
      busy={roleBusy} error={roleError} onSubmit={role => void createRole(role)}
      onClose={() => { if (!roleBusy) { setRoleEditorReference(undefined); setRoleError(''); setEditorOpen(true); } }} />}
  </section>;
}

export function registerWorkflowLibrary(ctx: {
  slots: {
    inject(name: string, setup: () => unknown): unknown;
    register<Props>(slot: Record<string, unknown>, component: ComponentType<Props>): unknown;
  };
}, usePageProps: () => Parameters<typeof LibraryPage>[0]) {
  const id = 'aceflow-workflow-library';
  function WorkflowLibraryPanel() {
    return <><style>{`${graphCss}\n${aceDiagramCss}\n${css}`}</style><LibraryPage {...usePageProps()} /></>;
  }
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: id }, localized(WorkflowLibraryPanel)));
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id, order: 21, label: () => translate('sidebar.workflows') },
    () => <Workflow size={17} aria-hidden />));
}

export async function stageWorkflowVersion(sessionId: string, id: string) {
  await request('stage', { id, sessionId });
  return translate('library.draftPrompt', { p0: id });
}
