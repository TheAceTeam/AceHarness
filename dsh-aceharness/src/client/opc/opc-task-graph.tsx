import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import ReactFlow, {
  Background, BaseEdge, Controls, getSmoothStepPath, Handle, MarkerType, Position,
  type Edge, type EdgeProps, type Node, type NodeProps,
} from 'reactflow';
import type { OpcTask } from '../../shared/opc-types.js';
import { translate } from '../locale.js';
import { TaskSignal } from '../workflow/agent-progress.js';

const nodeWidth = 188;
const columnSpacing = 222;
const rowSpacing = 108;
const fitOptions = { padding: 0.16, maxZoom: 1, minZoom: 0.24 };
const flightTime = 720;
const rippleTime = 620;

type TaskNodeData = {
  task: OpcTask;
  selected: boolean;
  ready: boolean;
  departure?: number;
  arrival?: number;
  select(id: string): void;
};

function TaskNode({ data: { task, selected, ready, departure, arrival, select } }: NodeProps<TaskNodeData>) {
  return <>
    <Handle type="target" position={Position.Top} isConnectable={false} />
    <button type="button" className="af-opc-graph-node nodrag nopan"
      data-status={task.status} data-ready={ready || undefined}
      aria-pressed={selected} onClick={() => select(task.id)}>
      {departure !== undefined && <span key={`start:${departure}`} className="af-opc-origin-flash" aria-hidden="true" />}
      {arrival !== undefined && <span key={arrival} className="af-opc-node-ripple"
        style={{ animationDelay: `${flightTime}ms`, animationDuration: `${rippleTime}ms` }} aria-hidden="true" />}
      <strong title={task.title}>{task.title}</strong>
      <span className="af-opc-graph-node-meta">
        <small title={task.roleName}>{task.roleName}</small>
        <TaskSignal status={task.status} />
      </span>
    </button>
    <Handle type="source" position={Position.Bottom} isConnectable={false} />
  </>;
}

const nodeTypes = { opcTask: TaskNode };

type TaskEdgeData = { departure?: number };

function EdgePulse({ path }: { path: string }) {
  const motion = useRef<SVGAnimateMotionElement>(null);
  const duration = `${flightTime}ms`;
  useLayoutEffect(() => { motion.current?.beginElement?.(); }, []);
  return <g className="af-opc-edge-pulse" aria-hidden="true" style={{ animationDuration: duration }}>
    <path d={path} pathLength={1} className="af-opc-edge-trail" style={{ animationDuration: duration }} />
    <circle r={3.5} className="af-opc-edge-packet">
      <animateMotion ref={motion} begin="indefinite" path={path} dur={duration} fill="freeze" />
    </circle>
  </g>;
}

function DependencyEdge({ id, data, markerEnd, style, ...coordinates }: EdgeProps<TaskEdgeData>) {
  const [path] = getSmoothStepPath(coordinates);
  return <>
    <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} />
    {data?.departure !== undefined && <EdgePulse key={data.departure} path={path} />}
  </>;
}

const edgeTypes = { opcDependency: DependencyEdge };

export function OpcTaskGraph({ waves, selectedId, select }: {
  waves: OpcTask[][];
  selectedId?: string;
  select(id: string): void;
}) {
  const tasks = useMemo(() => new Map(waves.flat().map(task => [task.id, task])), [waves]);
  const previous = useRef(tasks);
  const [effects, setEffects] = useState(() => ({
    accepted: new Map<string, number>(), unlocked: new Map<string, number>(),
  }));

  useEffect(() => {
    const before = previous.current;
    previous.current = tasks;
    if (before === tasks || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const departure = performance.now();
    const newAcceptances = new Map<string, number>();
    for (const task of tasks.values()) {
      if (task.status === 'succeeded' && before.has(task.id) && before.get(task.id)?.status !== 'succeeded') {
        newAcceptances.set(task.id, departure);
      }
    }
    if (!newAcceptances.size) return;
    const newUnlocks = new Map<string, number>();
    for (const task of tasks.values()) {
      if (before.get(task.id)?.status === 'pending' && task.dependsOn.some(id => newAcceptances.has(id)) &&
        task.dependsOn.every(id => tasks.get(id)?.status === 'succeeded')) {
        newUnlocks.set(task.id, departure);
      }
    }
    setEffects(current => ({
      accepted: new Map([...current.accepted, ...newAcceptances]),
      unlocked: new Map([...current.unlocked, ...newUnlocks]),
    }));
  }, [tasks]);

  useEffect(() => {
    if (!effects.accepted.size) return;
    const timer = window.setTimeout(() => {
      setEffects({ accepted: new Map(), unlocked: new Map() });
    }, flightTime + rippleTime + 80);
    return () => window.clearTimeout(timer);
  }, [effects]);

  const { nodes, edges } = useMemo(() => {
    const nodes: Node<TaskNodeData>[] = waves.flatMap((wave, depth) => wave.map((task, index) => ({
      id: task.id,
      position: { x: (index - (wave.length - 1) / 2) * columnSpacing, y: depth * rowSpacing },
      data: {
        task, selected: task.id === selectedId, select,
        ready: task.status === 'pending' && task.dependsOn.every(id => tasks.get(id)?.status === 'succeeded'),
        departure: effects.accepted.get(task.id),
        arrival: effects.unlocked.get(task.id),
      },
      style: { width: nodeWidth },
      type: 'opcTask',
    })));
    const edges: Edge<TaskEdgeData>[] = [...tasks.values()].flatMap((task) => task.dependsOn.flatMap((id) => {
      const dependency = tasks.get(id);
      if (!dependency) return [];
      const ready = dependency.status === 'succeeded';
      const related = selectedId === id || selectedId === task.id;
      const color = related ? 'var(--opc-accent)' : ready ? 'var(--opc-mint)' : 'var(--opc-graph-edge)';
      return [{
        id: `${id}:${task.id}`, source: id, target: task.id, type: 'opcDependency',
        data: { departure: ready ? effects.accepted.get(id) : undefined },
        style: { stroke: color, strokeWidth: related ? 2 : 1.3, strokeDasharray: ready ? undefined : '4 3' },
        markerEnd: { type: MarkerType.ArrowClosed, color },
      }];
    }));
    return { nodes, edges };
  }, [waves, tasks, effects, selectedId, select]);

  return <section className="af-opc-graph" aria-label={translate('tasks.dependencyGraph')}>
    <h2>{translate('tasks.dependencyGraph')}</h2>
    <div className="af-opc-graph-canvas">
      <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
        fitView fitViewOptions={fitOptions} minZoom={0.24} maxZoom={1.4}
        nodesDraggable={false} nodesConnectable={false} nodesFocusable={false}
        edgesFocusable={false} elementsSelectable={false} zoomOnScroll={false}
        panOnScroll={false} proOptions={{ hideAttribution: true }}>
        <Background gap={18} size={1} color="var(--opc-graph-grid)" />
        <Controls showInteractive={false} fitViewOptions={fitOptions} />
      </ReactFlow>
    </div>
  </section>;
}
