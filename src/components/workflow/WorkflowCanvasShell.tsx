'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import ReactFlow, {
  Handle,
  MarkerType,
  Position,
  ReactFlowProvider,
  useReactFlow,
  applyEdgeChanges,
  applyNodeChanges,
  BaseEdge,
  getBezierPath,
  type Connection,
  type Edge,
  type EdgeChange,
  type EdgeProps,
  type Node,
  type NodeChange,
  type NodeProps,
} from 'reactflow';
import 'reactflow/dist/style.css';
import { Bot, Check, CircleDot, GitBranch, GripVertical, Play, Square, Terminal, Undo2, Workflow } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { WorkflowIcon, WorkflowIconPicker } from '@/components/ui/workflow-icon-picker';
import { WorkflowStartParameters } from './WorkflowStartParameters';
import type { WorkflowTaskInputFieldDefinition } from '@/lib/workflow/task-input';
import { InspectorSelect } from './WorkflowCanvasInspector';
import { WorkflowAgentField, WorkflowNodeResourceFields, type WorkflowNodeResources, type WorkflowNodeAgent } from './WorkflowNodeFields';
import { LIGHTWEIGHT_TASKLIST_SKILL } from '@/lib/workflow/lightweight';
import { Textarea } from '@/components/ui/textarea';
import { WorkflowCanvasControls, WorkflowCanvasGrid, WorkflowCanvasWorkspace, WORKFLOW_CANVAS_GRID, snapWorkflowPosition } from './WorkflowCanvasWorkspace';
import { cn } from '@/lib/core/utils';
import { workflowCanvasDocumentSchema, type WorkflowCanvasDocument, type WorkflowCanvasNode } from '@/lib/workflow/canvas-contract';

export type WorkflowCanvasMode = 'lightweight' | 'state-machine';

export interface WorkflowCanvasShellProps extends WorkflowNodeResources {
  document: WorkflowCanvasDocument;
  mode: WorkflowCanvasMode;
  onChange: (document: WorkflowCanvasDocument) => void;
  onValidate?: (document: WorkflowCanvasDocument) => void;
  inspector?: ReactNode;
  className?: string;
  readOnly?: boolean;
  agents?: WorkflowNodeAgent[];
  taskInputFields?: WorkflowTaskInputFieldDefinition[];
  onTaskInputFieldsChange?: (fields: WorkflowTaskInputFieldDefinition[]) => void;
}

type CanvasNodeData = { node: WorkflowCanvasNode; onIconChange?: (value?: string) => void };
type CanvasNode = Node<CanvasNodeData, 'aceharness-canvas'>;
type CanvasEdge = Edge<{ label?: string }>;

const nodeIcon: Record<WorkflowCanvasNode['kind'], typeof Play> = {
  start: Play,
  state: CircleDot,
  agent: Bot,
  script: Terminal,
  subworkflow: Workflow,
  branch: GitBranch,
  join: GitBranch,
  end: Square,
};

const nodeLabel: Record<WorkflowCanvasNode['kind'], string> = {
  start: '开始',
  state: '状态',
  agent: 'Agent',
  script: '脚本',
  subworkflow: '子工作流',
  branch: '并发分支',
  join: '汇合',
  end: '完成',
};

function CanvasNodeCard({ data, selected }: NodeProps<CanvasNodeData>) {
  const { node } = data;
  const fallback = { start: 'play-circle', state: 'widget', agent: 'cpu', script: 'code-square', subworkflow: 'widget', branch: 'branch', join: 'merge', end: 'check-circle' }[node.kind];
  const review = node.kind === 'agent' && node.agent?.review?.reviewEnabled;
  return (
    <div className={cn(
      'w-[208px] rounded-2xl border bg-card text-card-foreground shadow-sm motion-safe:transition-[border-color,box-shadow] hover:shadow-md',
      node.kind === 'agent' && 'border-indigo-400/50 hover:border-indigo-500',
      node.kind === 'script' && 'border-sky-400/50 hover:border-sky-500',
      node.kind === 'subworkflow' && 'border-violet-400/50 hover:border-violet-500',
      node.kind === 'start' && 'border-emerald-400/60 hover:border-emerald-500',
      (node.kind === 'start' || node.kind === 'end') && 'w-[144px]',
      selected && 'ring-2 ring-primary/60 ring-offset-2 ring-offset-background',
      node.kind === 'branch' && 'border-amber-500/70 bg-amber-50/80 dark:bg-amber-950/20',
      node.kind === 'join' && 'border-violet-500/70 bg-violet-50/80 dark:bg-violet-950/20',
    )} data-canvas-kind={node.kind} data-workflow-node={node.id}>
      {node.kind !== 'start' && <Handle type="target" position={Position.Left} aria-label={`${node.title} 输入`} />}
      <div className="flex items-center gap-2.5 px-3 py-2.5">
        {data.onIconChange ? <WorkflowIconPicker value={node.visual?.icon} fallback={fallback} onChange={data.onIconChange} />
          : <WorkflowIcon value={node.visual?.icon} fallback={fallback} />}
        <div className="min-w-0 flex-1">
          <strong className="block truncate text-sm font-semibold">{node.title}</strong>
          {node.title !== nodeLabel[node.kind] && <span className="block truncate text-[11px] text-muted-foreground">{node.agent?.name || nodeLabel[node.kind]}</span>}
        </div>
        {review && <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">审查</span>}
      </div>
      {node.description && <p className="line-clamp-2 border-t px-3 py-2 text-[11px] leading-4 text-muted-foreground">{node.description}</p>}
      {node.kind === 'branch' && <p className="px-3 pb-2 text-[10px] text-amber-700 dark:text-amber-300">分支即并发 · {node.branch?.outputNames.length || 0} 路</p>}
      {node.kind === 'join' && <p className="px-3 pb-2 text-[10px] text-violet-700 dark:text-violet-300">Join · {node.join?.policy || 'all'}</p>}
      {node.kind !== 'end' && <Handle type="source" position={Position.Right} aria-label={`${node.title} 输出`} />}
    </div>
  );
}

const nodeTypes = { 'aceharness-canvas': CanvasNodeCard };

function CanvasConnection({ id, markerEnd, selected, ...points }: EdgeProps) {
  const [path] = getBezierPath(points);
  return <>
    <path d={path} fill="none" stroke="currentColor" strokeWidth={7} className="pointer-events-none text-teal-500/10" />
    <g className={cn('motion-safe:[&_.react-flow__edge-path]:transition-[stroke,stroke-width]',
      selected ? 'text-primary' : 'text-teal-700/75 dark:text-teal-300/70')}>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={{ stroke: 'currentColor', strokeWidth: selected ? 3 : 2.25 }} />
    </g>
  </>;
}

const edgeTypes = { 'workflow-curve': CanvasConnection };

function toFlowNodes(document: WorkflowCanvasDocument): CanvasNode[] {
  return document.nodes.map((node) => ({
    id: node.id,
    type: 'aceharness-canvas',
    position: node.position,
    deletable: node.kind !== 'start' && node.kind !== 'end',
    data: { node },
  }));
}

function toFlowEdges(document: WorkflowCanvasDocument): CanvasEdge[] {
  return document.edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    label: edge.label || edge.condition,
    type: 'workflow-curve',
    markerEnd: { type: MarkerType.ArrowClosed },
    animated: edge.kind === 'condition',
  }));
}

function documentElementAt(x: number, y: number) {
  return globalThis.document.elementFromPoint(x, y)?.closest('[data-workflow-node]')?.getAttribute('data-workflow-node');
}

const paletteKinds = ['agent', 'script', 'subworkflow', 'branch', 'join'] as const;
const canvasDragType = 'application/ace-lightweight-node';
const emptyScript = { interpreter: 'shell', command: '', onFailure: 'stop' } as const;
const emptyChild = { workflowRef: '', workflowMode: 'state-machine', snapshotPolicy: 'pin-content-hash' } as const;

function insertAfterSelection(edges: CanvasEdge[], source: string, id: string): CanvasEdge[] {
  const outgoing = edges.filter((edge) => edge.source === source);
  if (outgoing.length !== 1) return edges;
  const [previous] = outgoing;
  return [
    ...edges.filter((edge) => edge.id !== previous.id),
    { ...previous, id: `edge:${source}:${id}`, target: id },
    { ...previous, id: `edge:${id}:${previous.target}`, source: id, label: undefined },
  ];
}

function WorkflowCanvasShellInner({ document, mode, onChange, onValidate, inspector, className, readOnly = false, agents = [], availableSkills, availableMcpServers, taskInputFields, onTaskInputFieldsChange }: WorkflowCanvasShellProps) {
  const flow = useReactFlow();
  const connectionStart = useRef<{ id: string; source: boolean } | null>(null);
  const [nodes, setNodes] = useState<CanvasNode[]>(() => toFlowNodes(document));
  const [edges, setEdges] = useState<CanvasEdge[]>(() => toFlowEdges(document));
  const [selectedId, setSelectedId] = useState<string>('');
  const [history, setHistory] = useState<WorkflowCanvasDocument[]>([]);
  const [message, setMessage] = useState('选择节点开始编辑。');

  useEffect(() => {
    setNodes((current) => toFlowNodes(document).map((node) => ({ ...current.find((item) => item.id === node.id), ...node })));
    setEdges((current) => toFlowEdges(document).map((edge) => ({ ...current.find((item) => item.id === edge.id), ...edge })));
    setSelectedId((id) => document.nodes.some((node) => node.id === id) ? id : '');
  }, [document]);

  const selectedNode = useMemo(() => document.nodes.find((node) => node.id === selectedId), [document.nodes, selectedId]);
  const emit = useCallback((nextNodes: CanvasNode[], nextEdges: CanvasEdge[], announcement?: string) => {
    const next: WorkflowCanvasDocument = {
      ...document,
      nodes: nextNodes.map((item) => ({ ...item.data.node, position: item.position })),
      edges: nextEdges.map((item) => document.edges.find((edge) => edge.id === item.id) || ({
        id: item.id,
        source: item.source,
        target: item.target,
        kind: 'default' as const,
        ...(typeof item.label === 'string' && item.label ? { label: item.label } : {}),
      })),
    };
    setHistory((current) => [...current.slice(-19), document]);
    setNodes(nextNodes);
    setEdges(nextEdges);
    onChange(next);
    if (announcement) setMessage(announcement);
  }, [document, onChange]);

  const onNodesChange = useCallback((changes: NodeChange[]) => {
    if (readOnly) return;
    const nextNodes = applyNodeChanges(changes, nodes) as CanvasNode[];
    setNodes(nextNodes);
    if (changes.some((change) => change.type === 'remove')) {
      const remaining = new Set(nextNodes.map((node) => node.id));
      emit(nextNodes, edges.filter((edge) => remaining.has(edge.source) && remaining.has(edge.target)), '节点已删除。');
    }
  }, [edges, emit, nodes, readOnly]);

  const onEdgesChange = useCallback((changes: EdgeChange[]) => {
    if (readOnly) return;
    const nextEdges = applyEdgeChanges(changes, edges);
    if (changes.some((change) => change.type === 'remove')) emit(nodes, nextEdges, '连接已删除。');
    else setEdges(nextEdges);
  }, [edges, emit, nodes, readOnly]);

  const onConnect = useCallback((connection: Connection) => {
    if (readOnly || !connection.source || !connection.target || connection.source === connection.target) return;
    if (nodes.find((node) => node.id === connection.source)?.data.node.kind === 'end'
      || nodes.find((node) => node.id === connection.target)?.data.node.kind === 'start') return;
    if (edges.some((edge) => edge.source === connection.source && edge.target === connection.target)) {
      setMessage('连接已存在。');
      return;
    }
    const outgoing = new Map<string, string[]>();
    edges.forEach((edge) => outgoing.set(edge.source, [...(outgoing.get(edge.source) || []), edge.target]));
    const queue = [connection.target];
    const seen = new Set<string>();
    while (queue.length) {
      const current = queue.shift()!;
      if (current === connection.source) {
        setMessage('连接会形成环路，已拒绝。');
        return;
      }
      if (seen.has(current)) continue;
      seen.add(current);
      queue.push(...(outgoing.get(current) || []));
    }
    const nextEdges = [...edges, { id: `edge:${connection.source}:${connection.target}:${Date.now()}`, source: connection.source, target: connection.target, type: 'workflow-curve', markerEnd: { type: MarkerType.ArrowClosed } } as CanvasEdge];
    emit(nodes, nextEdges, '连接已添加。');
  }, [edges, emit, nodes, readOnly]);

  const validate = () => {
    const result = workflowCanvasDocumentSchema.safeParse(document);
    setMessage(result.success ? '画布校验通过。' : result.error.issues[0]?.message || '画布校验失败。');
    onValidate?.(document);
  };

  const undo = () => {
    const previous = history.at(-1);
    if (!previous) return;
    setHistory((current) => current.slice(0, -1));
    setNodes(toFlowNodes(previous));
    setEdges(toFlowEdges(previous));
    onChange(previous);
    setMessage('已撤销上一步。');
  };

  const addNode = (kind: WorkflowCanvasNode['kind'], position?: { x: number; y: number }) => {
    if (readOnly) return;
    const id = `${kind}:${Date.now()}`;
    const node: WorkflowCanvasNode = {
      id,
      kind,
      title: nodeLabel[kind],
      position: snapWorkflowPosition(position || { x: selectedNode?.position.x ?? 180, y: Math.max(0, ...nodes.map((item) => item.position.y)) + 120 }),
      ...(kind === 'agent' ? { agent: { name: agents[0]?.name || '', skills: [] } } : {}),
      ...(kind === 'script' ? { script: { ...emptyScript } } : {}),
      ...(kind === 'subworkflow' ? { subworkflow: { ...emptyChild } } : {}),
      ...(kind === 'branch' ? { branch: { outputNames: ['分支 A', '分支 B'], concurrent: true as const } } : {}),
      ...(kind === 'join' ? { join: { policy: 'all' as const } } : {}),
    };
    const nextNodes = [...nodes, { id, type: 'aceharness-canvas', position: node.position, data: { node } } as CanvasNode];
    const nextEdges = !position && selectedNode && kind !== 'branch' && kind !== 'join'
      ? insertAfterSelection(edges, selectedNode.id, id) : edges;
    emit(nextNodes, nextEdges, `${nodeLabel[kind]}已添加。`);
    setSelectedId(id);
    if (!position) void flow.setCenter(node.position.x + 104, node.position.y + 28, { zoom: flow.getZoom(), duration: 180 });
  };

  const updateSelectedNode = useCallback((changes: Partial<WorkflowCanvasNode>) => {
    if (readOnly || !selectedNode) return;
    const nextNodes = nodes.map((item) => item.id === selectedNode.id
      ? { ...item, data: { node: { ...item.data.node, ...changes } } }
      : item);
    emit(nextNodes, edges, '节点属性已更新。');
  }, [edges, emit, nodes, readOnly, selectedNode]);

  const editableNodes = useMemo(() => readOnly ? nodes : nodes.map((node) => ({
    ...node,
    data: {
      ...node.data,
      onIconChange: (icon?: string) => emit(nodes.map((item) => item.id === node.id
        ? { ...item, data: { node: { ...item.data.node, visual: { ...item.data.node.visual, icon } } } }
        : item), edges),
    },
  })), [nodes, edges, emit, readOnly]);

  return (
    <WorkflowCanvasWorkspace
      label={`${mode === 'lightweight' ? '轻量' : '状态机'}工作流画布`}
      className={className}
      palette={<>
        <h3 className="mb-2 text-sm font-semibold">组件库</h3>
        <div className="flex flex-wrap gap-1.5 lg:flex-col">
          {paletteKinds.map((kind) => {
            const Icon = nodeIcon[kind];
            return <Button key={kind} type="button" size="sm" variant="outline" disabled={readOnly}
              className="h-9 cursor-grab justify-start gap-2 text-xs active:cursor-grabbing"
              draggable={!readOnly}
              onDragStart={(event) => {
                event.dataTransfer.setData(canvasDragType, kind);
                event.dataTransfer.effectAllowed = 'copy';
              }}
              onClick={() => addNode(kind)}>
              <Icon className="size-4 text-primary" aria-hidden />
              <span className="flex-1 text-left">{nodeLabel[kind]}</span>
              <GripVertical className="size-3 text-muted-foreground" aria-hidden />
            </Button>;
          })}
        </div>
        <p className="mt-3 hidden text-xs leading-5 text-muted-foreground lg:block">拖到画布，或点击添加。</p>
      </>}
      toolbar={<>
        <h2 className="mr-auto flex items-center gap-2 text-sm font-semibold"><Workflow className="size-4 text-primary" aria-hidden />轻量工作流设计</h2>
        <Button type="button" size="sm" variant="ghost" onClick={undo} disabled={!history.length}><Undo2 className="mr-1 size-3.5" />撤销</Button>
        <Button type="button" size="sm" variant="outline" onClick={validate}><Check className="mr-1 size-3.5" />校验</Button>
      </>}
      status={<><span>{nodes.length} 个节点 · {edges.length} 条连线</span><span role="status">{message}</span></>}
      inspector={inspector || (selectedNode ? <div className="space-y-3 p-4">
        <div><h3 className="text-sm font-semibold">节点属性</h3><p className="mt-0.5 text-xs text-muted-foreground">{nodeLabel[selectedNode.kind]}</p></div>
        {mode === 'lightweight' && selectedNode.kind === 'start' && taskInputFields && (
          <WorkflowStartParameters fields={taskInputFields} onChange={readOnly ? undefined : onTaskInputFieldsChange} />
        )}
        {!['start', 'end'].includes(selectedNode.kind) && <>
          <label className="block space-y-1 text-xs font-medium"><span>节点名称</span><Input disabled={readOnly} value={selectedNode.title} onChange={(event) => updateSelectedNode({ title: event.target.value })} /></label>
        </>}
        {selectedNode.kind === 'agent' && <>
          <label className="block space-y-1 text-xs font-medium"><span>任务说明</span><Textarea disabled={readOnly} value={selectedNode.description || ''} onChange={(event) => updateSelectedNode({ description: event.target.value })} /></label>
          <WorkflowAgentField agents={agents} value={selectedNode.agent?.name || ''} disabled={readOnly}
            onChange={(name) => updateSelectedNode({ agent: { ...selectedNode.agent, name } })} />
          <WorkflowNodeResourceFields availableSkills={availableSkills?.filter(({ name }) => name !== LIGHTWEIGHT_TASKLIST_SKILL)}
            availableMcpServers={availableMcpServers} disabled={readOnly}
            skills={(selectedNode.agent?.skills || []).filter((name) => name !== LIGHTWEIGHT_TASKLIST_SKILL)}
            mcpServers={selectedNode.agent?.mcpServers || []}
            onSkillsChange={(skills) => updateSelectedNode({ agent: { ...selectedNode.agent, name: selectedNode.agent?.name || '', skills } })}
            onMcpChange={(mcpServers) => updateSelectedNode({ agent: { ...selectedNode.agent, name: selectedNode.agent?.name || '', mcpServers } })} />
        </>}
        {selectedNode.kind === 'script' && <>
          <InspectorSelect label="解释器" disabled={readOnly} value={selectedNode.script?.interpreter || 'shell'}
            options={[{ value: 'shell', label: 'Shell' }, { value: 'bash', label: 'Bash' }, { value: 'powershell', label: 'PowerShell' }, { value: 'cmd', label: 'CMD' }, { value: 'python', label: 'Python' }]}
            onChange={(interpreter) => updateSelectedNode({ script: { ...(selectedNode.script || emptyScript), interpreter } })} />
          <label className="block space-y-1 text-xs font-medium"><span>脚本内容</span><Textarea className="min-h-32 font-mono" disabled={readOnly} value={selectedNode.script?.command || ''} onChange={(event) => updateSelectedNode({ script: { ...(selectedNode.script || emptyScript), command: event.target.value } })} /></label>
        </>}
        {selectedNode.kind === 'subworkflow' && <>
          <label className="block space-y-1 text-xs font-medium"><span>工作流配置文件</span><Input placeholder="example.yaml" disabled={readOnly} value={selectedNode.subworkflow?.workflowRef || ''} onChange={(event) => updateSelectedNode({ subworkflow: { ...(selectedNode.subworkflow || emptyChild), workflowRef: event.target.value } })} /></label>
          <InspectorSelect label="子工作流类型" disabled={readOnly} value={selectedNode.subworkflow?.workflowMode || 'state-machine'}
            options={[{ value: 'lightweight', label: '轻量工作流' }, { value: 'state-machine', label: '状态机' }]}
            onChange={(value) => updateSelectedNode({ subworkflow: { ...(selectedNode.subworkflow || emptyChild), workflowMode: value === 'lightweight' ? 'lightweight' : 'state-machine' } })} />
        </>}
            {selectedNode.kind === 'agent' ? (
              <label className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-xs">
                <span>Supervisor 审查</span>
                <Switch
                  aria-label="Supervisor 审查"
                  checked={Boolean(selectedNode.agent?.review?.reviewEnabled)}
                  disabled={readOnly}
                  onCheckedChange={(checked) => updateSelectedNode({
                    agent: {
                      ...(selectedNode.agent || { name: '', skills: [] }),
                      review: {
                        reviewEnabled: checked,
                        scoreThreshold: selectedNode.agent?.review?.scoreThreshold ?? 60,
                        maxIterations: selectedNode.agent?.review?.maxIterations ?? 3,
                        noProgressLimit: selectedNode.agent?.review?.noProgressLimit ?? 2,
                        onExhausted: selectedNode.agent?.review?.onExhausted ?? 'escalate',
                      },
                    },
                  })}
                />
              </label>
            ) : null}
            {selectedNode.kind === 'branch' ? <p className="text-xs text-muted-foreground">分支即并发；请连接至少两个出口。</p> : null}
            {selectedNode.kind === 'join' ? <p className="text-xs text-muted-foreground">Join policy：{selectedNode.join?.policy || 'all'}</p> : null}
      </div> : <div className="p-4"><h3 className="text-sm font-semibold">属性</h3><p className="mt-2 text-xs text-muted-foreground">选择节点后，在这里修改配置。</p></div>)}
    >
      <div className="relative min-h-0 flex-1 bg-muted/20 [&_.react-flow__handle]:size-2.5 [&_.react-flow__handle]:border-background [&_.react-flow__handle]:bg-muted-foreground [&_.react-flow__handle.source]:bg-primary"
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes(canvasDragType)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
        }}
        onDrop={(event) => {
          const kind = paletteKinds.find((item) => item === event.dataTransfer.getData(canvasDragType));
          if (!kind || readOnly) return;
          event.preventDefault();
          const point = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY });
          addNode(kind, { x: point.x - 104, y: point.y - 24 });
        }}>
        <ReactFlow nodes={editableNodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
          onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
          onConnectStart={(_, params) => {
            connectionStart.current = params.nodeId && params.handleType ? { id: params.nodeId, source: params.handleType === 'source' } : null;
          }}
          onConnect={(connection) => { connectionStart.current = null; onConnect(connection); }}
          onConnectEnd={(event) => {
            const start = connectionStart.current;
            connectionStart.current = null;
            if (!start || event.type === 'touchcancel') return;
            const point = 'changedTouches' in event ? event.changedTouches[0] : event;
            if (!point) return;
            const id = documentElementAt(point.clientX, point.clientY);
            if (!id || !nodes.some((node) => node.id === id)) return;
            onConnect({ source: start.source ? start.id : id, target: start.source ? id : start.id, sourceHandle: null, targetHandle: null });
          }}
          onNodeClick={(_, node) => setSelectedId(node.id)} onPaneClick={() => setSelectedId('')}
          onNodeDragStop={(_, node, moved) => {
            const positions = new Map((moved?.length ? moved : [node]).map((item) => [item.id, snapWorkflowPosition(item.position)]));
            emit(nodes.map((item) => ({ ...item, position: positions.get(item.id) || item.position })), edges);
          }}
          fitView fitViewOptions={{ padding: 0.18, maxZoom: 1 }}
          snapToGrid snapGrid={WORKFLOW_CANVAS_GRID} proOptions={{ hideAttribution: true }} minZoom={0.2} maxZoom={1.8} nodesConnectable={!readOnly} nodesDraggable={!readOnly}
          deleteKeyCode={readOnly ? null : ['Backspace', 'Delete']} aria-label="工作流节点图">
          <WorkflowCanvasGrid />
        </ReactFlow>
        <WorkflowCanvasControls />
      </div>
    </WorkflowCanvasWorkspace>
  );
}

export default function WorkflowCanvasShell(props: WorkflowCanvasShellProps) {
  return <ReactFlowProvider><WorkflowCanvasShellInner {...props} /></ReactFlowProvider>;
}
