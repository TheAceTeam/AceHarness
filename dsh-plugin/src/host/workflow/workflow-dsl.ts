import { parseDocument, visit } from 'yaml';

import type { WorkflowDefinition, WorkflowRoute, WorkflowState, WorkflowStep, WorkflowVerdict } from '../../shared/workflow-types.js';
import { readTasklistDeliverables } from '../tasklist.js';

const verdicts = ['pass', 'conditional_pass', 'fail'] as const;
const decisions = ['approved', 'rejected'] as const;
const taskDetails = ['scope', 'deliverable', 'acceptance'] as const;
const stepFields = ['id', 'agent', 'task', 'route', ...taskDetails] as const;

type Mapping = Record<string, unknown>;

function invalid(path: string, message: string): never {
  throw new Error(`${path}：${message}`);
}

function mapping(value: unknown, path: string, allowed?: readonly string[]): Mapping {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid(path, '应为映射');
  const result = value as Mapping;
  if (allowed) {
    for (const key of Object.keys(result)) {
      if (!allowed.includes(key)) invalid(`${path}.${key}`, '未知字段');
    }
  }
  return result;
}

function sequence(value: unknown, path: string, min = 1): unknown[] {
  if (!Array.isArray(value) || value.length < min) invalid(path, `应为至少包含 ${min} 项的列表`);
  return value;
}

function requiredText(value: unknown, path: string): string {
  if (typeof value !== 'string' || !value.trim()) invalid(path, '应为非空文本');
  return value.trim();
}

export function readDesignLocks(value: unknown, path: string): string[] {
  return [...new Set(sequence(value, path, 0).map((lock, index) => requiredText(lock, `${path}[${index}]`)))];
}

function identifier(value: unknown, path: string): string {
  const text = requiredText(value, path);
  if (!/^[a-z][a-z0-9-]*$/u.test(text)) invalid(path, '标识须以小写字母开头，且只包含小写字母、数字或连字符');
  return text;
}

export function readWorkflowRoute(value: unknown, path: string): WorkflowRoute {
  const route = mapping(value, path, ['provider', 'model', 'reasoningEffort']);
  return {
    provider: requiredText(route.provider, `${path}.provider`),
    model: requiredText(route.model, `${path}.model`),
    ...(route.reasoningEffort === undefined ? {} : { reasoningEffort: requiredText(route.reasoningEffort, `${path}.reasoningEffort`) }),
  };
}

function readStep(value: unknown, path: string): WorkflowStep {
  const step = mapping(value, path, [...stepFields, 'dependsOn', 'output']);
  if (step.output !== undefined && step.output !== 'verdict') invalid(`${path}.output`, '仅支持 verdict');
  const dependsOn = step.dependsOn === undefined ? [] : sequence(step.dependsOn, `${path}.dependsOn`, 0)
    .map((dependency, index) => identifier(dependency, `${path}.dependsOn[${index}]`));
  if (new Set(dependsOn).size !== dependsOn.length) invalid(`${path}.dependsOn`, '依赖重复');

  const result: WorkflowStep = {
    id: identifier(step.id, `${path}.id`),
    agent: requiredText(step.agent, `${path}.agent`),
    ...(step.route === undefined ? {} : { route: readWorkflowRoute(step.route, `${path}.route`) }),
    task: requiredText(step.task, `${path}.task`),
    dependsOn,
    output: step.output,
    wave: 0,
  };
  for (const field of taskDetails) {
    if (Object.hasOwn(step, field)) result[field] = requiredText(step[field], `${path}.${field}`);
  }
  return result;
}

function assignWaves(steps: WorkflowStep[], path: string): void {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const released = new Set<string>();
  for (const step of steps) {
    for (const dependency of step.dependsOn) {
      if (!byId.has(dependency)) invalid(`${path}.${step.id}.dependsOn`, `找不到步骤 ${dependency}`);
    }
  }

  for (let wave = 1; released.size < steps.length; wave += 1) {
    const ready = steps.filter((step) => !step.wave && step.dependsOn.every((id) => released.has(id)));
    if (!ready.length) invalid(path, '步骤依赖存在环');
    for (const step of ready) {
      step.wave = wave;
      released.add(step.id);
    }
  }

  const verdict = steps.at(-1);
  if (verdict?.output !== 'verdict' || steps.slice(0, -1).some((step) => step.output)) {
    invalid(path, '只允许最后一个步骤输出 verdict');
  }
  const ancestors = new Set(verdict.dependsOn);
  for (const id of ancestors) {
    for (const dependency of byId.get(id)!.dependsOn) ancestors.add(dependency);
  }
  if (ancestors.size !== steps.length - 1) invalid(path, '裁决步骤须等待所有执行步骤');
}

function readSteps(value: unknown, path: string, requireTasklistPlan: boolean): WorkflowStep[] {
  const entries = sequence(value, path).map((entry, index) => mapping(entry, `${path}[${index}]`));
  const dag = entries.some((entry) => Object.hasOwn(entry, 'dependsOn'));
  const usesParallelGroups = entries.some((entry) => Object.hasOwn(entry, 'parallel'));
  if (requireTasklistPlan && entries.length > 1 && !usesParallelGroups) {
    entries.forEach((entry, index) => {
      if (!Object.hasOwn(entry, 'dependsOn')) {
        invalid(`${path}[${index}].dependsOn`, '请显式填写实际前置任务。无前置依赖时填写 []');
      }
    });
  }
  const ids = new Set<string>();
  let previous: string[] = [];
  const steps = entries.flatMap((entry, index) => {
    const stepPath = `${path}[${index}]`;
    let segment: WorkflowStep[];
    if (Object.hasOwn(entry, 'parallel')) {
      if (dag) invalid(stepPath, '同一状态请统一使用 dependsOn 或 parallel 分组');
      mapping(entry, stepPath, ['parallel']);
      const blockPath = `${stepPath}.parallel`;
      const block = mapping(entry.parallel, blockPath, ['id', 'join', 'branches']);
      const id = identifier(block.id, `${blockPath}.id`);
      if (ids.has(id)) invalid(blockPath, `重复标识 ${id}`);
      ids.add(id);
      if (block.join !== 'all') invalid(`${blockPath}.join`, '仅支持 all');
      segment = sequence(block.branches, `${blockPath}.branches`, 2).map((branch, branchIndex) => {
        const branchPath = `${blockPath}.branches[${branchIndex}]`;
        mapping(branch, branchPath, stepFields);
        return readStep(branch, branchPath);
      });
    } else {
      segment = [readStep(entry, stepPath)];
    }
    for (const step of segment) {
      if (ids.has(step.id)) invalid(stepPath, `重复标识 ${step.id}`);
      ids.add(step.id);
      if (!dag) step.dependsOn = previous;
    }
    previous = segment.map((step) => step.id);
    return segment;
  });
  assignWaves(steps, path);
  return steps;
}

function readTransitions(value: unknown, path: string, keys: readonly string[]) {
  const transitions = mapping(value, path, keys);
  return Object.fromEntries(keys.map((key) => [key, identifier(transitions[key], `${path}.${key}`)]));
}

function readState(value: unknown, id: string, path: string, requireTasklistPlan: boolean): WorkflowState {
  const source = mapping(value, path);
  if (Object.hasOwn(source, 'final')) {
    mapping(source, path, ['final']);
    if (source.final !== 'success' && source.final !== 'failure') invalid(`${path}.final`, '应为 success 或 failure');
    return { id, kind: 'final', steps: [], on: {}, final: source.final };
  }
  if (Object.hasOwn(source, 'approval')) {
    mapping(source, path, ['approval', 'on']);
    return {
      id, kind: 'approval', steps: [],
      approval: requiredText(source.approval, `${path}.approval`),
      on: readTransitions(source.on, `${path}.on`, decisions),
    };
  }
  mapping(source, path, ['steps', 'on']);
  return {
    id, kind: 'steps',
    steps: readSteps(source.steps, `${path}.steps`, requireTasklistPlan),
    on: readTransitions(source.on, `${path}.on`, verdicts),
  };
}

function validateGraph(states: Map<string, WorkflowState>, initial: string): void {
  const start = states.get(initial);
  if (!start || start.kind === 'final') invalid('initial', '须引用已声明的非终态');

  const reverse = new Map([...states.keys()].map((id) => [id, [] as string[]]));
  const canFinish = new Set<string>();
  for (const state of states.values()) {
    if (state.kind === 'final') canFinish.add(state.id);
    for (const [event, target] of Object.entries(state.on)) {
      const predecessors = reverse.get(target);
      if (!predecessors) invalid(`states.${state.id}.on.${event}`, `找不到状态 ${target}`);
      predecessors.push(state.id);
    }
  }
  for (const id of canFinish) {
    for (const predecessor of reverse.get(id)!) canFinish.add(predecessor);
  }
  const reachable = new Set([initial]);
  for (const id of reachable) {
    for (const target of Object.values(states.get(id)!.on)) reachable.add(target);
  }
  for (const id of states.keys()) {
    if (!reachable.has(id)) invalid(`states.${id}`, '初始状态无法到达此状态');
    if (!canFinish.has(id)) invalid(`states.${id}`, '无法到达任何终态');
  }
}

export function compileWorkflow(source: string, { requireTasklistPlan = false } = {}): WorkflowDefinition {
  if (typeof source !== 'string') invalid('workflow', '应为 YAML 文本');
  const document = parseDocument(source, { version: '1.2', uniqueKeys: true, strict: true });
  const issue = document.errors[0] ?? document.warnings[0];
  if (issue) invalid('YAML', issue.message);
  visit(document, {
    Alias: () => invalid('YAML', '不支持别名'),
    Node: (_key, node) => {
      if (node.tag && !node.tag.startsWith('tag:yaml.org,2002:')) invalid('YAML', '不支持自定义标签');
    },
  });
  const root = mapping(document.toJS({ maxAliasCount: 0 }), 'workflow', ['version', 'id', 'initial', 'limits', 'states', 'designLocks', 'deliverables']);
  if (root.version !== 1) invalid('version', '仅支持版本 1');
  const id = identifier(root.id, 'id');
  const initial = identifier(root.initial, 'initial');
  const limits = mapping(root.limits, 'limits', ['maxTransitions']);
  const { maxTransitions } = limits;
  if (typeof maxTransitions !== 'number' || !Number.isSafeInteger(maxTransitions) || maxTransitions < 1) {
    invalid('limits.maxTransitions', '应为正整数');
  }
  const states = new Map(Object.entries(mapping(root.states, 'states')).map(([key, value]) => {
    const path = `states.${key}`;
    if (identifier(key, path) !== key) invalid(path, '标识不能包含空白');
    return [key, readState(value, key, path, requireTasklistPlan)] as const;
  }));
  validateGraph(states, initial);
  const designLocks = root.designLocks === undefined ? undefined : readDesignLocks(root.designLocks, 'designLocks');
  const deliverables = requireTasklistPlan || root.deliverables !== undefined
    ? readTasklistDeliverables(root.deliverables, new Set([...states.values()].flatMap(state => state.steps.map(step => `${state.id}/${step.id}`))))
    : undefined;
  return {
    version: 1, id, initial, maxTransitions, states: Object.fromEntries(states),
    ...(designLocks?.length ? { designLocks } : {}), ...(deliverables ? { deliverables } : {}),
  };
}

export function assertWorkflowTaskDetails(definition: WorkflowDefinition): void {
  const incomplete = Object.values(definition.states).flatMap(({ id, steps }) => steps.flatMap(step => {
    const missing = taskDetails.filter(field => !step[field]?.trim());
    return missing.length ? [`${id}/${step.id} (${missing.join(', ')})`] : [];
  }));
  if (incomplete.length) invalid('steps', `请为每个节点补齐执行范围、交付物和可验证的验收条件：${incomplete.join('、')}`);
}

export function parseWorkflowVerdict(output: string): WorkflowVerdict {
  const text = output.trim();
  const blocks = [...text.matchAll(/```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```/gi)];
  const payload = blocks.at(-1)?.[1] ?? text;
  try {
    const parsed: unknown = JSON.parse(payload);
    if (parsed && typeof parsed === 'object' && 'verdict' in parsed) {
      const verdict = verdicts.find((key) => key === parsed.verdict);
      if (verdict) return verdict;
    }
  } catch {
    // All malformed or missing verdicts take the same interruption path.
  }
  throw new Error('裁决步骤须返回 JSON verdict，值为 pass、conditional_pass 或 fail');
}
