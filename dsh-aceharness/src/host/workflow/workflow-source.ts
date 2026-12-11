import { isDeepStrictEqual } from 'node:util';
import { isSeq, parseDocument, stringify } from 'yaml';
import type { WorkflowDefinition, WorkflowSource, WorkflowStep } from '../../shared/workflow-types.js';
import { compileLangxWorkflow } from './langx-workflow.js';
import { assertWorkflowTaskDetails, compileWorkflow } from './workflow-dsl.js';

function symbol(id: string, type: string, clauses: string[] = []) {
  return `<!-- ${id} <: ${type}${clauses.length ? ` & ${clauses.join(' & ')}` : ''} -->`;
}

function block(id: string, type: string, title: string, body = '', clauses: string[] = []) {
  return `${symbol(id, type, clauses)}\n## ${title || id}${body ? `\n\n${body}` : ''}`;
}

function textBlock(value: string) {
  const [title, ...body] = value.trim().split(/\n\s*\n/u);
  return { title: title || value.trim(), body: body.join('\n\n') };
}

export function renderLangxWorkflow(definition: WorkflowDefinition): string {
  assertWorkflowTaskDetails(definition);
  const states = Object.values(definition.states);
  const stateTarget = (id: string) => {
    const target = definition.states[id];
    if (target?.kind !== 'final') return target.id;
    return target.final === 'success' ? 'Accept' : 'Reject';
  };
  const parts = [`---\nformat: langx.fsm\nversion: 1\nid: ${definition.id}\ninitial: ${definition.initial}\nmaxTransitions: ${definition.maxTransitions}\n---`];
  const agents = [...new Set(states.flatMap(state => state.steps.map(step => step.agent)))];
  const taskIds = states.flatMap(state => state.steps.map(step => step.id));
  if (new Set(taskIds).size !== taskIds.length) throw new Error('跨状态重复使用的任务标识暂不能转换为 LangX');
  if (states.some(state => state.kind === 'steps' && state.steps.some(step => step.route))) {
    throw new Error('带有模型路由的 YAML 暂不能转换为 LangX');
  }
  const agentIds = new Map(agents.map((roleId, index) => [roleId, `agent-${index + 1}`]));

  agents.forEach((roleId, index) => {
    parts.push(block(`agent-${index + 1}`, 'Agent', `Agent ${index + 1}`, roleId));
  });

  for (const [index, lock] of (definition.designLocks ?? []).entries()) {
    const { title, body } = textBlock(lock);
    parts.push(block(`design-lock-${index + 1}`, 'Constraint', title, body));
  }

  for (const state of states) {
    if (state.kind === 'final') continue;
    const on = Object.entries(state.on);
    if (state.kind === 'approval') {
      const { title, body } = textBlock(state.approval ?? state.id);
      parts.push(block(state.id, 'Decision', title, body, on.map(([event, target]) => `On<${event}, ${stateTarget(target)}>`)));
      continue;
    }

    parts.push(block(state.id, 'Region', state.id));
    const verdict = state.steps.at(-1);
    if (!verdict || verdict.output !== 'verdict') throw new Error(`YAML 状态 ${state.id} 缺少裁决任务，不能转换为 LangX`);
    const evidenceId = `evidence-${state.id}`;
    const reasonId = `reason-${state.id}`;
    parts.push(block(evidenceId, 'Evidence', verdict.deliverable ?? `${state.id} evidence`));
    if (state.on.fail) parts.push(block(reasonId, 'Reason', `${state.id} failure reason`));

    for (const [stepIndex, step] of state.steps.entries()) {
      const isVerdict = stepIndex === state.steps.length - 1;
      const symbolId = step.id;
      const { title, body } = textBlock(step.task);
      const clauses = [
        `In<${state.id}>`, `Uses<${agentIds.get(step.agent)}>`,
        ...(isVerdict ? [] : [`Produces<artifact-${state.id}-${step.id}>`]),
        ...(isVerdict ? [`Produces<${evidenceId}>`] : []),
        ...step.dependsOn.map(dependency => `DependsOn<${dependency}>`),
        ...(isVerdict ? on.map(([event, target]) => `On<${event === 'pass' ? 'Ok' : event === 'conditional_pass' ? 'Warn' : 'Fail'}<${evidenceId}${event === 'fail' ? `, ${reasonId}` : ''}>, ${stateTarget(target)}>`)
          : []),
      ];
      parts.push(block(symbolId, isVerdict ? 'Check' : 'Task', title, body, clauses));
      if (!isVerdict) {
        const deliverableId = `artifact-${state.id}-${step.id}`;
        parts.push(`### Scope\n\n${step.scope}`);
        parts.push(`### Acceptance\n\n${step.acceptance}`);
        parts.push(block(deliverableId, 'Artifact', step.deliverable ?? step.id));
      } else {
        parts.push(`### Scope\n\n${step.scope}`);
        parts.push(`### Acceptance\n\n${step.acceptance}`);
      }
    }
  }

  const source = parts.join('\n\n');
  const compiled = compileWorkflow(compileLangxWorkflow(source), { requireTasklistPlan: true });
  if (!isDeepStrictEqual(JSON.parse(JSON.stringify(compiled)), JSON.parse(JSON.stringify(definition)))) {
    throw new Error('这份 YAML 含有 LangX 不能无损往返的工作流结构');
  }
  return source;
}

export function serializeWorkflowDefinition({ id, initial, maxTransitions, states, designLocks, deliverables }: WorkflowDefinition) {
  return stringify({
    version: 1, id, initial, limits: { maxTransitions },
    ...(designLocks?.length ? { designLocks } : {}),
    ...(deliverables?.length ? { deliverables } : {}),
    states: Object.fromEntries(Object.values(states).map(state => {
      if (state.kind === 'final') return [state.id, { final: state.final }];
      if (state.kind === 'approval') return [state.id, { approval: state.approval, on: state.on }];
      const steps = state.steps.map(({ id, agent, task, scope, deliverable, acceptance, route, dependsOn, output }) => ({
        id, agent, task, scope, deliverable, acceptance, route, dependsOn, output,
      }));
      return [state.id, { steps, on: state.on }];
    })),
  }, { lineWidth: 0, aliasDuplicateObjects: false });
}

export function workflowPreviewSource(source: string, definition: WorkflowDefinition): string {
  const expected = JSON.parse(JSON.stringify(definition));
  const matches = (candidate: WorkflowDefinition) => isDeepStrictEqual(JSON.parse(JSON.stringify(candidate)), expected);
  try {
    const original = compileWorkflow(source);
    if (matches(original)) return source;

    const document = parseDocument(source);
    const updateAssignment = (path: (string | number)[], steps: Map<string, WorkflowStep>) => {
      const id = document.getIn([...path, 'id']);
      const step = typeof id === 'string' ? steps.get(id.trim()) : undefined;
      if (!step) return;
      if (document.getIn([...path, 'agent']) !== step.agent) document.setIn([...path, 'agent'], step.agent);
      if (!step.route) {
        document.deleteIn([...path, 'route']);
        return;
      }
      const { provider, model, reasoningEffort } = step.route;
      const routePath = [...path, 'route'];
      for (const [key, value] of Object.entries({ provider, model, reasoningEffort })) {
        const field = [...routePath, key];
        if (value === undefined) document.deleteIn(field);
        else if (document.getIn(field) !== value) document.setIn(field, value);
      }
    };
    for (const state of Object.values(definition.states)) {
      const path = ['states', state.id, 'steps'];
      const entries = document.getIn(path, true);
      if (!isSeq(entries)) continue;
      const steps = new Map(state.steps.map(step => [step.id, step]));
      for (const [index] of entries.items.entries()) {
        const entryPath = [...path, index];
        const branchesPath = [...entryPath, 'parallel', 'branches'];
        const branches = document.getIn(branchesPath, true);
        if (isSeq(branches)) {
          for (const [branch] of branches.items.entries()) updateAssignment([...branchesPath, branch], steps);
        } else updateAssignment(entryPath, steps);
      }
    }
    const updated = document.toString({ lineWidth: 0 });
    if (matches(compileWorkflow(updated))) return updated;
  } catch {
    // Older runs can carry source that differs from their stored definition.
  }
  return serializeWorkflowDefinition(definition);
}

export function describeWorkflowSource(source: string, definition: WorkflowDefinition, langxSource?: string): WorkflowSource {
  const yaml = workflowPreviewSource(source, definition);
  let canonicalLangxSource: string | undefined;
  if (langxSource === undefined) {
    try { canonicalLangxSource = renderLangxWorkflow(compileWorkflow(yaml, { requireTasklistPlan: true })); }
    catch { /* Older YAML may use fields or plans the LangX profile cannot express. */ }
  }
  return langxSource === undefined
    ? { source: yaml, sourceLanguage: 'yaml', ...(canonicalLangxSource ? { canonicalLangxSource } : {}) }
    : { source: langxSource, sourceLanguage: 'langx', compiledSource: yaml };
}
