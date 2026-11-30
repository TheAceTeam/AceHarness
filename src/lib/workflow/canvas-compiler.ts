import {
  stateMachineWorkflowSchema,
  type StateMachineWorkflowConfig,
  type StateMachineState,
  type StateTransition,
  type WorkflowStep,
} from '@/lib/core/schemas';
import {
  legacyLightweightToCanvas,
  stateMachineToCanvas,
  workflowCanvasDocumentSchema,
  type WorkflowCanvasDocument,
  type WorkflowCanvasEdge,
  type WorkflowCanvasNode,
} from '@/lib/workflow/canvas-contract';

export interface CanvasCompileDiagnostic {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  path?: Array<string | number>;
  nodeId?: string;
  edgeId?: string;
}

export interface CanvasNodeExecutionMapping {
  canvasNodeId: string;
  stateId: string;
  stepId?: string;
}

export interface CanvasEdgeExecutionMapping {
  canvasEdgeId: string;
  source: string;
  target: string;
  stateTransition?: { stateId: string; transitionIndex: number };
}

export interface CanvasRunSnapshot {
  schemaVersion: 1;
  sourceHash: string;
  compiledAt: string;
  config: StateMachineWorkflowConfig;
  nodeMappings: CanvasNodeExecutionMapping[];
  edgeMappings: CanvasEdgeExecutionMapping[];
}

export interface CanvasCompileResult {
  ok: boolean;
  config?: StateMachineWorkflowConfig;
  snapshot?: CanvasRunSnapshot;
  diagnostics: CanvasCompileDiagnostic[];
}

export interface CanvasCompileOptions {
  workflowName?: string;
  workflowDescription?: string;
  now?: string;
  lightweight?: boolean;
}

function diagnostic(
  message: string,
  details: Omit<CanvasCompileDiagnostic, 'message'>,
): CanvasCompileDiagnostic {
  return { message, ...details };
}

function diagnosticPath(path: readonly PropertyKey[]): Array<string | number> {
  return path.filter((part): part is string | number => typeof part === 'string' || typeof part === 'number');
}

function clone<T>(value: T): T {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value)) as T;
}

function freezeDeep<T>(value: T): T {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const child of Object.values(value as Record<string, unknown>)) freezeDeep(child);
  return value;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([left], [right]) => left.localeCompare(right));
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`).join(',')}}`;
}

function hash(value: unknown): string {
  let result = 2166136261;
  for (const char of stableStringify(value)) {
    result ^= char.charCodeAt(0);
    result = Math.imul(result, 16777619);
  }
  return (result >>> 0).toString(16).padStart(8, '0');
}

function topologicalOrder(document: WorkflowCanvasDocument): WorkflowCanvasNode[] {
  const nodes = new Map(document.nodes.map((node) => [node.id, node]));
  const incoming = new Map(document.nodes.map((node) => [node.id, 0]));
  const outgoing = new Map<string, string[]>();
  for (const edge of document.edges) {
    incoming.set(edge.target, (incoming.get(edge.target) || 0) + 1);
    outgoing.set(edge.source, [...(outgoing.get(edge.source) || []), edge.target]);
  }
  const queue = document.nodes.filter((node) => incoming.get(node.id) === 0).map((node) => node.id);
  const result: WorkflowCanvasNode[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    const node = nodes.get(id);
    if (node) result.push(node);
    for (const target of outgoing.get(id) || []) {
      const next = (incoming.get(target) || 0) - 1;
      incoming.set(target, next);
      if (next === 0) queue.push(target);
    }
  }
  return result;
}

function edgeMap(document: WorkflowCanvasDocument): Map<string, WorkflowCanvasEdge[]> {
  const result = new Map<string, WorkflowCanvasEdge[]>();
  for (const edge of document.edges) result.set(edge.source, [...(result.get(edge.source) || []), edge]);
  return result;
}

function toStep(node: WorkflowCanvasNode, stateId: string): WorkflowStep {
  const original = node.executionData?.step as WorkflowStep | undefined;
  const base = {
    ...original,
    id: node.id,
    name: node.title,
    task: node.description || node.title,
    agent: node.agent?.name || '',
    skills: node.agent?.skills || [],
  } as WorkflowStep & Record<string, unknown>;

  if (node.kind === 'script') {
    return {
      ...base,
      type: 'script',
      script: {
        interpreter: node.script!.interpreter as any,
        source: node.script!.command,
        ...(node.script!.timeoutSeconds ? { timeoutMs: node.script!.timeoutSeconds * 1000 } : {}),
        onFailure: node.script!.onFailure === 'continue'
          ? { action: 'continue' as const }
          : { action: 'stop' as const },
      },
    } as WorkflowStep;
  }
  if (node.kind === 'subworkflow') {
    return {
      ...base,
      type: 'subworkflow',
      workflow: node.subworkflow!.workflowRef,
      subworkflow: {
        configFile: node.subworkflow!.workflowRef,
        workflowMode: node.subworkflow!.workflowMode,
        version: node.subworkflow!.version,
        snapshotPolicy: node.subworkflow!.snapshotPolicy,
        inputMapping: node.subworkflow!.inputMapping || {},
        outputMapping: node.subworkflow!.outputMapping || {},
        onFailure: node.subworkflow!.onFailure || 'stop',
        inputs: { context: 'custom' },
        result: {},
        runtime: {},
      },
      inputMapping: node.subworkflow!.inputMapping || {},
      outputMapping: node.subworkflow!.outputMapping || {},
      onFailure: node.subworkflow!.onFailure || 'stop',
    } as WorkflowStep;
  }
  if (node.kind !== 'agent') throw new Error(`节点不能编译为步骤：${node.kind}`);
  return {
    ...base,
    type: 'agent',
    ...(node.agent?.mcpServers !== undefined ? { mcpServers: node.agent.mcpServers } : {}),
    ...(node.agent?.review ? { review: clone(node.agent.review) } : {}),
    executionRef: { stateId, stepId: node.id },
  } as WorkflowStep;
}

type StateParallelGroup = NonNullable<StateMachineState['parallelGroups']>[number];
type StateJoinPolicy = NonNullable<StateParallelGroup['joinPolicy']>;

function joinPolicyForNode(node: WorkflowCanvasNode): StateJoinPolicy {
  const join = node.join;
  return {
    mode: join?.policy || 'all',
    ...(join?.quorum ? { quorum: join.quorum } : {}),
    ...(join?.timeoutSeconds ? { timeoutMinutes: Math.ceil(join.timeoutSeconds / 60) } : {}),
    ...((join?.policy === 'any' || join?.policy === 'quorum') ? { onUnjoinedBranches: 'stop' as const } : {}),
  };
}

function compileLinearCanvas(
  document: WorkflowCanvasDocument,
  options: CanvasCompileOptions,
): { config: StateMachineWorkflowConfig; nodeMappings: CanvasNodeExecutionMapping[]; edgeMappings: CanvasEdgeExecutionMapping[] } {
  const ordered = topologicalOrder(document);
  const byId = new Map(document.nodes.map((node) => [node.id, node]));
  const outgoing = edgeMap(document);
  const executable = ordered.filter((node) => ['agent', 'script', 'subworkflow'].includes(node.kind));
  const steps = executable.map((node) => toStep(node, 'canvas-main')) as Array<WorkflowStep & Record<string, unknown>>;
  const parallelGroups: Array<{ id: string; name: string; joinPolicy: Record<string, unknown> }> = [];
  const nodeMappings: CanvasNodeExecutionMapping[] = executable.map((node) => ({ canvasNodeId: node.id, stateId: 'canvas-main', stepId: node.id }));

  for (const branch of document.nodes.filter((node) => node.kind === 'branch')) {
    const successors = outgoing.get(branch.id) || [];
    const branchNodes = new Set<string>();
    const queue = successors.map((edge) => edge.target);
    let join: WorkflowCanvasNode | undefined;
    while (queue.length) {
      const currentId = queue.shift()!;
      if (branchNodes.has(currentId)) continue;
      const current = byId.get(currentId);
      if (!current) continue;
      if (current.kind === 'join') {
        join ||= current;
        continue;
      }
      branchNodes.add(current.id);
      for (const edge of outgoing.get(current.id) || []) queue.push(edge.target);
    }
    const policy = join ? joinPolicyForNode(join) : { mode: 'all' };
    const groupId = `canvas-parallel:${branch.id}`;
    for (const step of steps) {
      const sourceNode = byId.get(step.id!);
      if (!sourceNode || !branchNodes.has(sourceNode.id)) continue;
      const branchEdge = successors.find((edge) => edge.target === sourceNode.id)
        || document.edges.find((edge) => edge.target === sourceNode.id && branchNodes.has(edge.source));
      step.parallelGroup = groupId;
      step.concurrency = {
        groupId,
        branchId: branchEdge?.id || sourceNode.id,
        joinPolicy: policy,
      } as WorkflowStep['concurrency'];
    }
    parallelGroups.push({ id: groupId, name: branch.title, joinPolicy: policy });
  }

  const state: StateMachineState = {
    id: 'canvas-main',
    name: options.workflowName || document.metadata?.title || 'Canvas Workflow',
    description: options.workflowDescription || document.metadata?.description,
    steps,
    transitions: [],
    isInitial: true,
    isFinal: true,
    parallelGroups: parallelGroups as StateMachineState['parallelGroups'],
  };
  const config = {
    workflow: {
      name: state.name,
      description: state.description,
      mode: 'state-machine' as const,
      states: [state],
      maxTransitions: 50,
      supervisor: { enabled: true, agent: 'default-supervisor', stageReviewEnabled: true, stageReviewAsync: true, checkpointAdviceEnabled: true, scoringEnabled: true, experienceEnabled: true },
      ...(options.lightweight ? { lightweight: { editor: 'canvas' as const, version: 1 as const } } : {}),
      humanHelp: { enabled: false, supervisorReviewEnabled: true, blockUntilAnswered: true, defaultSelectionMode: 'single' as const },
      concurrency: { enabled: steps.some((step) => Boolean(step.parallelGroup)), agentInstances: [], channels: [], joinPolicies: {} },
    },
    context: {},
  } as StateMachineWorkflowConfig;
  const edgeMappings: CanvasEdgeExecutionMapping[] = document.edges.map((edge) => ({ canvasEdgeId: edge.id, source: edge.source, target: edge.target }));
  return { config, nodeMappings, edgeMappings };
}

function compileStateGroups(
  document: WorkflowCanvasDocument,
  options: CanvasCompileOptions,
): { config: StateMachineWorkflowConfig; nodeMappings: CanvasNodeExecutionMapping[]; edgeMappings: CanvasEdgeExecutionMapping[] } {
  const byId = new Map(document.nodes.map((node) => [node.id, node]));
  const stateGroups = (document.groups || []).filter((group) => group.kind === 'state' && group.stateRef);
  const states: StateMachineState[] = [];
  const nodeMappings: CanvasNodeExecutionMapping[] = [];
  const stateRefToName = new Map<string, string>();
  for (const group of stateGroups) {
    const stateNode = byId.get(group.stateRef!);
    const stateId = group.stateRef!;
    const steps = group.nodeIds.map((nodeId) => byId.get(nodeId)).filter((node): node is WorkflowCanvasNode => Boolean(node)).map((node) => {
      nodeMappings.push({ canvasNodeId: node.id, stateId, stepId: node.id });
      const compiledStep = toStep(node, stateId);
      const sourceStep = node.executionData?.step;
      if (!sourceStep || typeof sourceStep !== 'object') return compiledStep;
      const original = sourceStep as WorkflowStep;
      const merged = { ...original, ...compiledStep, id: node.id, name: node.title, task: node.description || original.task } as WorkflowStep;
      if (original.script) merged.script = clone(original.script);
      if (original.review) merged.review = clone(original.review);
      if (original.subworkflow) merged.subworkflow = clone(original.subworkflow);
      if (original.inputs) merged.inputs = clone(original.inputs);
      if (original.result) merged.result = clone(original.result);
      if (original.runtime) merged.runtime = clone(original.runtime);
      return merged;
    });
    const sourceState = group.executionData?.state;
    const stateBase = sourceState && typeof sourceState === 'object' ? sourceState as StateMachineState : undefined;
    const stateName = stateNode?.title || group.title;
    stateRefToName.set(stateId, stateName);
    states.push({
      ...(stateBase || {}),
      id: stateId,
      name: stateName,
      description: stateNode?.description,
      steps,
      transitions: [],
      isInitial: false,
      isFinal: false,
      reviewPolicy: group.reviewPolicy as StateMachineState['reviewPolicy'] || stateBase?.reviewPolicy,
      executionMode: group.executionMode,
    });
  }
  const transitionsByState = new Map<string, StateTransition[]>();
  const edgeMappings: CanvasEdgeExecutionMapping[] = [];
  const start = document.nodes.find((node) => node.kind === 'start');
  const end = document.nodes.find((node) => node.kind === 'end');
  for (const edge of document.edges) {
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    const sourceState = source?.kind === 'state' ? source.id : undefined;
    const targetState = target?.kind === 'state' ? target.id : undefined;
    if (sourceState && targetState) {
      const transition: StateTransition = {
        to: stateRefToName.get(targetState) || targetState,
        condition: edge.conditionData && typeof edge.conditionData === 'object'
          ? edge.conditionData as StateTransition['condition']
          : edge.condition ? { custom: edge.condition } : {},
        priority: edge.order ?? 100,
        label: edge.label,
      };
      const list = transitionsByState.get(sourceState) || [];
      list.push(transition);
      transitionsByState.set(sourceState, list);
      edgeMappings.push({ canvasEdgeId: edge.id, source: edge.source, target: edge.target, stateTransition: { stateId: sourceState, transitionIndex: list.length - 1 } });
    } else {
      edgeMappings.push({ canvasEdgeId: edge.id, source: edge.source, target: edge.target });
    }
    if (start && source?.id === start.id && target?.kind === 'state') {
      const state = states.find((item) => item.id === target.id);
      if (state) state.isInitial = true;
    }
    if (end && target?.id === end.id && source?.kind === 'state') {
      const state = states.find((item) => item.id === source.id);
      if (state) state.isFinal = true;
    }
  }
  for (const group of document.groups || []) {
    if (group.kind !== 'parallel' || !group.stateRef) continue;
    const state = states.find((candidate) => candidate.id === group.stateRef);
    if (!state) continue;
    const sourceGroup = group.executionData?.parallelGroup;
    const rawPolicy = sourceGroup && typeof sourceGroup === 'object'
      ? (sourceGroup as StateParallelGroup).joinPolicy
      : group.joinPolicy;
    const joinPolicy: StateJoinPolicy | undefined = rawPolicy
      ? { mode: rawPolicy.mode || 'all', quorum: rawPolicy.quorum, timeoutMinutes: rawPolicy.timeoutMinutes, onTimeout: rawPolicy.onTimeout }
      : undefined;
    const parallelGroup: StateParallelGroup = sourceGroup && typeof sourceGroup === 'object'
      ? { ...(sourceGroup as StateParallelGroup), joinPolicy }
      : { id: group.id, name: group.title, joinPolicy };
    const existing = state.parallelGroups || [];
    if (!existing.some((candidate) => candidate.id === parallelGroup.id)) {
      state.parallelGroups = [...existing, parallelGroup];
    }
  }
  for (const state of states) state.transitions = transitionsByState.get(state.id || '') || [];
  const config = {
    workflow: {
      name: options.workflowName || document.metadata?.title || 'State Machine Workflow',
      description: options.workflowDescription || document.metadata?.description,
      mode: 'state-machine' as const,
      states,
      maxTransitions: 50,
      supervisor: { enabled: true, agent: 'default-supervisor', stageReviewEnabled: true, stageReviewAsync: true, checkpointAdviceEnabled: true, scoringEnabled: true, experienceEnabled: true },
      ...(options.lightweight ? { lightweight: { editor: 'canvas' as const, version: 1 as const } } : {}),
      humanHelp: { enabled: false, supervisorReviewEnabled: true, blockUntilAnswered: true, defaultSelectionMode: 'single' as const },
      concurrency: { enabled: states.some((state) => state.executionMode === 'parallel'), agentInstances: [], channels: [], joinPolicies: {} },
    },
    context: {},
  } as StateMachineWorkflowConfig;
  return { config, nodeMappings, edgeMappings };
}

export function compileCanvasDocument(
  source: WorkflowCanvasDocument,
  options: CanvasCompileOptions = {},
): CanvasCompileResult {
  const parsed = workflowCanvasDocumentSchema.safeParse(source);
  if (!parsed.success) {
    return {
      ok: false,
      diagnostics: parsed.error.issues.map((issue) => diagnostic(issue.message, {
        severity: 'error',
        code: 'canvas-validation',
        path: diagnosticPath(issue.path),
        nodeId: typeof issue.path[1] === 'number' && issue.path[0] === 'nodes' ? source.nodes[issue.path[1]]?.id : undefined,
        edgeId: typeof issue.path[1] === 'number' && issue.path[0] === 'edges' ? source.edges[issue.path[1]]?.id : undefined,
      })),
    };
  }
  const document = parsed.data;
  try {
    const compiled = document.groups?.some((group) => group.kind === 'state')
      ? compileStateGroups(document, options)
      : compileLinearCanvas(document, options);
    const now = options.now || new Date().toISOString();
    const sourceHash = hash(document);
    const snapshot = freezeDeep({
      schemaVersion: 1 as const,
      sourceHash,
      compiledAt: now,
      config: clone(compiled.config),
      nodeMappings: clone(compiled.nodeMappings),
      edgeMappings: clone(compiled.edgeMappings),
    });
    return { ok: true, config: clone(compiled.config), snapshot, diagnostics: [] };
  } catch (error) {
    return { ok: false, diagnostics: [diagnostic(error instanceof Error ? error.message : String(error), { severity: 'error', code: 'canvas-compile' })] };
  }
}

export function compileLegacyWorkflow(
  config: StateMachineWorkflowConfig,
  options: CanvasCompileOptions = {},
): CanvasCompileResult {
  try {
    const isCanvasLightweight = config.workflow.lightweight?.editor === 'canvas';
    const document = config.workflow.profile && !isCanvasLightweight
      ? legacyLightweightToCanvas(config)
      : stateMachineToCanvas(config);
    return compileCanvasDocument(document, {
      ...options,
      lightweight: Boolean(config.workflow.profile) || isCanvasLightweight,
    });
  } catch (error) {
    return { ok: false, diagnostics: [diagnostic(error instanceof Error ? error.message : String(error), { severity: 'error', code: 'legacy-migration' })] };
  }
}

export function validateCompiledStateMachine(config: StateMachineWorkflowConfig): CanvasCompileDiagnostic[] {
  const result = stateMachineWorkflowSchema.safeParse(config);
  if (result.success) return [];
  return result.error.issues.map((issue) => diagnostic(issue.message, { severity: 'error', code: 'state-machine-validation', path: diagnosticPath(issue.path) }));
}
