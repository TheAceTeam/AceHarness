import { z } from 'zod';
import type {
  StateMachineState,
  StateMachineWorkflowConfig,
  WorkflowStep,
} from '@/lib/core/schemas';
import { LIGHTWEIGHT_WORKFLOW_PROFILE } from '@/lib/workflow/lightweight';

export const canvasExecutionProfileSchema = z.literal('state-machine-canonical');
export type CanvasExecutionProfile = z.infer<typeof canvasExecutionProfileSchema>;

export const canvasNodeKindSchema = z.enum([
  'start',
  'state',
  'agent',
  'script',
  'subworkflow',
  'branch',
  'join',
  'end',
]);
export type CanvasNodeKind = z.infer<typeof canvasNodeKindSchema>;

const canvasPositionSchema = z.object({ x: z.number().finite(), y: z.number().finite() });

const executionDataSchema = z.record(z.string(), z.unknown());

export const supervisorReviewSchema = z.object({
  reviewEnabled: z.boolean().default(false),
  scoreThreshold: z.number().int().min(0).max(100).default(60),
  maxIterations: z.number().int().min(1).max(100).default(3),
  noProgressLimit: z.number().int().min(1).max(20).default(2),
  onExhausted: z.enum(['escalate', 'fail', 'continue']).default('escalate'),
});
export type SupervisorReview = z.infer<typeof supervisorReviewSchema>;

const canvasAgentSchema = z.object({
  name: z.string().trim().min(1, 'Agent 名称不能为空'),
  model: z.string().trim().min(1).optional(),
  effort: z.string().trim().min(1).optional(),
  skills: z.array(z.string().trim().min(1)).default([]),
  mcpServers: z.array(z.string().trim().min(1)).optional(),
  review: supervisorReviewSchema.default({
    reviewEnabled: false,
    scoreThreshold: 60,
    maxIterations: 3,
    noProgressLimit: 2,
    onExhausted: 'escalate',
  }),
});

const canvasSubworkflowSchema = z.object({
  workflowRef: z.string().trim().min(1, '子工作流引用不能为空'),
  workflowMode: z.enum(['lightweight', 'state-machine']),
  version: z.string().trim().min(1).optional(),
  snapshotPolicy: z.enum(['latest-compatible', 'pin-version', 'pin-content-hash']).default('pin-content-hash'),
  inputMapping: z.record(z.string(), z.string()).default({}),
  outputMapping: z.record(z.string(), z.string()).default({}),
  onFailure: z.enum(['stop', 'continue', 'transition']).default('stop'),
});

const canvasScriptSchema = z.object({
  interpreter: z.string().trim().min(1),
  command: z.string().trim().min(1),
  workingDirectory: z.string().trim().min(1).optional(),
  timeoutSeconds: z.number().int().min(1).optional(),
  onFailure: z.enum(['stop', 'continue', 'transition']).default('stop'),
});

const canvasBranchSchema = z.object({
  outputNames: z.array(z.string().trim().min(1)).min(2, '并发分支至少需要两个出口'),
  concurrent: z.literal(true),
});

const canvasJoinSchema = z.object({
  policy: z.enum(['all', 'any', 'quorum', 'manual']).default('all'),
  quorum: z.number().int().min(1).optional(),
  timeoutSeconds: z.number().int().min(1).optional(),
});

export const workflowCanvasNodeSchema = z.object({
  id: z.string().trim().min(1),
  kind: canvasNodeKindSchema,
  title: z.string().trim().min(1, '节点标题不能为空'),
  description: z.string().optional(),
  position: canvasPositionSchema,
  size: z.object({ width: z.number().positive(), height: z.number().positive() }).optional(),
  executionRef: z.object({ stateId: z.string().trim().min(1).optional(), stepId: z.string().trim().min(1).optional() }).optional(),
  executionData: executionDataSchema.optional(),
  agent: canvasAgentSchema.optional(),
  subworkflow: canvasSubworkflowSchema.optional(),
  script: canvasScriptSchema.optional(),
  branch: canvasBranchSchema.optional(),
  join: canvasJoinSchema.optional(),
  stateRef: z.string().trim().min(1).optional(),
  visual: z.object({
    category: z.enum(['trigger', 'agent', 'integration', 'review', 'delivery']).optional(),
    icon: z.string().trim().min(1).optional(),
    tags: z.array(z.string().trim().min(1)).default([]),
    collapsed: z.boolean().optional(),
  }).optional(),
});
export type WorkflowCanvasNode = z.input<typeof workflowCanvasNodeSchema>;
export type ParsedWorkflowCanvasNode = z.output<typeof workflowCanvasNodeSchema>;

export const workflowCanvasEdgeSchema = z.object({
  id: z.string().trim().min(1),
  source: z.string().trim().min(1),
  target: z.string().trim().min(1),
  kind: z.enum(['default', 'success', 'failure', 'condition', 'always']).default('default'),
  label: z.string().optional(),
  condition: z.string().optional(),
  conditionData: z.unknown().optional(),
  order: z.number().int().nonnegative().optional(),
});
export type WorkflowCanvasEdge = z.input<typeof workflowCanvasEdgeSchema>;

export const workflowCanvasGroupSchema = z.object({
  id: z.string().trim().min(1),
  kind: z.enum(['state', 'parallel']),
  title: z.string().trim().min(1),
  nodeIds: z.array(z.string().trim().min(1)),
  stateRef: z.string().trim().min(1).optional(),
  reviewPolicy: z.unknown().optional(),
  joinPolicy: z.object({
    mode: z.enum(['all', 'any', 'quorum', 'manual']).default('all'),
    quorum: z.number().int().min(1).optional(),
    timeoutMinutes: z.number().min(1).optional(),
    onTimeout: z.enum(['continue', 'fail', 'manual-review']).optional(),
  }).optional(),
  executionData: executionDataSchema.optional(),
  executionMode: z.enum(['sequential', 'parallel']).optional(),
  position: canvasPositionSchema.optional(),
});
export type WorkflowCanvasGroup = z.input<typeof workflowCanvasGroupSchema>;

const canvasMetadataSchema = z.object({
  title: z.string().optional(),
  description: z.string().optional(),
  viewport: z.object({ x: z.number(), y: z.number(), zoom: z.number().positive() }).optional(),
  updatedAt: z.string().optional(),
  legacyProjection: z.boolean().optional(),
}).optional();

export const workflowCanvasDocumentSchema = z.object({
  schemaVersion: z.literal(1),
  executionProfile: canvasExecutionProfileSchema,
  nodes: z.array(workflowCanvasNodeSchema).min(2),
  edges: z.array(workflowCanvasEdgeSchema),
  groups: z.array(workflowCanvasGroupSchema).optional(),
  metadata: canvasMetadataSchema,
}).superRefine((document, ctx) => {
  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();
  const addIssue = (path: (string | number)[], message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });

  document.nodes.forEach((node, index) => {
    if (nodeIds.has(node.id)) addIssue(['nodes', index, 'id'], `节点 ID 重复：${node.id}`);
    nodeIds.add(node.id);
    if (node.kind === 'agent' && !node.agent) addIssue(['nodes', index, 'agent'], 'Agent 节点必须配置 Agent');
    if (node.kind !== 'agent' && node.agent) addIssue(['nodes', index, 'agent'], '只有 Agent 节点可以配置 agent');
    if (node.kind === 'script' && !node.script) addIssue(['nodes', index, 'script'], 'Script 节点必须配置脚本');
    if (node.kind !== 'script' && node.script) addIssue(['nodes', index, 'script'], '只有 Script 节点可以配置 script');
    if (node.kind === 'subworkflow' && !node.subworkflow) addIssue(['nodes', index, 'subworkflow'], 'Subworkflow 节点必须配置子工作流');
    if (node.kind !== 'subworkflow' && node.subworkflow) addIssue(['nodes', index, 'subworkflow'], '只有 Subworkflow 节点可以配置 subworkflow');
    if (node.kind === 'branch' && !node.branch) addIssue(['nodes', index, 'branch'], 'Branch 节点必须配置并发出口');
    if (node.kind !== 'branch' && node.branch) addIssue(['nodes', index, 'branch'], '只有 Branch 节点可以配置 branch');
    if (node.kind === 'join' && !node.join) addIssue(['nodes', index, 'join'], 'Join 节点必须配置汇合策略');
    if (node.kind !== 'join' && node.join) addIssue(['nodes', index, 'join'], '只有 Join 节点可以配置 join');
    if (node.kind === 'state' && !node.stateRef) addIssue(['nodes', index, 'stateRef'], 'State 节点必须配置 stateRef');
  });

  const starts = document.nodes.filter((node) => node.kind === 'start');
  const ends = document.nodes.filter((node) => node.kind === 'end');
  if (!document.metadata?.legacyProjection && starts.length !== 1) addIssue(['nodes'], '画布必须有且只有一个 Start 节点');
  if (!document.metadata?.legacyProjection && ends.length !== 1) addIssue(['nodes'], '画布必须有且只有一个 End 节点');

  document.edges.forEach((edge, index) => {
    if (edgeIds.has(edge.id)) addIssue(['edges', index, 'id'], `边 ID 重复：${edge.id}`);
    edgeIds.add(edge.id);
    if (!nodeIds.has(edge.source)) addIssue(['edges', index, 'source'], `边的源节点不存在：${edge.source}`);
    if (!nodeIds.has(edge.target)) addIssue(['edges', index, 'target'], `边的目标节点不存在：${edge.target}`);
    if (!document.metadata?.legacyProjection && edge.source === edge.target) addIssue(['edges', index], '画布不允许自连接');
    if (nodeIds.has(edge.source) && nodeIds.has(edge.target)) {
      outgoing.set(edge.source, [...(outgoing.get(edge.source) || []), edge.target]);
      incoming.set(edge.target, [...(incoming.get(edge.target) || []), edge.source]);
    }
  });

  // Legacy state-machine projections can contain self-transitions, cycles, or
  // no explicit initial/final state. They remain an adapter view until the
  // user opts into the canonical Canvas topology rules.
  if (document.metadata?.legacyProjection) return;

  const start = starts[0];
  const end = ends[0];
  if (start) {
    if ((incoming.get(start.id) || []).length) addIssue(['nodes', document.nodes.indexOf(start)], 'Start 节点不能有入边');
    if (!(outgoing.get(start.id) || []).length) addIssue(['nodes', document.nodes.indexOf(start)], 'Start 节点必须有出边');
  }
  if (end) {
    if ((outgoing.get(end.id) || []).length) addIssue(['nodes', document.nodes.indexOf(end)], 'End 节点不能有出边');
    if (!(incoming.get(end.id) || []).length) addIssue(['nodes', document.nodes.indexOf(end)], 'End 节点必须有入边');
  }

  document.nodes.forEach((node, index) => {
    const outCount = (outgoing.get(node.id) || []).length;
    const inCount = (incoming.get(node.id) || []).length;
    if (node.kind === 'branch' && outCount < 2) addIssue(['nodes', index], 'Branch 节点必须连接至少两个并发出口');
    if (node.kind === 'join' && inCount < 2) addIssue(['nodes', index], 'Join 节点必须接收至少两个并发分支');
    if (node.kind === 'join' && node.join?.policy === 'quorum' && (!node.join.quorum || node.join.quorum > inCount)) {
      addIssue(['nodes', index, 'join', 'quorum'], 'Join quorum 必须不大于实际入边数量');
    }
  });

  const visit = (startId: string, graph: Map<string, string[]>) => {
    const seen = new Set<string>();
    const queue = [startId];
    while (queue.length) {
      const current = queue.shift()!;
      if (seen.has(current)) continue;
      seen.add(current);
      queue.push(...(graph.get(current) || []));
    }
    return seen;
  };
  const containedNodeIds = new Set(document.groups?.flatMap((group) => group.nodeIds) || []);
  if (start) {
    const reachable = visit(start.id, outgoing);
    document.nodes.forEach((node, index) => {
      if (containedNodeIds.has(node.id)) return;
      if (!reachable.has(node.id)) addIssue(['nodes', index], `节点不可从 Start 到达：${node.id}`);
    });
  }
  if (end) {
    const canReachEnd = visit(end.id, incoming);
    document.nodes.forEach((node, index) => {
      if (containedNodeIds.has(node.id)) return;
      if (!canReachEnd.has(node.id)) addIssue(['nodes', index], `节点没有路径到 End：${node.id}`);
    });
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visitCycle = (id: string) => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    const cycle = (outgoing.get(id) || []).some(visitCycle);
    visiting.delete(id);
    visited.add(id);
    return cycle;
  };
  if ([...nodeIds].some(visitCycle)) addIssue(['edges'], '画布图必须是无环图');

  document.groups?.forEach((group, index) => {
    const groupNodeIds = new Set<string>();
    group.nodeIds.forEach((nodeId, nodeIndex) => {
      if (groupNodeIds.has(nodeId)) addIssue(['groups', index, 'nodeIds', nodeIndex], `组内节点重复：${nodeId}`);
      groupNodeIds.add(nodeId);
      if (!nodeIds.has(nodeId)) addIssue(['groups', index, 'nodeIds', nodeIndex], `组内节点不存在：${nodeId}`);
    });
    if (group.kind === 'state' && !group.stateRef) addIssue(['groups', index, 'stateRef'], 'State 组必须配置 stateRef');
  });
});

export type WorkflowCanvasDocument = z.input<typeof workflowCanvasDocumentSchema>;

export const workflowCanvasIRSchema = workflowCanvasDocumentSchema.transform((document) => ({
  schemaVersion: document.schemaVersion,
  executionProfile: document.executionProfile,
  nodes: document.nodes.map(({ position: _position, size: _size, visual: _visual, ...node }) => node),
  edges: document.edges,
  groups: document.groups?.map(({ position: _position, ...group }) => group),
}));
export type WorkflowCanvasIR = z.output<typeof workflowCanvasIRSchema>;

function stableId(value: string, prefix: string, index: number): string {
  const slug = value.trim().toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-').replace(/^-|-$/g, '');
  return `${prefix}:${slug || index + 1}`;
}

function stepKind(step: WorkflowStep): CanvasNodeKind {
  if (step.type === 'script') return 'script';
  if (step.type === 'subworkflow') return 'subworkflow';
  return 'agent';
}

function mapStepNode(stateId: string, step: WorkflowStep, index: number): WorkflowCanvasNode {
  const id = step.id?.trim() || stableId(step.name, `step:${stateId}`, index);
  const base = {
    id,
    kind: stepKind(step),
    title: step.name,
    description: step.task,
    position: { x: 120 + index * 220, y: 120 },
    executionRef: { stateId, stepId: id },
    executionData: { step: JSON.parse(JSON.stringify(step)) as Record<string, unknown> },
  } satisfies Pick<WorkflowCanvasNode, 'id' | 'kind' | 'title' | 'description' | 'position' | 'executionRef' | 'executionData'>;
  if (base.kind === 'script') {
    return { ...base, script: { interpreter: step.script?.interpreter || 'shell', command: step.script?.source || '', timeoutSeconds: step.script?.timeoutMs ? Math.ceil(step.script.timeoutMs / 1000) : undefined, onFailure: step.script?.onFailure?.action === 'continue' ? 'continue' : step.script?.onFailure?.action === 'transition' ? 'transition' : 'stop' } };
  }
  if (base.kind === 'subworkflow') {
    return {
      ...base,
      subworkflow: {
        workflowRef: step.workflow || step.subworkflow?.configFile || '',
        workflowMode: step.subworkflow?.workflowMode || 'state-machine',
        version: step.subworkflow?.version,
        snapshotPolicy: step.subworkflow?.snapshotPolicy || 'pin-content-hash',
        inputMapping: step.inputMapping || step.subworkflow?.inputMapping || {},
        outputMapping: step.outputMapping || step.subworkflow?.outputMapping || {},
        onFailure: step.onFailure || step.subworkflow?.onFailure || 'stop',
      },
    };
  }
  return { ...base, agent: { name: step.agent, skills: step.skills || [], mcpServers: step.mcpServers, review: step.review ? JSON.parse(JSON.stringify(step.review)) : { reviewEnabled: false, scoreThreshold: 60, maxIterations: 3, noProgressLimit: 2, onExhausted: 'escalate' } } };
}

export function legacyLightweightToCanvas(config: StateMachineWorkflowConfig): WorkflowCanvasDocument {
  const workflow = config.workflow;
  if (workflow.mode !== 'state-machine' || workflow.profile !== LIGHTWEIGHT_WORKFLOW_PROFILE || workflow.states.length !== 1) {
    throw new Error('配置不是可迁移的旧 lightweight 工作流');
  }
  const state = workflow.states[0];
  const step = state.steps[0];
  if (!step || step.type === 'script' || step.type === 'subworkflow') throw new Error('旧 lightweight 必须包含一个 Agent 步骤');
  const agent = mapStepNode(state.id || stableId(state.name, 'state', 0), step, 0);
  return workflowCanvasDocumentSchema.parse({
    schemaVersion: 1,
    executionProfile: 'state-machine-canonical',
    nodes: [
      { id: 'start', kind: 'start', title: '开始', position: { x: 0, y: 120 } },
      agent,
      { id: 'end', kind: 'end', title: '完成', position: { x: 480, y: 120 } },
    ],
    edges: [
      { id: 'edge:start:agent', source: 'start', target: agent.id },
      { id: `edge:${agent.id}:end`, source: agent.id, target: 'end' },
    ],
    metadata: { title: workflow.name, description: workflow.description },
  });
}

export function stateMachineToCanvas(config: StateMachineWorkflowConfig): WorkflowCanvasDocument {
  if (config.workflow.mode !== 'state-machine') throw new Error('配置不是 state-machine 工作流');
  const states = config.workflow.states;
  const nodes: WorkflowCanvasNode[] = [
    { id: 'start', kind: 'start', title: '开始', position: { x: 0, y: 120 } },
    { id: 'end', kind: 'end', title: '完成', position: { x: 900, y: 120 } },
  ];
  const groups: WorkflowCanvasGroup[] = [];
  states.forEach((state, stateIndex) => {
    const stateId = state.id?.trim() || stableId(state.name, 'state', stateIndex);
    const stateNode: WorkflowCanvasNode = {
      id: stateId,
      kind: 'state',
      title: state.name,
      description: state.description,
      position: state.position || { x: 180 + stateIndex * 360, y: 80 },
      stateRef: stateId,
      executionRef: { stateId },
      executionData: {
        state: JSON.parse(JSON.stringify({ ...state, id: stateId, steps: undefined })) as Record<string, unknown>,
      },
    };
    nodes.push(stateNode);
    const childNodes = state.steps.map((step, index) => mapStepNode(stateId, step, index));
    nodes.push(...childNodes);
    groups.push({
      id: `group:${stateId}`,
      kind: 'state',
      title: state.name,
      nodeIds: childNodes.map((node) => node.id),
      stateRef: stateId,
      reviewPolicy: state.reviewPolicy,
      executionMode: state.executionMode,
      executionData: { state: JSON.parse(JSON.stringify({ ...state, id: stateId })) as Record<string, unknown> },
    });
    for (const parallelGroup of state.parallelGroups || []) {
      const parallelStepIds = childNodes
        .filter((node) => state.steps.find((step) => (step.id || stableId(step.name, `step:${stateId}`, state.steps.indexOf(step))) === node.id)?.parallelGroup === parallelGroup.id)
        .map((node) => node.id);
      groups.push({
        id: `parallel:${stateId}:${parallelGroup.id}`,
        kind: 'parallel',
        title: parallelGroup.name,
        nodeIds: parallelStepIds,
        stateRef: stateId,
        joinPolicy: parallelGroup.joinPolicy,
        executionMode: 'parallel',
        executionData: { parallelGroup: JSON.parse(JSON.stringify(parallelGroup)) as Record<string, unknown> },
      });
    }
  });
  const edges: WorkflowCanvasEdge[] = [];
  const byName = new Map(states.map((state, index) => [state.name, state.id?.trim() || stableId(state.name, 'state', index)]));
  states.forEach((state, stateIndex) => {
    const stateId = byName.get(state.name)!;
    if (state.isInitial) edges.push({ id: `edge:start:${stateId}`, source: 'start', target: stateId, kind: 'always' });
    if (state.isFinal) edges.push({ id: `edge:${stateId}:end`, source: stateId, target: 'end', kind: 'success' });
    state.transitions.forEach((transition, transitionIndex) => {
      const target = byName.get(transition.to);
      if (target) edges.push({ id: `edge:${stateId}:${target}:${transitionIndex}`, source: stateId, target, kind: 'condition', label: transition.label, condition: transition.condition?.verdict, conditionData: transition.condition, order: transition.priority });
    });
  });
  return workflowCanvasDocumentSchema.parse({
    schemaVersion: 1,
    executionProfile: 'state-machine-canonical',
    nodes,
    edges,
    groups,
    metadata: { title: config.workflow.name, description: config.workflow.description, legacyProjection: true },
  });
}

export type LegacyCanvasState = StateMachineState;
