export interface TasklistDeliverable {
  outcome: string;
  producer: string;
}

export interface TaskBlocker {
  id: string;
  summary: string;
  status: 'open' | 'resolved';
  createdAt: string;
  resolvedAt?: string;
  resolution?: string;
  taskId?: string;
  stateId?: string;
  stepId?: string;
}
