import type { Role } from './types.js';
import type { TaskBlocker, TasklistDeliverable } from './tasklist-types.js';

export type WorkflowVerdict = 'pass' | 'conditional_pass' | 'fail';

export interface WorkflowRoute {
  provider: string;
  model: string;
  reasoningEffort?: string;
}

export interface WorkflowStep {
  id: string;
  agent: string;
  route?: WorkflowRoute;
  task: string;
  scope?: string;
  deliverable?: string;
  acceptance?: string;
  dependsOn: string[];
  output?: 'verdict';
  wave: number;
}

export interface WorkflowState {
  id: string;
  kind: 'steps' | 'approval' | 'final';
  steps: WorkflowStep[];
  on: Record<string, string>;
  approval?: string;
  final?: 'success' | 'failure';
}

export interface WorkflowDefinition {
  version: 1;
  id: string;
  initial: string;
  maxTransitions: number;
  designLocks?: string[];
  deliverables?: TasklistDeliverable[];
  states: Record<string, WorkflowState>;
}

export type WorkflowRunStatus = 'running' | 'waiting_approval' | 'interrupted' | 'cancelling' | 'cancelled' | 'succeeded' | 'failed';
export type WorkflowAttemptStatus = 'running' | 'succeeded' | 'failed' | 'interrupted' | 'cancelled';
export type WorkflowDecision = 'approved' | 'rejected';
export type WorkflowRoleSummary = Pick<Role, 'id' | 'name' | 'avatar' | 'category'>;

export interface WorkflowAgentSummary {
  visitId: string;
  stateId: string;
  stepId: string;
  roleId: string;
  roleName: string;
  roleAvatar?: Role['avatar'];
  provider?: string;
  task?: string;
  deliverable?: string;
  dependsOn?: string[];
  output?: string;
  status: WorkflowAttemptStatus | 'pending';
  sessionId?: string;
  wave: number;
  attempt: number;
}

export interface WorkflowApprovalSummary {
  stateId: string;
  status: 'waiting_approval' | 'approved' | 'rejected';
}

export interface WorkflowRunSummary {
  id: string;
  workflowId: string;
  status: WorkflowRunStatus;
  currentState: string;
  updatedAt: string;
  revision: number;
  parentSessionId: string;
  agents: WorkflowAgentSummary[];
  graph: {
    initial: string;
    states: { id: string; kind: WorkflowState['kind']; final?: WorkflowState['final'] }[];
    transitions: { from: string; to: string; event: string }[];
  };
  lastTransition?: { from: string; to: string; sequence: number };
  approvalState?: WorkflowApprovalSummary;
}

export interface WorkflowSummarySnapshot {
  sequence: number;
  runs: WorkflowRunSummary[];
}

export interface WorkflowAttempt {
  id: string;
  stepId: string;
  wave: number;
  number: number;
  status: WorkflowAttemptStatus;
  startedAt: string;
  finishedAt?: string;
  sessionId?: string;
  output?: string;
  verdict?: WorkflowVerdict;
  error?: string;
}

export interface WorkflowApproval {
  id: string;
  visitId: string;
  stateId: string;
  message: string;
  requestedAt: string;
  decision?: WorkflowDecision;
  decidedAt?: string;
}

export interface WorkflowVisit {
  id: string;
  stateId: string;
  enteredAt: string;
  exitedAt?: string;
  transition?: WorkflowVerdict | WorkflowDecision;
  attempts: WorkflowAttempt[];
  approval?: WorkflowApproval;
}

export interface WorkflowEventDetails {
  type: 'run.started' | 'run.retried' | 'run.interrupted' | 'run.cancelling' | 'run.finished'
    | 'state.entered' | 'state.transitioned' | 'wave.started' | 'wave.finished'
    | 'step.started' | 'step.session' | 'step.finished' | 'approval.requested' | 'approval.decided'
    | 'blocker.recorded' | 'blocker.resolved';
  status?: WorkflowRunStatus | WorkflowAttemptStatus;
  visitId?: string;
  stateId?: string;
  nextState?: string;
  stepId?: string;
  attemptId?: string;
  wave?: number;
  sessionId?: string;
  approvalId?: string;
  blockerId?: string;
  result?: WorkflowVerdict | WorkflowDecision;
  error?: string;
}

export interface WorkflowEvent extends WorkflowEventDetails {
  sequence: number;
  at: string;
}

export interface WorkflowRun {
  version: 1;
  id: string;
  source: string;
  langxSource?: string;
  definition: WorkflowDefinition;
  definitionHash: string;
  confirmation?: { id: string; at: string; callId?: string };
  roleBindings?: Record<string, WorkflowRoleSummary>;
  sessionId: string;
  cwd: string;
  objective?: string;
  status: WorkflowRunStatus;
  currentState: string;
  transitions: number;
  visits: WorkflowVisit[];
  events: WorkflowEvent[];
  approval?: WorkflowApproval;
  blockers?: TaskBlocker[];
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowSummaryUpdate {
  sequence: number;
  runId: string;
  revision: number;
  summary: WorkflowRunSummary | null;
}

interface ChatWorker {
  id: string;
  state: string;
  step: string;
  attempt: number;
  status: WorkflowAttempt['status'];
  sessionId?: string;
  role?: WorkflowRoleSummary;
  agent: string;
  route?: WorkflowRoute;
}

export interface WorkflowChatSummary {
  name: string;
  status: WorkflowRun['status'];
  workers: ChatWorker[];
}

export interface WorkflowLibraryItem {
  id: string;
  name: string;
  stateCount: number;
  stepCount: number;
  savedAt: string;
}

export interface WorkflowSource {
  source: string;
  sourceLanguage?: 'langx' | 'yaml';
  compiledSource?: string;
  canonicalLangxSource?: string;
}

export interface WorkflowLibraryDetail extends WorkflowLibraryItem, WorkflowSource {
  definition: WorkflowDefinition;
  digest: string;
}

export interface WorkflowRoleReference {
  roleId: string;
  sourceReference: string;
  missing: boolean;
}

export interface WorkflowEditorPreview extends WorkflowSource {
  definition: WorkflowDefinition;
  roleReferences: WorkflowRoleReference[];
}
