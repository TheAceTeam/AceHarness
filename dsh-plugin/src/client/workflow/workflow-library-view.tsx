import { localized, translate, useCopy } from '../locale.js';
import { useEffect, useMemo, useState, type ComponentType } from 'react';
import { Button } from '@deepseek-ai/dsh-client-ui-primitives';
import { ArrowUpRight, Check, ChevronRight, CircleAlert, Code2, Copy, Download, GitBranch, RefreshCw, Search, Workflow } from 'lucide-react';
import graphCss from 'reactflow/dist/style.css';
import aceDiagramCss from './ace-diagram.css';
import css from './workflow-library.css';
import { WorkflowGraph } from './workflow-graph.js';
import type { WorkflowLibraryDetail, WorkflowLibraryItem } from '../../shared/workflow-types.js';
import { errorMessage, type Role } from '../../shared/types.js';

type Actions = {
  list: { input: undefined; result: WorkflowLibraryItem[] };
  get: { input: { id: string }; result: WorkflowLibraryDetail };
  stage: { input: { id: string; sessionId: string }; result: { id: string } };
};

async function request<Action extends keyof Actions>(action: Action, input: Actions[Action]['input'], signal?: AbortSignal): Promise<Actions[Action]['result']> {
  const response = await fetch('/aceflow/library', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, input }), signal,
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || translate('library.loadError'));
  return value;
}

function createYamlDownload({ source, definition }: WorkflowLibraryDetail) {
  const url = URL.createObjectURL(new Blob([source], { type: 'application/yaml;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${definition.id}.yaml`;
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

function LibraryPage({ sessionId, bringIntoConversation }: {
  sessionId?: string; bringIntoConversation(sessionId: string, id: string): Promise<void>;
}) {
  const { locale } = useCopy();
  const dateFormat = useMemo(() => new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }), [locale]);
  const [items, setItems] = useState<WorkflowLibraryItem[]>();
  const [picked, setPicked] = useState('');
  const [query, setQuery] = useState('');
  const [detail, setDetail] = useState<WorkflowLibraryDetail>();
  const [view, setView] = useState<'graph' | 'yaml'>('graph');
  const [refresh, setRefresh] = useState(0);
  const [listError, setListError] = useState('');
  const [previewError, setPreviewError] = useState('');
  const [actionFeedback, setActionFeedback] = useState<{ key: 'library.copied' | 'library.clipboardError' } | { error: string }>();
  const [bringing, setBringing] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setListError('');
    void request('list', undefined, controller.signal).then(setItems, (failure: unknown) => {
      if (!controller.signal.aborted) setListError(errorMessage(failure));
    });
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

  async function copyYaml(source: string) {
    try {
      await navigator.clipboard.writeText(source);
      setActionFeedback({ key: 'library.copied' });
    } catch {
      setView('yaml');
      setActionFeedback({ key: 'library.clipboardError' });
    }
  }

  async function useVersion(target: string, id: string) {
    setBringing(true);
    setActionFeedback(undefined);
    try { await bringIntoConversation(target, id); }
    catch (failure) { setActionFeedback({ error: errorMessage(failure) }); }
    finally { setBringing(false); }
  }

  const feedback = actionFeedback && ('key' in actionFeedback
    ? { text: translate(actionFeedback.key), error: actionFeedback.key === 'library.clipboardError' }
    : { text: actionFeedback.error, error: true });

  return <section className="afl-page" aria-label={translate('library.title')}>
    <header className="afl-heading">
      <h1>{translate('sidebar.workflows')}</h1>
      <Button className="afl-refresh" size="sm" variant="outline" icon={<RefreshCw size={15} aria-hidden />}
        onClick={() => setRefresh((value) => value + 1)}>{translate('common.refresh')}</Button>
    </header>
    {listError && <div className="afl-notice" data-error role="alert"><CircleAlert size={15} aria-hidden />{listError}</div>}
    {!items && !listError && <div className="afl-empty" role="status">{translate('library.loading')}</div>}
    {items?.length === 0 && <div className="afl-empty">
      <Workflow size={28} aria-hidden /><h2>{translate('library.empty')}</h2>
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
            <Button size="sm" variant="primary" icon={<ArrowUpRight size={15} aria-hidden />} disabled={!sessionId || !current || bringing}
              onClick={() => { if (sessionId) void useVersion(sessionId, selected.id); }}>{bringing ? translate('library.attaching') : translate('library.attach')}</Button>
          </div>
        </header>
        <div className="afl-toolbar">
          <div className="afl-view-options" role="group" aria-label={translate('library.previewMode')}>
            <Button size="sm" variant={view === 'graph' ? 'outline' : 'ghost'} aria-pressed={view === 'graph'} icon={<GitBranch size={14} aria-hidden />} onClick={() => setView('graph')}>{translate('workflow.stateDiagram')}</Button>
            <Button size="sm" variant={view === 'yaml' ? 'outline' : 'ghost'} aria-pressed={view === 'yaml'} icon={<Code2 size={14} aria-hidden />} onClick={() => setView('yaml')}>YAML</Button>
          </div>
          <div className="afl-preview-actions">
            <Button size="sm" variant="ghost" disabled={!current} icon={actionFeedback && 'key' in actionFeedback && actionFeedback.key === 'library.copied' ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
              onClick={() => { if (current) void copyYaml(current.source); }}>{translate('common.copy')}</Button>
            <Button size="sm" variant="ghost" disabled={!current} icon={<Download size={14} aria-hidden />}
              onClick={() => { if (current) createYamlDownload(current); }}>{translate('common.download')}</Button>
          </div>
        </div>
        {feedback && <div className="afl-notice" data-error={feedback.error || undefined} role={feedback.error ? 'alert' : 'status'}>{feedback.text}</div>}
        {previewError ? <div className="afl-notice" data-error role="alert"><CircleAlert size={15} aria-hidden />{previewError}</div>
          : !current ? <div className="afl-empty" role="status">{translate('library.loadingVersion')}</div>
          : view === 'graph' ? <DefinitionPreview key={current.id} detail={current} />
          : <pre className="afl-source" tabIndex={0}><code>{current.source}</code></pre>}
        <p className="afl-hint">{sessionId ? translate('library.attachHint') : translate('library.mainSessionHint')}</p>
      </article>}
    </div>}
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
