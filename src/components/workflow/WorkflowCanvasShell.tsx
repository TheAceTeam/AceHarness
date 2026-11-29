'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import ReactFlow, {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlowProvider,
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type Edge,
  type EdgeChange,
  type Node,
  type NodeChange,
  type NodeProps,
} from 'reactflow';
import 'reactflow/dist/style.css';
import { Check, CircleDot, GitBranch, Link2, Play, Plus, Square, Terminal, Undo2, Workflow } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/core/utils';
import { workflowCanvasDocumentSchema, type WorkflowCanvasDocument, type WorkflowCanvasNode } from '@/lib/workflow/canvas-contract';

export type WorkflowCanvasMode = 'lightweight' | 'state-machine';

export interface WorkflowCanvasShellProps {
  document: WorkflowCanvasDocument;
  mode: WorkflowCanvasMode;
  onChange: (document: WorkflowCanvasDocument) => void;
  onValidate?: (document: WorkflowCanvasDocument) => void;
  inspector?: ReactNode;
  className?: string;
  readOnly?: boolean;
}

type CanvasNodeData = { node: WorkflowCanvasNode };
type CanvasNode = Node<CanvasNodeData, 'aceharness-canvas'>;
type CanvasEdge = Edge<{ label?: string }>;

const nodeIcon: Record<WorkflowCanvasNode['kind'], typeof Play> = {
  start: Play,
  state: CircleDot,
  agent: GitBranch,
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
  const Icon = nodeIcon[node.kind];
  const review = node.kind === 'agent' && node.agent?.review?.reviewEnabled;
  return (
    <div className={cn(
      'min-w-[190px] max-w-[260px] rounded-xl border bg-card text-card-foreground shadow-sm transition-shadow',
      selected && 'ring-2 ring-primary/60 ring-offset-2 ring-offset-background',
      node.kind === 'branch' && 'border-amber-500/70 bg-amber-50/80 dark:bg-amber-950/20',
      node.kind === 'join' && 'border-violet-500/70 bg-violet-50/80 dark:bg-violet-950/20',
    )} data-canvas-kind={node.kind}>
      {node.kind !== 'start' && <Handle type="target" position={Position.Left} aria-label={`${node.title} 输入`} />}
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <span className="grid size-7 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
          <Icon className="size-3.5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <strong className="block truncate text-xs font-semibold">{node.title}</strong>
          <span className="block text-[10px] text-muted-foreground">{nodeLabel[node.kind]}</span>
        </div>
        {review && <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">审查</span>}
      </div>
      {node.description && <p className="line-clamp-3 px-3 py-2 text-[11px] text-muted-foreground">{node.description}</p>}
      {node.kind === 'branch' && <p className="px-3 pb-2 text-[10px] text-amber-700 dark:text-amber-300">分支即并发 · {node.branch?.outputNames.length || 0} 路</p>}
      {node.kind === 'join' && <p className="px-3 pb-2 text-[10px] text-violet-700 dark:text-violet-300">Join · {node.join?.policy || 'all'}</p>}
      {node.kind !== 'end' && <Handle type="source" position={Position.Right} aria-label={`${node.title} 输出`} />}
    </div>
  );
}

const nodeTypes = { 'aceharness-canvas': CanvasNodeCard };

function toFlowNodes(document: WorkflowCanvasDocument): CanvasNode[] {
  return document.nodes.map((node) => ({
    id: node.id,
    type: 'aceharness-canvas',
    position: node.position,
    data: { node },
  }));
}

function toFlowEdges(document: WorkflowCanvasDocument): CanvasEdge[] {
  return document.edges.map((edge) => ({
    id: edge.id,
    source: edge.source,
    target: edge.target,
    label: edge.label || edge.condition,
    type: 'aceharness-edge',
    markerEnd: { type: MarkerType.ArrowClosed },
    animated: edge.kind === 'condition',
  }));
}

function WorkflowCanvasShellInner({ document, mode, onChange, onValidate, inspector, className, readOnly = false }: WorkflowCanvasShellProps) {
  const [nodes, setNodes] = useState<CanvasNode[]>(() => toFlowNodes(document));
  const [edges, setEdges] = useState<CanvasEdge[]>(() => toFlowEdges(document));
  const [selectedId, setSelectedId] = useState<string>(document.nodes[0]?.id || '');
  const [history, setHistory] = useState<WorkflowCanvasDocument[]>([]);
  const [message, setMessage] = useState('选择节点开始编辑。');

  useEffect(() => {
    setNodes(toFlowNodes(document));
    setEdges(toFlowEdges(document));
    if (!document.nodes.some((node) => node.id === selectedId)) {
      setSelectedId(document.nodes[0]?.id || '');
    }
  }, [document, selectedId]);

  const selectedNode = useMemo(() => document.nodes.find((node) => node.id === selectedId), [document.nodes, selectedId]);
  const emit = useCallback((nextNodes: CanvasNode[], nextEdges: CanvasEdge[], announcement: string) => {
    const next: WorkflowCanvasDocument = {
      ...document,
      nodes: nextNodes.map((item) => ({ ...item.data.node, position: item.position })),
      edges: nextEdges.map((item) => ({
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
    setMessage(announcement);
  }, [document, onChange]);

  const onNodesChange = useCallback((changes: NodeChange[]) => {
    if (readOnly) return;
    const nextNodes = applyNodeChanges(changes, nodes) as CanvasNode[];
    setNodes(nextNodes);
    const changed = nextNodes.map((item) => ({ ...item.data.node, position: item.position }));
    onChange({ ...document, nodes: changed });
  }, [document, nodes, onChange, readOnly]);

  const onEdgesChange = useCallback((changes: EdgeChange[]) => {
    if (readOnly) return;
    const nextEdges = applyEdgeChanges(changes, edges);
    emit(nodes, nextEdges, '连接已更新。');
  }, [edges, emit, nodes, readOnly]);

  const onConnect = useCallback((connection: Connection) => {
    if (readOnly || !connection.source || !connection.target || connection.source === connection.target) return;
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
    const nextEdges = [...edges, { id: `edge:${connection.source}:${connection.target}:${Date.now()}`, source: connection.source, target: connection.target, type: 'aceharness-edge', markerEnd: { type: MarkerType.ArrowClosed } } as CanvasEdge];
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

  const addNode = (kind: WorkflowCanvasNode['kind']) => {
    if (readOnly) return;
    const id = `${kind}:${Date.now()}`;
    const node: WorkflowCanvasNode = {
      id,
      kind,
      title: nodeLabel[kind],
      position: { x: 120 + nodes.length * 30, y: 100 + (nodes.length % 4) * 100 },
      ...(kind === 'agent' ? { agent: { name: 'generalist', skills: [], review: { reviewEnabled: false, scoreThreshold: 60, maxIterations: 3, noProgressLimit: 2, onExhausted: 'escalate' as const } } } : {}),
      ...(kind === 'branch' ? { branch: { outputNames: ['分支 A', '分支 B'], concurrent: true as const } } : {}),
      ...(kind === 'join' ? { join: { policy: 'all' as const } } : {}),
    };
    const nextNodes = [...nodes, { id, type: 'aceharness-canvas', position: node.position, data: { node } } as CanvasNode];
    emit(nextNodes, edges, `${nodeLabel[kind]}已添加。`);
    setSelectedId(id);
  };

  const updateSelectedNode = useCallback((changes: Partial<WorkflowCanvasNode>) => {
    if (readOnly || !selectedNode) return;
    const nextNodes = nodes.map((item) => item.id === selectedNode.id
      ? { ...item, data: { node: { ...item.data.node, ...changes } } }
      : item);
    emit(nextNodes, edges, '节点属性已更新。');
  }, [edges, emit, nodes, readOnly, selectedNode]);

  return (
    <section className={cn('flex min-h-[560px] flex-col overflow-hidden rounded-xl border bg-background', className)} aria-label={`${mode === 'lightweight' ? '轻量' : '状态机'}工作流画布`}>
      <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <div className="mr-auto flex min-w-0 items-center gap-2">
          <span className="grid size-7 place-items-center rounded-md bg-primary/10 text-primary"><Workflow className="size-4" aria-hidden /></span>
          <div><h2 className="text-sm font-semibold">工作流画布</h2><p className="text-[10px] text-muted-foreground">{mode === 'lightweight' ? '轻量入口 · canonical state-machine' : 'State machine'}</p></div>
        </div>
        <Button type="button" size="sm" variant="ghost" onClick={undo} disabled={!history.length}><Undo2 className="mr-1 size-3.5" />撤销</Button>
        <Button type="button" size="sm" variant="outline" onClick={validate}><Check className="mr-1 size-3.5" />校验</Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="relative min-h-[420px] flex-1 bg-muted/20">
          <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect} onNodeClick={(_, node) => setSelectedId(node.id)} fitView nodesConnectable={!readOnly} nodesDraggable={!readOnly} deleteKeyCode={readOnly ? null : ['Backspace', 'Delete']} aria-label="工作流节点图">
            <Background variant={BackgroundVariant.Dots} gap={20} size={1} />
            <Controls showInteractive={false} />
          </ReactFlow>
          <div className="absolute bottom-3 left-3 flex max-w-[calc(100%-1.5rem)] flex-wrap gap-1 rounded-lg border bg-background/90 p-1 shadow-sm backdrop-blur">
            {(['agent', 'script', 'subworkflow', 'branch', 'join'] as const).map((kind) => <Button key={kind} type="button" size="sm" variant="ghost" className="h-7 px-2 text-[11px]" onClick={() => addNode(kind)} disabled={readOnly}><Plus className="mr-1 size-3" />{nodeLabel[kind]}</Button>)}
          </div>
          <p className="absolute right-3 top-3 rounded-full border bg-background/90 px-2 py-1 text-[10px] text-muted-foreground">{nodes.length} 节点 · {edges.length} 连接 · {message}</p>
        </div>
        <aside className="w-full shrink-0 border-t bg-card md:w-[300px] md:border-l md:border-t-0" aria-label="节点操作与属性">
          <div className="flex items-center gap-2 border-b px-4 py-3"><Link2 className="size-4 text-primary" /><div><h3 className="text-xs font-semibold">Connection stack</h3><p className="text-[10px] text-muted-foreground">添加并发分支、汇合和节点</p></div></div>
          <div className="max-h-[420px] overflow-auto">{inspector || (selectedNode ? <div className="space-y-3 p-4">
            <div><p className="text-xs font-semibold">{selectedNode.title}</p><p className="text-xs text-muted-foreground">{nodeLabel[selectedNode.kind]}</p></div>
            {selectedNode.kind === 'agent' ? (
              <label className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-xs">
                <span>Supervisor 审查</span>
                <input
                  type="checkbox"
                  checked={Boolean(selectedNode.agent?.review?.reviewEnabled)}
                  disabled={readOnly}
                  onChange={(event) => updateSelectedNode({
                    agent: {
                      ...(selectedNode.agent || { name: 'generalist', skills: [] }),
                      review: {
                        reviewEnabled: event.target.checked,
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
          </div> : <p className="p-4 text-xs text-muted-foreground">选择一个节点查看属性。</p>)}</div>
        </aside>
      </div>
    </section>
  );
}

export default function WorkflowCanvasShell(props: WorkflowCanvasShellProps) {
  return <ReactFlowProvider><WorkflowCanvasShellInner {...props} /></ReactFlowProvider>;
}
