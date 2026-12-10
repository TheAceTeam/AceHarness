import { taskToolName } from '../../shared/workflow-mode.js';
import type { NativeAgent } from '../native-agent.js';
import type { createOpcService } from './opc-service.js';

const string = { type: 'string' };

export function createOpcTool(opc: ReturnType<typeof createOpcService>, isOpc: (agent?: NativeAgent) => boolean) {
  return {
    name: taskToolName,
    description: 'Manage the current session’s task board. Before plan, identify the independently acceptable outcomes from the request and assign each its own producer. Submit deliverables with the new tasks. Use board to read the whole plan and blocker history, or list to read tasks. Dispatch only when dependencies are accepted. Review completed work against its acceptance criteria using observed pass/fail evidence. Use record_blocker and resolve_blocker for concrete problems encountered during work.',
    parameters: { type: 'object', required: ['action'], additionalProperties: false, properties: {
      action: { type: 'string', enum: ['plan', 'list', 'board', 'dispatch', 'review', 'record_blocker', 'resolve_blocker'] }, taskId: string,
      designLocks: { type: 'array', items: string, description: 'Complete current list of confirmed design locks. When supplied, replace the previous list. Omit to keep the current locks.' },
      deliverables: { type: 'array', description: 'Required when adding tasks. List outcomes that can be accepted independently, with a distinct producing task ID from this batch for each. Include files, evidence and handoff notes for the same outcome together.',
        items: { type: 'object', additionalProperties: false, required: ['outcome', 'producer'], properties: { outcome: string, producer: string } } },
      tasks: { type: 'array', items: { type: 'object', additionalProperties: false,
        required: ['id', 'title', 'roleId', 'scope', 'deliverable', 'acceptance'],
        properties: { id: string, title: string, roleId: string,
          scope: { type: 'string', description: 'One bounded outcome, relevant inputs and the files or surfaces owned by this task. State that the task is read-only when applicable.' },
          acceptance: { type: 'string', description: 'Observable checks and the evidence needed to accept the result.' },
          deliverable: { type: 'string', description: 'Expected artifact or handoff for downstream work.' },
          dependsOn: { type: 'array', items: string, description: 'Prior tasks whose accepted results unlock this task.' } } } },
      route: { type: 'object', additionalProperties: false, required: ['provider', 'model'],
        properties: { provider: string, model: string, reasoningEffort: string } },
      passed: { type: 'boolean' }, evidence: string,
      summary: { type: 'string', description: 'Actual blocker, evidence and what it prevents. taskId is optional.' },
      blockerId: string, resolution: { type: 'string', description: 'What resolved the blocker and how that was verified.' },
    } },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, text: string) => [{ type: 'text' as const, text }],
    },
    isConcurrencySafe: (args: unknown) => (args as { action?: string } | null)?.action === 'dispatch',
    async execute(args: Record<string, unknown>, { agent, signal }: { agent?: NativeAgent; signal: AbortSignal }) {
      if (!agent || !isOpc(agent)) throw new Error('Select OPC mode for the main session.');
      return JSON.stringify(await opc.execute(agent, args, signal));
    },
  };
}
