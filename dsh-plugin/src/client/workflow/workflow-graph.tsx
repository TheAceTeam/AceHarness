import { translate, useCopy, type CopyKey } from '../locale.js';
import { useCallback, useMemo } from 'react';
import StateMachineDiagram, { type StateDiagramCopyKey } from '@/components/StateMachineDiagram';
import type { StateMachineState, StateTransition, StateTransitionRecord, WorkflowStep } from '@/lib/core/schemas';
import type { WorkflowAttempt, WorkflowDefinition, WorkflowRoleSummary, WorkflowRun } from '../../shared/workflow-types.js';

const eventLabels: Record<string, CopyKey> = {
  pass: 'workflow.pass', conditional_pass: 'workflow.conditionalPass', fail: 'status.failed', approved: 'workflow.approve', rejected: 'workflow.reject',
};

export function eventLabel(event: string) {
  const key = eventLabels[event];
  return key ? translate(key) : event;
}

function condition(event: string): StateTransition['condition'] {
  if (event === 'pass' || event === 'conditional_pass' || event === 'fail') return { verdict: event };
  return {};
}

export function resolveStepRole(roles: WorkflowRoleSummary[], reference: string) {
  if (reference === 'dsh') return undefined;
  return roles.find(({ id }) => id === reference) ?? roles.find(({ name }) => name === reference);
}

export function getStepRole(reference: string, roles: WorkflowRoleSummary[], run?: WorkflowRun) {
  const bindings = run?.roleBindings;
  if (bindings && Object.hasOwn(bindings, reference)) return bindings[reference];
  return resolveStepRole(roles, reference);
}

function diagramStates(definition: WorkflowDefinition, roles: WorkflowRoleSummary[], run?: WorkflowRun): StateMachineState[] {
  return Object.values(definition.states).map((state) => {
    const counts = new Map<number, number>();
    for (const { wave } of state.steps) counts.set(wave, (counts.get(wave) ?? 0) + 1);
    const steps = [...state.steps].sort((left, right) => left.wave - right.wave).map((step): WorkflowStep => ({
      id: `${state.id}#${step.id}`, name: step.id, task: step.task, type: 'agent',
      agent: getStepRole(step.agent, roles, run)?.name ?? (step.agent === 'dsh' ? (run ? translate('roles.defaultDsh') : translate('workflow.unassignedRole')) : step.agent),
      parallelGroup: (counts.get(step.wave) ?? 0) > 1 ? String(step.wave) : undefined,
      provenance: step.output === 'verdict' ? { origin: 'user', managedRole: 'standard-closer' } : undefined,
    }));
    return {
      id: state.id, name: state.id, steps,
      description: state.approval ?? (state.final === 'success' ? translate('workflow.successState') : state.final === 'failure' ? translate('workflow.failureState') : undefined),
      type: state.kind === 'approval' ? 'human-checkpoint' : 'normal',
      isInitial: state.id === definition.initial, isFinal: state.kind === 'final',
      transitions: Object.entries(state.on).map(([event, to]) => ({
        to, condition: condition(event), priority: 100,
        label: eventLabel(event),
      })),
    };
  });
}

function diagramRun(run?: WorkflowRun) {
  const history: StateTransitionRecord[] = [];
  const latestVisits = new Map<string, WorkflowRun['visits'][number]>();
  const visits = run?.visits ?? [];
  for (const [index, visit] of visits.entries()) {
    latestVisits.set(visit.stateId, visit);
    const next = visits[index + 1];
    if (next && visit.transition) history.push({
      from: visit.stateId, to: next.stateId, reason: eventLabel(visit.transition),
      timestamp: visit.exitedAt ?? next.enteredAt, issues: [],
    });
  }
  const activeSteps: string[] = [];
  const completedSteps: string[] = [];
  const failedSteps: string[] = [];
  for (const visit of latestVisits.values()) {
    const latest = new Map<string, WorkflowAttempt>();
    for (const attempt of visit.attempts) latest.set(attempt.stepId, attempt);
    for (const { stepId, status } of latest.values()) {
      const key = `state:${visit.stateId}#${stepId}`;
      if (status === 'running') activeSteps.push(key);
      if (status === 'succeeded') completedSteps.push(key);
      if (status === 'failed' || status === 'interrupted') failedSteps.push(key);
    }
  }
  return { history, activeSteps, completedSteps, failedSteps };
}

export function WorkflowGraph({ definition, roles, run, select, compact }: {
  definition: WorkflowDefinition; roles: WorkflowRoleSummary[]; run?: WorkflowRun; compact?: boolean;
  select(stateId: string, stepId?: string): void;
}) {
  const { revision } = useCopy();
  const diagramCopy = useCallback((key: StateDiagramCopyKey) => translate(`diagram.${key}`), [revision]);
  const states = useMemo(() => diagramStates(definition, roles, run), [definition, roles, run, revision]);
  const { history, activeSteps, completedSteps, failedSteps } = useMemo(() => diagramRun(run), [run, revision]);
  const isRunning = run?.status === 'running' || run?.status === 'cancelling';
  const currentState = isRunning || run?.status === 'waiting_approval' ? run?.currentState : undefined;
  return <div className="afw-ace-diagram">
    <StateMachineDiagram states={states} semanticsScope={run ? 'run' : 'configuration'} includeSyntheticApproval={false} showLegend={!compact} translate={diagramCopy}
      stateHistory={history} activeSteps={activeSteps} completedSteps={completedSteps} failedSteps={failedSteps}
      currentState={currentState} isRunning={isRunning} allowForceTransition={false} onStateClick={select}
      onTransitionClick={(_from, target) => select(target)}
      onStepClick={(step: WorkflowStep) => {
        const [stateId, stepId] = step.id?.split('#') ?? [];
        if (stateId) select(stateId, stepId);
      }} />
  </div>;
}
