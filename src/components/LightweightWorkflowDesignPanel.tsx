'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { StateMachineState, WorkflowStep, WorkflowTaskInputConfig } from '@/lib/core/schemas';
import {
  LIGHTWEIGHT_TASKLIST_SKILL,
  LIGHTWEIGHT_WORKFLOW_DESCRIPTION,
} from '@/lib/workflow/lightweight';
import { isWorkflowStepSelectableAgent } from '@/lib/agent/catalog';
import WorkflowCanvasShell from '@/components/workflow/WorkflowCanvasShell';
import { compileCanvasDocument } from '@/lib/workflow/canvas-compiler';
import type { WorkflowCanvasDocument, WorkflowCanvasNode } from '@/lib/workflow/canvas-contract';
import { normalizeWorkflowTaskInputFieldDefinitions, type WorkflowTaskInputFieldDefinition } from '@/lib/workflow/task-input';
import type { WorkflowNodeResources, WorkflowNodeAgent } from '@/components/workflow/WorkflowNodeFields';

export type LightweightWorkflowDesignMetadata = {
  workflowName?: string;
  workspace?: string;
};

type LightweightWorkflowDesignPanelProps = WorkflowNodeResources & {
  states: StateMachineState[];
  onStatesChange?: (states: StateMachineState[]) => void;
  availableAgents: WorkflowNodeAgent[];
  metadata?: LightweightWorkflowDesignMetadata;
  canvas?: WorkflowCanvasDocument;
  taskInput?: WorkflowTaskInputConfig;
  onTaskInputFieldsChange?: (fields: WorkflowTaskInputFieldDefinition[]) => void;
  onCanvasChange?: (canvas: WorkflowCanvasDocument, states?: StateMachineState[]) => void;
};

export function hasLightweightWorkflowTopology(states: StateMachineState[]): boolean {
  const state = states[0];
  const step = state?.steps?.[0];
  return states.length === 1
    && Boolean(state?.isInitial)
    && Boolean(state?.isFinal)
    && (state?.transitions?.length || 0) === 0
    && (state?.steps?.length || 0) === 1
    && step?.type !== 'subworkflow'
    && Array.isArray(step?.skills)
    && step.skills.includes(LIGHTWEIGHT_TASKLIST_SKILL);
}

function nodeFromStep(step: WorkflowStep, index: number): WorkflowCanvasNode {
  const kind = step.type === 'script' ? 'script' : step.type === 'subworkflow' ? 'subworkflow' : 'agent';
  return {
    id: step.id || `step:${index + 1}`,
    kind,
    title: step.name || `步骤 ${index + 1}`,
    description: step.task,
    position: { x: 220 + index * 280, y: index % 2 === 0 ? 200 : 120 },
    executionData: { step },
    ...(kind === 'agent' ? {
      agent: {
        name: step.agent || 'generalist',
        skills: step.skills || [LIGHTWEIGHT_TASKLIST_SKILL],
        mcpServers: step.mcpServers,
        review: step.review || { reviewEnabled: false, scoreThreshold: 60, maxIterations: 3, noProgressLimit: 2, onExhausted: 'escalate' as const },
      },
    } : {}),
    ...(kind === 'script' ? {
      script: {
        interpreter: step.script?.interpreter || 'shell',
        command: step.script?.source || '',
        onFailure: step.script?.onFailure?.action === 'continue' ? 'continue' as const : 'stop' as const,
      },
    } : {}),
    ...(kind === 'subworkflow' ? {
      subworkflow: {
        workflowRef: step.workflow || step.subworkflow?.configFile || '',
        workflowMode: step.subworkflow?.workflowMode || 'state-machine',
        version: step.subworkflow?.version,
        snapshotPolicy: step.subworkflow?.snapshotPolicy || 'pin-content-hash',
        inputMapping: step.inputMapping || step.subworkflow?.inputMapping || {},
        outputMapping: step.outputMapping || step.subworkflow?.outputMapping || {},
        onFailure: step.onFailure || step.subworkflow?.onFailure || 'stop',
      },
    } : {}),
  } as WorkflowCanvasNode;
}

function statesToCanvas(states: StateMachineState[]): WorkflowCanvasDocument {
  const state = states[0] || {
    name: '执行',
    description: LIGHTWEIGHT_WORKFLOW_DESCRIPTION,
    isInitial: true,
    isFinal: true,
    steps: [],
    transitions: [],
  } as StateMachineState;
  const stepNodes = state.steps.map(nodeFromStep);
  const nodes: WorkflowCanvasNode[] = [
    { id: 'start', kind: 'start', title: '开始', position: { x: 0, y: 120 } },
    ...stepNodes,
    { id: 'end', kind: 'end', title: '完成', position: { x: 220 + stepNodes.length * 280, y: stepNodes.length % 2 === 0 ? 200 : 120 } },
  ];
  const edges: WorkflowCanvasDocument['edges'] = [];
  let previous = 'start';
  stepNodes.forEach((node) => {
    edges.push({ id: `edge:${previous}:${node.id}`, source: previous, target: node.id });
    previous = node.id;
  });
  edges.push({ id: `edge:${previous}:end`, source: previous, target: 'end' });
  return {
    schemaVersion: 1,
    executionProfile: 'state-machine-canonical',
    nodes,
    edges,
    metadata: { title: state.name || '轻量工作流', description: state.description || LIGHTWEIGHT_WORKFLOW_DESCRIPTION },
  };
}

export default function LightweightWorkflowDesignPanel({
  states,
  onStatesChange,
  availableAgents,
  metadata,
  canvas,
  onCanvasChange,
  taskInput,
  onTaskInputFieldsChange,
  availableSkills,
  availableMcpServers,
}: LightweightWorkflowDesignPanelProps) {
  const initialDocument = useMemo(() => statesToCanvas(states), [states]);
  const [document, setDocument] = useState<WorkflowCanvasDocument>(initialDocument);
  const localChangeRef = useRef(false);
  const workflowStepAgents = useMemo(() => availableAgents.filter(isWorkflowStepSelectableAgent), [availableAgents]);

  useEffect(() => {
    if (localChangeRef.current) {
      localChangeRef.current = false;
      return;
    }
    setDocument(initialDocument);
  }, [initialDocument]);

  const handleDocumentChange = (next: WorkflowCanvasDocument) => {
    setDocument(next);
    const compiled = compileCanvasDocument(next, { lightweight: true, workflowName: metadata?.workflowName });
    if (!compiled.ok || !compiled.config) {
      onCanvasChange?.(next);
      return;
    }
    const nextStates = compiled.config.workflow.states.map((state) => ({
      ...state,
      steps: state.steps.map((step) => ({
        ...step,
        skills: step.type === 'agent'
          ? Array.from(new Set([...(step.skills || []), LIGHTWEIGHT_TASKLIST_SKILL]))
          : step.skills,
      })),
    }));
    if (onCanvasChange) onCanvasChange(next, nextStates);
    else {
      localChangeRef.current = true;
      onStatesChange?.(nextStates);
    }
  };

  return (
    <WorkflowCanvasShell
      document={canvas || document}
      mode="lightweight"
      agents={workflowStepAgents}
      availableSkills={availableSkills}
      availableMcpServers={availableMcpServers}
      taskInputFields={normalizeWorkflowTaskInputFieldDefinitions(taskInput)}
      onTaskInputFieldsChange={onTaskInputFieldsChange}
      onChange={handleDocumentChange}
    />
  );
}
