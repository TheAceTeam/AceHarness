import type { RoleAvatarId } from './types.js';
import type { WorkflowRoute } from './workflow-types.js';
import type { TaskBlocker } from './tasklist-types.js';

export type OpcTaskStatus = 'pending' | 'running' | 'review' | 'succeeded' | 'failed' | 'interrupted';

export interface OpcTask {
  id: string;
  title: string;
  roleId: string;
  roleName: string;
  roleAvatar?: RoleAvatarId;
  scope: string;
  deliverable?: string;
  acceptance: string;
  dependsOn: string[];
  status: OpcTaskStatus;
  sessionId?: string;
  previousAttempts?: OpcAttempt[];
  output?: string;
  resultPreview?: string;
  evidence?: string;
  error?: string;
  route?: WorkflowRoute;
  startedAt?: string;
  finishedAt?: string;
  reviewedAt?: string;
}

export type OpcAttempt = Pick<OpcTask, 'roleName' | 'roleAvatar' | 'status' | 'route' | 'finishedAt' | 'evidence' | 'error'> & {
  sessionId: string;
};

export interface OpcBoardSnapshot {
  tasks: OpcTask[];
  designLocks: string[];
  blockers: TaskBlocker[];
}
