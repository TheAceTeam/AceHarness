import type { CopyKey } from '../locale.js';
import type { WorkflowAgentSummary, WorkflowRunStatus } from '../../shared/workflow-types.js';

export const workflowRunLabels: Record<WorkflowRunStatus, CopyKey> = {
  running: 'status.running', waiting_approval: 'status.waitingApproval', cancelling: 'status.cancelling',
  interrupted: 'status.interrupted', succeeded: 'status.succeeded', failed: 'status.failed', cancelled: 'status.cancelled',
};

export const workflowAgentLabels: Record<WorkflowAgentSummary['status'], CopyKey> = {
  pending: 'status.queued', running: 'status.running', succeeded: 'status.succeeded',
  failed: 'status.failed', interrupted: 'status.interrupted', cancelled: 'status.cancelled',
};
