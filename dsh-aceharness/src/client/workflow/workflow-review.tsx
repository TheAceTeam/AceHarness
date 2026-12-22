import { effortName, roleCategoryName, translate } from '../locale.js';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button, InlineEditor, Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import { ArrowUpRight, ChevronDown, Maximize2, MessageSquare, Pencil, RefreshCw, Save, Send, Workflow } from 'lucide-react';
import { RoleAvatar } from '../roles/role-avatar.js';
import { RoleSelector } from '../roles/role-selector.js';
import { errorMessage } from '../../shared/types.js';
import type { Model } from '../../shared/types.js';
import css from './workflow-review.css';
import graphCss from 'reactflow/dist/style.css';
import aceDiagramCss from './ace-diagram.css';
import { WorkflowGraph } from './workflow-graph.js';
import { WorkflowPreview } from './workflow-preview.js';
import type { WorkflowDefinition, WorkflowRoleSummary, WorkflowRoute, WorkflowSource } from '../../shared/workflow-types.js';

type Review = WorkflowSource & { id: string; revision: number; definition: WorkflowDefinition; roleBindings: Record<string, WorkflowRoleSummary>; objective?: string };
type Catalog = { roles: WorkflowRoleSummary[]; providers: { id: string; name: string }[] };
type Assignment = WorkflowRoute & { stateId: string; stepId: string; roleId: string };
type Actions = {
  review: { input: { id: string }; result: Review };
  catalog: { input: {}; result: Catalog };
  models: { input: { provider: string }; result: Model[] };
  updateReview: { input: { id: string; revision: number; assignments: Assignment[] }; result: Review };
};

async function request<Action extends keyof Actions>(parentSessionId: string, action: Action, input: Actions[Action]['input'], signal: AbortSignal): Promise<Actions[Action]['result']> {
  const response = await fetch('/aceflow/workflows', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, input: { parentSessionId, ...input } }), signal,
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || translate('review.loadError'));
  return value;
}

function key({ stateId, stepId }: Pick<Assignment, 'stateId' | 'stepId'>) {
  return `${stateId}#${stepId}`;
}

function WorkflowReviewPreview({ review }: { review: Review }) {
  const [expanded, setExpanded] = useState(false);
  const [selected, select] = useState<{ stateId: string; stepId?: string }>();
  const roles = useMemo(() => Object.values(review.roleBindings), [review]);

  return <section className="af-review-preview" aria-label={translate('review.preview')}>
    <details className="af-review-graph-details" open>
      <summary><Workflow size={15} aria-hidden />{translate('review.preview')}<ChevronDown size={14} aria-hidden /></summary>
      <div className="af-review-preview-graph">
        <WorkflowPreview source={review} actions={
          <Button type="button" size="sm" variant="toolbar" icon={<Maximize2 size={14} aria-hidden />}
            onClick={() => setExpanded(true)}>{translate('review.expand')}</Button>
        } graph={
          <WorkflowGraph definition={review.definition} roles={roles} compact select={(stateId, stepId) => select({ stateId, stepId })} />
        } />
      </div>
    </details>
    {expanded && <Modal open title={translate('review.preview')} closeLabel={translate('review.closeGraph')}
      className="af-review-expanded" onClose={() => setExpanded(false)}>
      <WorkflowGraph definition={review.definition} roles={roles} select={(stateId, stepId) => select({ stateId, stepId })} />
    </Modal>}
    {!!review.definition.designLocks?.length && <section className="af-review-locks">
      <h2>{translate('review.designLocks')}</h2>
      <ul>{review.definition.designLocks.map((decision, index) => <li key={index}>{decision}</li>)}</ul>
    </section>}
      <h2>{translate('review.assignments')}</h2>
      <ul className="af-review-preview-steps">
        {Object.values(review.definition.states).flatMap(state => state.steps.map(step => {
          const role = review.roleBindings[step.agent];
          const active = selected?.stateId === state.id && (!selected.stepId || selected.stepId === step.id);
          return <li key={key({ stateId: state.id, stepId: step.id })} data-selected={active}>
            <div className="af-review-step-role"><RoleAvatar id={role?.avatar} /><strong>{role?.name ?? step.agent}</strong>
              <small>{translate('review.wave', { p0: step.wave })}</small></div>
            <small>{state.id} / {step.id}</small>
            <span>{step.task}</span>
            {(step.scope || step.deliverable || step.acceptance) && <dl className="af-review-step-details">
              {step.scope && <div><dt>{translate('tasks.scope')}</dt><dd>{step.scope}</dd></div>}
              {step.deliverable && <div><dt>{translate('tasks.deliverable')}</dt><dd>{step.deliverable}</dd></div>}
              {step.acceptance && <div><dt>{translate('tasks.acceptance')}</dt><dd>{step.acceptance}</dd></div>}
            </dl>}
            {step.route && <small>{step.route.provider} / {step.route.model}
              {step.route.reasoningEffort && ` · ${effortName(step.route.reasoningEffort)}`}</small>}
            {step.dependsOn.length > 0 && <small>{translate('workflow.dependencies')} · {step.dependsOn.join(' → ')}</small>}
          </li>;
        }))}
      </ul>
  </section>;
}

function ReviewEditor({ id, sessionId, close, onSave }: { id: string; sessionId: string; close(): void; onSave(review: Review): void }) {
  const fieldId = useId();
  const [review, setReview] = useState<Review>();
  const [catalog, setCatalog] = useState<Catalog>();
  const [edits, setEdits] = useState<Record<string, Assignment>>({});
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  const [models, setModels] = useState<{ provider: string; values: Model[]; error?: string }>();
  const [reload, setReload] = useState(0);
  const [modelReload, setModelReload] = useState(0);
  const [saving, setSaving] = useState(false);
  const saveRequest = useRef<AbortController | undefined>(undefined);

  const tasks = Object.values(review?.definition.states ?? {}).flatMap((state) => state.steps.map((step) => ({ state, step })));
  const target = tasks.find(({ state, step }) => key({ stateId: state.id, stepId: step.id }) === selected) ?? tasks[0];
  const taskKey = target ? key({ stateId: target.state.id, stepId: target.step.id }) : '';
  const assignment = target && (edits[taskKey] ?? {
    stateId: target.state.id, stepId: target.step.id, roleId: target.step.agent,
    provider: target.step.route?.provider ?? '', model: target.step.route?.model ?? '', reasoningEffort: target.step.route?.reasoningEffort,
  });
  const provider = assignment?.provider;
  const modelCatalog = models?.provider === provider ? models : undefined;
  const currentModel = modelCatalog?.values.find(({ id }) => id === assignment?.model);
  const changes = Object.values(edits);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([request(sessionId, 'review', { id }, controller.signal), request(sessionId, 'catalog', {}, controller.signal)])
      .then(([next, options]) => {
        if (controller.signal.aborted) return;
        setError(''); setReview(next); setCatalog(options); setEdits({});
      }).catch((failure: unknown) => { if (!controller.signal.aborted) setError(errorMessage(failure)); });
    return () => controller.abort();
  }, [id, sessionId, reload]);

  useEffect(() => {
    if (!provider) return;
    const controller = new AbortController();
    setModels(undefined);
    request(sessionId, 'models', { provider }, controller.signal).then((values) => {
      if (!controller.signal.aborted) setModels({ provider, values });
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setModels({ provider, values: [], error: errorMessage(failure) });
    });
    return () => controller.abort();
  }, [provider, sessionId, modelReload]);

  useEffect(() => () => saveRequest.current?.abort(), []);

  function edit(patch: Partial<Assignment>) {
    if (assignment) setEdits((current) => ({ ...current, [taskKey]: { ...assignment, ...patch } }));
  }

  async function save() {
    if (!review || !changes.length || saveRequest.current || changes.some(({ model }) => !model)) return;
    const controller = new AbortController();
    saveRequest.current = controller;
    setSaving(true); setError('');
    try {
      const next = await request(sessionId, 'updateReview', { id, revision: review.revision, assignments: changes }, controller.signal);
      if (!controller.signal.aborted) {
        onSave(next);
        close();
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    } finally {
      saveRequest.current = undefined;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  const groupedRoles = new Map<string, WorkflowRoleSummary[]>();
  for (const role of catalog?.roles ?? []) {
    const category = roleCategoryName(undefined, role.category);
    const entries = groupedRoles.get(category) ?? [];
    entries.push(role);
    groupedRoles.set(category, entries);
  }
  return <section className="af-review-editor" aria-label={translate('review.aria')}>
    {review && <p className="af-review-workflow">{review.definition.id}</p>}
    {error && <div role="alert" className="af-review-error">{error}
      <Button variant="toolbar" size="sm" icon={<RefreshCw size={14} />} disabled={saving} onClick={() => {
        setReview(undefined); setError(''); setReload((value) => value + 1);
      }}>{translate('common.reload')}</Button>
    </div>}
    {!review && !error && <p role="status">{translate('review.loading')}</p>}
    {review && catalog && target && assignment && <>
      <RoleSelector id={`${fieldId}-step`} label={translate('review.task')} value={taskKey} disabled={saving} onValueChange={setSelected}
        options={tasks.map(({ state, step }) => ({ value: key({ stateId: state.id, stepId: step.id }), label: `${state.id} / ${step.id}` }))} />
      <p className="af-review-task">{target.step.task}</p>
      <div className="af-review-fields">
        <label htmlFor={`${fieldId}-role`}>{translate('roles.title')}</label>
        <RoleSelector id={`${fieldId}-role`} label={translate('roles.title')} value={assignment.roleId} disabled={saving} onValueChange={(roleId) => edit({ roleId })}
          placeholder={review.roleBindings[assignment.roleId]?.name ?? translate('roles.select')}
          groups={Array.from(groupedRoles, ([label, roles]) => ({ label, items: roles.map((role) => ({
            value: role.id, label: role.name, icon: <RoleAvatar id={role.avatar} />, keywords: [label],
          })) }))} />
        <label htmlFor={`${fieldId}-provider`}>{translate('model.provider')}</label>
        <RoleSelector id={`${fieldId}-provider`} label={translate('model.provider')} value={assignment.provider} disabled={saving}
          placeholder={assignment.provider || translate('model.chooseProvider')} onValueChange={(next) => {
            if (next !== provider) edit({ provider: next, model: '', reasoningEffort: undefined });
          }} options={catalog.providers.map(({ id, name }) => ({ value: id, label: name }))} />
        <label htmlFor={`${fieldId}-model`}>{translate('model.title')}</label>
        <RoleSelector id={`${fieldId}-model`} label={translate('model.title')} value={assignment.model} disabled={saving || !modelCatalog?.values.length}
          placeholder={assignment.model || (modelCatalog ? translate('model.chooseModel') : translate('model.loading'))}
          onValueChange={(model) => { if (model !== assignment.model) edit({ model, reasoningEffort: undefined }); }}
          options={modelCatalog?.values.map(({ id, name }) => ({ value: id, label: name }))} />
        {!!currentModel?.efforts?.length && <>
          <label htmlFor={`${fieldId}-effort`}>{translate('model.reasoning')}</label>
          <RoleSelector id={`${fieldId}-effort`} label={translate('model.reasoning')} value={assignment.reasoningEffort ?? ''} disabled={saving}
            onValueChange={(effort) => edit({ reasoningEffort: effort || undefined })}
            options={[{ value: '', label: translate('model.providerDefault') }, ...currentModel.efforts.map(({ id, name }) => ({ value: id, label: effortName(id, name) }))]} />
        </>}
      </div>
      {modelCatalog?.error && <p role="alert" className="af-review-error">{modelCatalog.error}
        <Button variant="toolbar" size="sm" onClick={() => setModelReload((value) => value + 1)}>{translate('model.refresh')}</Button>
      </p>}
      <div className="af-review-footer">
        {changes.length > 0 && <span>{changes.length} {translate('review.changedSuffix')}</span>}
        <Button variant="outline" size="sm" disabled={saving} onClick={close}>{translate('common.close')}</Button>
        <Button variant="primary" size="sm" icon={<Save size={15} />} disabled={saving || !changes.length || changes.some(({ model }) => !model)} onClick={() => void save()}>
          {saving ? translate('common.saving') : translate('review.save')}
        </Button>
      </div>
    </>}
    {review && !tasks.length && <p>{translate('review.empty')}</p>}
  </section>;
}

type PendingReview = {
  kind: 'plan-review';
  review?: unknown;
  questions: readonly { id: string; intent?: { kind: string; approve?: string }; options?: readonly { label: string }[] }[];
  answer(answer: { answers: { id: string; selected: string[]; custom?: string }[] }): Promise<void>;
};

const feedbackDrafts = new WeakMap<PendingReview, string>();

export function selectWorkflowReview({ pendingInteraction }: { pendingInteraction?: PendingReview }) {
  const question = pendingInteraction?.questions?.[0];
  if (pendingInteraction?.kind !== 'plan-review' || pendingInteraction.review !== undefined
    || pendingInteraction.questions.length !== 1 || !question?.id.startsWith('aceflow-edit-')) return null;
  const approve = question.intent?.approve;
  const revise = question.options?.find(option => option.label !== approve)?.label;
  return approve && revise ? { pending: pendingInteraction, id: question.id, approve, revise } : null;
}

export function WorkflowReviewAction({ sessionId, matched }: {
  sessionId: string; matched: NonNullable<ReturnType<typeof selectWorkflowReview>>;
}) {
  return <InlineReview key={matched.id} sessionId={sessionId} {...matched} />;
}

function InlineReview({ sessionId, id, pending, approve, revise }: {
  sessionId: string; id: string; pending: PendingReview; approve: string; revise: string;
}) {
  const [review, setReview] = useState<Review>();
  const [open, setOpen] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const reviseButton = useRef<HTMLButtonElement>(null);
  const [showFeedback, setShowFeedback] = useState(false);
  const [feedback, setFeedback] = useState(() => feedbackDrafts.get(pending) ?? '');
  useEffect(() => {
    const controller = new AbortController();
    request(sessionId, 'review', { id }, controller.signal).then(next => {
      if (!controller.signal.aborted) setReview(next);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setLoadError(errorMessage(failure));
    });
    return () => controller.abort();
  }, [sessionId, id, reload]);

  const close = () => setOpen(false);
  function closeFeedback() {
    if (sending.current) return;
    setShowFeedback(false);
    requestAnimationFrame(() => reviseButton.current?.focus());
  }

  async function decide(choice: string, custom: string) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      await pending.answer({ answers: [{ id, selected: [choice], custom }] });
      feedbackDrafts.delete(pending);
    } catch (failure) {
      setError(errorMessage(failure));
      sending.current = false;
      setBusy(false);
    }
  }

  function sendFeedback() {
    if (feedback.trim()) void decide(revise, feedback);
  }

  return <div className="af-review-seat">
    <section className="af-review-inline" aria-label={translate('review.draftTitle')} aria-busy={busy}>
      <style>{`${graphCss}\n${aceDiagramCss}\n${css}`}</style>
      <header className="af-review-inline-heading">
        <span className="af-review-mark"><Workflow size={19} aria-hidden /></span>
        <div><h2>{translate('review.draftTitle')}</h2>
          {review && <p>{review.objective ?? review.definition.id}</p>}</div>
        <Button type="button" variant="outline" size="sm" icon={<Pencil size={15} />}
          disabled={!review || busy} onClick={() => setOpen(true)}>{translate('review.title')}</Button>
      </header>
      <p className="af-review-adjust">{translate('review.adjust')}</p>
      {loadError && <div className="af-review-error" role="alert">{loadError}
        <Button variant="toolbar" size="sm" disabled={busy} onClick={() => {
          setLoadError(''); setReload(value => value + 1);
        }}>{translate('common.reload')}</Button>
      </div>}
      {error && !showFeedback && <p className="af-review-error" role="alert">{error}</p>}
      {review ? <WorkflowReviewPreview review={review} /> : !loadError && <p role="status">{translate('review.loading')}</p>}
      {showFeedback ? <form className="af-review-feedback" onSubmit={(event) => { event.preventDefault(); sendFeedback(); }}
        onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation(); }}>
        <fieldset disabled={busy}>
          <legend>{translate('review.feedbackLabel')}</legend>
          <p>{translate('review.feedbackHint')}</p>
          <InlineEditor value={feedback} label={translate('review.feedbackLabel')} onChange={(text) => {
            setFeedback(text);
            feedbackDrafts.set(pending, text);
          }} onSave={sendFeedback} onCancel={closeFeedback} />
        </fieldset>
        {error && <p className="af-review-error" role="alert">{error}</p>}
        <footer className="af-review-decision">
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={closeFeedback}>
            {translate('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" size="sm" icon={<Send size={14} />} disabled={busy || !feedback.trim()}>
            {translate(busy ? 'review.sendingFeedback' : 'review.sendFeedback')}
          </Button>
        </footer>
      </form> : <footer className="af-review-decision">
        <Button ref={reviseButton} type="button" variant="outline" size="sm" icon={<MessageSquare size={14} />} disabled={busy}
          onClick={() => { setError(''); setShowFeedback(true); }}>
          {translate('review.revise')}
        </Button>
        <Button type="button" variant="primary" size="sm" icon={<ArrowUpRight size={15} />} disabled={!review || busy}
          onClick={() => { if (review) void decide(approve, `revision:${review.revision}`); }}>
          {translate('review.start')}
        </Button>
      </footer>}
    </section>
    {open && <Modal open title={translate('review.title')} closeLabel={translate('review.close')} onClose={close}
      className="af-review-modal" contentClassName="af-review-modal-content">
      <ReviewEditor id={id} sessionId={sessionId} close={close} onSave={setReview} />
    </Modal>}
  </div>;
}
