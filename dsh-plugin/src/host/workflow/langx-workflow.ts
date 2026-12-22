import { stringify } from 'yaml';
import type { WorkflowVerdict } from '../../shared/workflow-types.js';
import { langxError, parseLangxMarkdown, type LangxSymbol, type LangxTerm } from './langx-markdown.js';
import { assertWorkflowTaskDetails, compileWorkflow } from './workflow-dsl.js';

export { langxWorkflowExample, langxWorkflowGuide } from './langx-workflow-guide.js';

const verdictEvents = ['pass', 'conditional_pass', 'fail'] as const;
const decisionEvents = ['approved', 'rejected'] as const;
const executionClauses = new Set(['In', 'Uses', 'Consumes', 'Produces', 'Verifies', 'DependsOn', 'On']);
const inputs = new Set(['Artifact', 'Evidence', 'Input', 'Criteria', 'Requirement', 'Context', 'Constraint', 'Design']);
const outputs = new Set(['Artifact', 'Evidence']);
type SymbolKind = LangxSymbol['kind'];

function slug(id: string) {
  return id.toLowerCase().replaceAll('_', '-');
}

function blockText(symbol: LangxSymbol) {
  return symbol.body ? `${symbol.heading}\n\n${symbol.body}` : symbol.heading;
}

function singleSymbol(term: LangxTerm, owner: LangxSymbol) {
  if (term.args.length) langxError(owner.line, `${term.name} 应引用一个符号`);
  return term.name;
}

function refs(symbol: LangxSymbol, clause: string) {
  return [...new Set(symbol.clauses.filter(term => term.name === clause).map(({ args }) => {
    if (args.length !== 1) langxError(symbol.line, `${clause} 需要一个符号参数`);
    return singleSymbol(args[0], symbol);
  }))];
}

function verdictEvent(condition: LangxTerm, owner: LangxSymbol, produced: string[], resolve: Resolve): WorkflowVerdict {
  const event = condition.name === 'Ok' ? 'pass' : condition.name === 'Warn' ? 'conditional_pass' : condition.name === 'Fail' ? 'fail' : undefined;
  if (!event || condition.args.length < 1 || condition.args.length > (event === 'fail' ? 2 : 1)) {
    langxError(owner.line, '裁决使用 Ok<Evidence>、Warn<Evidence> 和 Fail<Evidence, Reason>');
  }
  const report = singleSymbol(condition.args[0], owner);
  if (!produced.includes(report)) langxError(owner.line, `${report} 需要由此裁决节点通过 Produces 声明`);
  if (condition.args.length === 2) resolve(singleSymbol(condition.args[1], owner), owner, 'Reason');
  return event;
}

type Resolve = (id: string, owner: LangxSymbol, kind?: SymbolKind) => LangxSymbol;

export function compileLangxWorkflow(source: string): string {
  const { metadata, symbols } = parseLangxMarkdown(source);
  if (metadata.format !== 'langx.fsm' || metadata.version !== 1) {
    langxError(1, '需要 format: langx.fsm 和 version: 1');
  }
  for (const key of Object.keys(metadata)) {
    if (!['format', 'version', 'id', 'initial', 'maxTransitions', 'title'].includes(key)) langxError(1, `未知字段 ${key}`);
  }
  if (typeof metadata.id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(metadata.id)) langxError(1, 'id 须为小写连字符标识');
  if (typeof metadata.initial !== 'string') langxError(1, 'initial 须引用入口 Region 或 Decision');
  if (typeof metadata.maxTransitions !== 'number' || !Number.isSafeInteger(metadata.maxTransitions) || metadata.maxTransitions < 1) {
    langxError(1, 'maxTransitions 须为正整数');
  }

  const resolve: Resolve = (id, owner, kind) => {
    const found = symbols.get(id);
    if (!found) langxError(owner.line, `${owner.id} 引用了未声明的符号 ${id}`);
    if (kind && found.kind !== kind) langxError(owner.line, `${id} 须为 ${kind}`);
    return found;
  };
  const stateKinds = new Set(['Region', 'Decision', 'Accept', 'Reject']);
  const stateSymbols = [...symbols.values()].filter(node => stateKinds.has(node.kind));
  const initials = symbols.get(metadata.initial);
  if (initials?.kind !== 'Region' && initials?.kind !== 'Decision') langxError(1, 'initial 须引用已声明的 Region 或 Decision');
  const initial = slug(initials.id);
  const transitions = new Map<string, Record<string, string>>();
  const builtInFinals = new Set<'Accept' | 'Reject'>();

  function readTransitions(owner: LangxSymbol, events: readonly string[], produced: string[] = []) {
    const branches = new Map<string, string>();
    for (const term of owner.clauses.filter(({ name }) => name === 'On')) {
      if (term.args.length !== 2) langxError(owner.line, 'On 需要条件和目标两个参数');
      const event = owner.kind === 'Decision' ? singleSymbol(term.args[0], owner) : verdictEvent(term.args[0], owner, produced, resolve);
      if (!events.includes(event) || branches.has(event)) langxError(owner.line, `转换条件 ${event} 无效或重复`);
      const target = singleSymbol(term.args[1], owner);
      if (target === 'Accept' || target === 'Reject') builtInFinals.add(target);
      else if (!stateKinds.has(resolve(target, owner).kind)) langxError(owner.line, `${target} 需要是阶段、审批或终态`);
      branches.set(event, slug(target));
    }
    const missing = events.filter(event => !branches.has(event));
    if (missing.length) langxError(owner.line, `缺少转换 ${missing.join('、')}`);
    return Object.fromEntries(branches);
  }

  const producers = new Map<string, LangxSymbol>();
  const taskNodes = [...symbols.values()].filter(({ kind }) => kind === 'Task' || kind === 'Check');
  const regionOf = new Map<string, LangxSymbol>();
  const roleOf = new Map<string, string>();
  for (const node of symbols.values()) {
    const unknown = node.clauses.find(({ name }) => node.kind === 'Decision' ? name !== 'On'
      : (node.kind !== 'Task' && node.kind !== 'Check') || !executionClauses.has(name));
    if (unknown) langxError(node.line, `${node.kind} 块不支持 ${unknown.name}`);
  }
  for (const task of taskNodes) {
    const regions = refs(task, 'In');
    if (regions.length !== 1) langxError(task.line, '每个任务需要一个 In<Region>');
    regionOf.set(task.id, resolve(regions[0], task, 'Region'));
    const agents = refs(task, 'Uses');
    if (agents.length !== 1) langxError(task.line, '每个任务需要一个 Uses<Agent>');
    const agent = resolve(agents[0], task, 'Agent');
    if (!agent.body || /\s/.test(agent.body)) langxError(agent.line, 'Agent 标题下填写已保存的角色 ID');
    roleOf.set(task.id, agent.body);

    const produced = refs(task, 'Produces');
    if (!produced.length) langxError(task.line, '每个任务需要声明 Produces<Artifact> 或 Produces<Evidence>');
    if (produced.filter(id => resolve(id, task).kind === 'Artifact').length > 1) {
      langxError(task.line, '一个任务对应一项独立交付物。将配套文件与验收证据写在同一交付物中');
    }
    for (const id of produced) {
      const output = resolve(id, task);
      if (!outputs.has(output.kind)) langxError(task.line, `${id} 须为 Artifact 或 Evidence`);
      const producer = producers.get(id);
      if (producer) langxError(task.line, `${id} 已由 ${producer.id} 产出`);
      producers.set(id, task);
    }
  }

  const crossRegion: Array<{ consumer: LangxSymbol; producer: LangxSymbol }> = [];
  const deliverables: Array<{ outcome: string; producer: string }> = [];
  const emitted = new Map<string, unknown>();
  function addState(id: string, data: unknown, line?: number) {
    if (emitted.has(id)) langxError(line, `状态标识 ${id} 重复`);
    emitted.set(id, data);
  }

  function compileTask(task: LangxSymbol) {
    const region = regionOf.get(task.id)!;
    const consumed = refs(task, 'Consumes').map(id => {
      const input = resolve(id, task);
      if (!inputs.has(input.kind)) langxError(task.line, `${id} 的类型不能用于 Consumes`);
      if (outputs.has(input.kind) && !producers.has(id)) langxError(task.line, `${id} 缺少 Produces 声明`);
      return input;
    });
    const verifications = refs(task, 'Verifies').map(id => {
      const target = resolve(id, task);
      if (!inputs.has(target.kind)) langxError(task.line, `${id} 的类型不能用于 Verifies`);
      if (outputs.has(target.kind) && !producers.has(id)) langxError(task.line, `${id} 缺少 Produces 声明`);
      return target;
    });
    const dependencies = new Set(refs(task, 'DependsOn').map(id => {
      const dependency = resolve(id, task);
      if (!regionOf.has(id)) langxError(task.line, `${id} 不是任务或检查`);
      return dependency;
    }));
    for (const symbol of [...consumed, ...verifications]) {
      const producer = producers.get(symbol.id);
      if (producer) dependencies.add(producer);
    }
    const localDependencies: string[] = [];
    for (const producer of dependencies) {
      if (producer.id === task.id) langxError(task.line, `${task.id} 不能依赖自身`);
      if (regionOf.get(producer.id) === region) localDependencies.push(slug(producer.id));
      else crossRegion.push({ consumer: task, producer });
    }
    const produced = refs(task, 'Produces').map(id => resolve(id, task));
    const artifact = produced.find(node => node.kind === 'Artifact') ?? produced[0];
    deliverables.push({ outcome: artifact.heading, producer: `${slug(region.id)}/${slug(task.id)}` });
    const context = consumed.length ? `输入与前序产物\n\n${consumed.map(input => {
      const producer = producers.get(input.id);
      const source = producer && `${slug(regionOf.get(producer.id)!.id)}/${slug(producer.id)}`;
      return source ? `${blockText(input)}\n\n产出节点 ${source}` : blockText(input);
    }).join('\n\n')}` : '';
    return {
      id: slug(task.id), agent: roleOf.get(task.id)!,
      task: [blockText(task), context].filter(Boolean).join('\n\n'), scope: task.scope,
      deliverable: produced.map(blockText).join('\n\n'),
      acceptance: [task.acceptance, ...verifications.map(blockText)].filter(Boolean).join('\n\n'),
      dependsOn: localDependencies,
    };
  }

  for (const state of stateSymbols) {
    const id = slug(state.id);
    if (state.kind === 'Accept' || state.kind === 'Reject') {
      addState(id, { final: state.kind === 'Accept' ? 'success' : 'failure' }, state.line);
      continue;
    }
    if (state.kind === 'Decision') {
      const on = readTransitions(state, decisionEvents);
      transitions.set(id, on);
      addState(id, { approval: blockText(state), on }, state.line);
      continue;
    }
    const tasks = taskNodes.filter(task => regionOf.get(task.id) === state);
    const verdicts = tasks.filter(task => task.clauses.some(({ name }) => name === 'On'));
    if (verdicts.length !== 1 || verdicts[0].kind !== 'Check') langxError(state.line, '每个 Region 需要一个带有 On 转换的最终 Check');
    const verdict = verdicts[0];
    const stepIds = new Set<string>();
    const steps = [...tasks.filter(task => task !== verdict), verdict].map(task => {
      const step = compileTask(task);
      if (stepIds.has(step.id)) langxError(task.line, `任务标识 ${step.id} 重复`);
      stepIds.add(step.id);
      return task === verdict ? { ...step, output: 'verdict' } : step;
    });
    const on = readTransitions(verdict, verdictEvents, refs(verdict, 'Produces'));
    transitions.set(id, on);
    addState(id, { steps, on }, state.line);
  }
  for (const terminal of builtInFinals) addState(slug(terminal), { final: terminal === 'Accept' ? 'success' : 'failure' });

  // Cross-region dependencies can only use results from a mandatory predecessor.
  // ACEHarness schedules each region atomically and carries past results to the next region.
  const reachableWithout = new Map<string, Set<string>>();
  for (const { consumer, producer } of crossRegion) {
    const prerequisite = slug(regionOf.get(producer.id)!.id);
    const destination = slug(regionOf.get(consumer.id)!.id);
    let reachable = reachableWithout.get(prerequisite);
    if (!reachable) {
      reachable = new Set(initial !== prerequisite ? [initial] : []);
      for (const state of reachable) for (const target of Object.values(transitions.get(state) ?? {})) {
        if (target !== prerequisite) reachable.add(target);
      }
      reachableWithout.set(prerequisite, reachable);
    }
    if (reachable.has(destination)) langxError(consumer.line, `有路径跳过 ${producer.id} 的前置阶段，${consumer.id} 无法保证获得结果`);
  }

  const designLocks = [...symbols.values()].filter(node => node.kind === 'Constraint').map(blockText);
  const yaml = stringify({
    version: 1, id: metadata.id, initial, limits: { maxTransitions: metadata.maxTransitions },
    ...(designLocks.length ? { designLocks } : {}), deliverables, states: Object.fromEntries(emitted),
  }, { lineWidth: 0, aliasDuplicateObjects: false });
  try {
    assertWorkflowTaskDetails(compileWorkflow(yaml, { requireTasklistPlan: true }));
  } catch (error) {
    langxError(undefined, error instanceof Error ? error.message : String(error));
  }
  return yaml;
}
