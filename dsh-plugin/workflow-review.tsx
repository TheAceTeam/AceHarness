import { useEffect, useId, useRef, useState } from 'react';
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import { Pencil, RefreshCw, Save } from 'lucide-react';
import { RoleAvatar } from './role-avatar.js';
import { RoleSelector } from './role-selector.js';
import { errorMessage } from './types.js';
import type { Model } from './types.js';
import type { WorkflowDefinition, WorkflowRoute } from './workflow-dsl.js';
import type { WorkflowRoleSummary } from './workflow-engine.js';
import css from './workflow-review.css';

type Review = { id: string; revision: number; definition: WorkflowDefinition; roleBindings: Record<string, WorkflowRoleSummary>; objective?: string };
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
  if (!response.ok) throw new Error(value.error || '无法读取工作流审阅');
  return value;
}

function key({ stateId, stepId }: Pick<Assignment, 'stateId' | 'stepId'>) {
  return `${stateId}#${stepId}`;
}

function ReviewEditor({ id, sessionId, close }: { id: string; sessionId: string; close(): void }) {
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
  const saveRequest = useRef<AbortController>();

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
      await request(sessionId, 'updateReview', { id, revision: review.revision, assignments: changes }, controller.signal);
      if (!controller.signal.aborted) close();
    } catch (failure) {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    } finally {
      saveRequest.current = undefined;
      if (!controller.signal.aborted) setSaving(false);
    }
  }

  const groupedRoles = new Map<string, WorkflowRoleSummary[]>();
  for (const role of catalog?.roles ?? []) {
    const category = role.category || '未分类';
    const entries = groupedRoles.get(category) ?? [];
    entries.push(role);
    groupedRoles.set(category, entries);
  }
  return <section className="af-review-editor" aria-label="编辑工作流任务分配">
    {review && <p className="af-review-workflow">{review.definition.id}</p>}
    {error && <div role="alert" className="af-review-error">{error}
      <Button variant="toolbar" size="sm" icon={<RefreshCw size={14} />} disabled={saving} onClick={() => {
        setReview(undefined); setError(''); setReload((value) => value + 1);
      }}>重新载入</Button>
    </div>}
    {!review && !error && <p role="status">正在读取待审阅的工作流…</p>}
    {review && catalog && target && assignment && <>
      <RoleSelector id={`${fieldId}-step`} label="工作流任务" value={taskKey} disabled={saving} onValueChange={setSelected}
        options={tasks.map(({ state, step }) => ({ value: key({ stateId: state.id, stepId: step.id }), label: `${state.id} / ${step.id}` }))} />
      <p className="af-review-task">{target.step.task}</p>
      <div className="af-review-fields">
        <label htmlFor={`${fieldId}-role`}>角色</label>
        <RoleSelector id={`${fieldId}-role`} label="角色" value={assignment.roleId} disabled={saving} onValueChange={(roleId) => edit({ roleId })}
          placeholder={review.roleBindings[assignment.roleId]?.name ?? '选择角色'}
          groups={Array.from(groupedRoles, ([label, roles]) => ({ label, items: roles.map((role) => ({
            value: role.id, label: role.name, icon: <RoleAvatar id={role.avatar} />, keywords: [label],
          })) }))} />
        <label htmlFor={`${fieldId}-provider`}>提供商</label>
        <RoleSelector id={`${fieldId}-provider`} label="提供商" value={assignment.provider} disabled={saving}
          placeholder={assignment.provider || '选择提供商'} onValueChange={(next) => {
            if (next !== provider) edit({ provider: next, model: '', reasoningEffort: undefined });
          }} options={catalog.providers.map(({ id, name }) => ({ value: id, label: name }))} />
        <label htmlFor={`${fieldId}-model`}>模型</label>
        <RoleSelector id={`${fieldId}-model`} label="模型" value={assignment.model} disabled={saving || !modelCatalog?.values.length}
          placeholder={assignment.model || (modelCatalog ? '选择模型' : '正在读取模型…')}
          onValueChange={(model) => { if (model !== assignment.model) edit({ model, reasoningEffort: undefined }); }}
          options={modelCatalog?.values.map(({ id, name }) => ({ value: id, label: name }))} />
        {!!currentModel?.efforts?.length && <>
          <label htmlFor={`${fieldId}-effort`}>推理强度</label>
          <RoleSelector id={`${fieldId}-effort`} label="推理强度" value={assignment.reasoningEffort ?? ''} disabled={saving}
            onValueChange={(effort) => edit({ reasoningEffort: effort || undefined })}
            options={[{ value: '', label: '模型默认' }, ...currentModel.efforts.map(({ id, name }) => ({ value: id, label: name }))]} />
        </>}
      </div>
      {modelCatalog?.error && <p role="alert" className="af-review-error">{modelCatalog.error}
        <Button variant="toolbar" size="sm" onClick={() => setModelReload((value) => value + 1)}>刷新模型</Button>
      </p>}
      <div className="af-review-footer">
        {changes.length > 0 && <span>{changes.length} 个任务有改动</span>}
        <Button variant="outline" size="sm" disabled={saving} onClick={close}>关闭</Button>
        <Button variant="primary" size="sm" icon={<Save size={15} />} disabled={saving || !changes.length || changes.some(({ model }) => !model)} onClick={() => void save()}>
          {saving ? '保存中…' : '保存分配'}
        </Button>
      </div>
    </>}
    {review && !tasks.length && <p>此工作流无需分配任务。</p>}
  </section>;
}

export function WorkflowReviewAction({ sessionId, review }: { sessionId: string; review: { id: string } }) {
  const [open, setOpen] = useState(false);
  if (!review.id.startsWith('aceflow-edit-')) return null;
  return <>
    <Button type="button" variant="toolbar" size="sm" icon={<Pencil size={15} />} onClick={() => setOpen(true)}>编辑任务分配</Button>
    <Modal open={open} title="编辑任务分配" closeLabel="关闭编辑任务分配" onClose={() => setOpen(false)}
      className="af-review-modal" contentClassName="af-review-modal-content">
      <style>{css}</style><ReviewEditor key={review.id} id={review.id} sessionId={sessionId} close={() => setOpen(false)} />
    </Modal>
  </>;
}
