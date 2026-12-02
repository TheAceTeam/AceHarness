import { describe, expect, it } from 'vitest';
import { stateMachineWorkflowSchema, workflowStepReviewSchema } from '@/lib/core/schemas';

describe('canonical Agent step review contract', () => {
  it('defaults Supervisor review to a bounded 60-point policy', () => {
    expect(workflowStepReviewSchema.parse({})).toMatchObject({
      reviewEnabled: false,
      scoreThreshold: 60,
      maxIterations: 3,
      noProgressLimit: 2,
      onExhausted: 'escalate',
    });
  });

  it('allows Script steps in explicit concurrency groups', () => {
    const result = stateMachineWorkflowSchema.safeParse({
      workflow: {
        name: 'canonical',
        mode: 'state-machine',
        states: [{
          id: 'state-1',
          name: '执行',
          isInitial: true,
          isFinal: true,
          steps: [
            {
              id: 'script-a',
              name: '脚本 A',
              type: 'script',
              agent: '',
              task: '并发脚本',
              script: { interpreter: 'shell', source: 'echo a', timeoutMs: 1000, onFailure: { action: 'stop' } },
              parallelGroup: 'branch-1',
              concurrency: { groupId: 'branch-1', branchId: 'a', joinPolicy: { mode: 'all' } },
            },
            {
              id: 'agent-b',
              name: 'Agent B',
              type: 'agent',
              agent: 'builder',
              task: '并发 Agent',
              parallelGroup: 'branch-1',
              concurrency: { groupId: 'branch-1', branchId: 'b', joinPolicy: { mode: 'all' } },
            },
          ],
          transitions: [],
        }],
        maxTransitions: 50,
      },
      context: {},
    });
    expect(result.success).toBe(true);
  });
});
