import { taskToolName } from '../../shared/workflow-mode.js';
import type { NativeAgent } from '../native-agent.js';
import type { createOpcService } from './opc-service.js';

const string = { type: 'string' };

export function createOpcTool(opc: ReturnType<typeof createOpcService>, isOpc: (agent?: NativeAgent) => boolean) {
  return {
    name: taskToolName,
    description: 'Manage the current session’s task board. Plan role-owned tasks, list their status, dispatch a ready task by ID, or review its completed result with pass/fail evidence. Failed or interrupted tasks can be dispatched again.',
    parameters: { type: 'object', required: ['action'], additionalProperties: false, properties: {
      action: { type: 'string', enum: ['plan', 'list', 'dispatch', 'review'] }, taskId: string,
      tasks: { type: 'array', items: { type: 'object', additionalProperties: false,
        required: ['id', 'title', 'roleId', 'scope', 'acceptance'],
        properties: { id: string, title: string, roleId: string, scope: string, acceptance: string,
          deliverable: { type: 'string', description: 'Expected artifact or handoff for downstream work.' },
          dependsOn: { type: 'array', items: string } } } },
      route: { type: 'object', additionalProperties: false, required: ['provider', 'model'],
        properties: { provider: string, model: string, reasoningEffort: string } },
      passed: { type: 'boolean' }, evidence: string,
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
