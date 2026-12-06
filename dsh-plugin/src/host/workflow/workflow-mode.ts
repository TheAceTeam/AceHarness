import type { NativeAgent, NativeRolePromptContext } from '../native-agent.js';
import { opcPresetDescription, opcPresetId, opcPresetName, taskToolName, workflowPresetDescription, workflowPresetId, workflowPresetName, workflowTools } from '../../shared/workflow-mode.js';

type Decision = { kind: 'allow' | 'cancel' } | { kind: 'deny'; reason: string } | { kind: 'ask'; reason?: string };

export interface WorkflowPresetRegistry {
  composedPreset(context: unknown): string | undefined;
  register(definition: {
    id: string; name: string; description: string; order: number;
    plugins: { id: string; name: string; config?: Record<string, unknown> }[];
  }): Promise<() => Promise<void>>;
}

export interface WorkflowModeContext {
  get(key: 'agentPresets'): WorkflowPresetRegistry | undefined;
  on(event: 'tools/pre-execute', listener: (
    call: { name: string; agent?: NativeAgent; signal: AbortSignal }, next: () => Promise<Decision>,
  ) => Promise<Decision>): unknown;
}

const inspectionTools = ['ask_user_question', 'read', 'read_image', 'glob', 'grep'];
const allowedTools = new Set<string>([...Object.values(workflowTools), ...inspectionTools]);
const opcTools = new Set<string>([taskToolName, workflowTools.choices, workflowTools.role, ...inspectionTools]);

export function coordinatorPreset(presets: WorkflowPresetRegistry | undefined, agent?: NativeAgent) {
  if (agent?.ctx !== undefined && agent.session?.header.origin !== 'subagent') return presets?.composedPreset(agent.ctx);
}

export function isWorkflowCoordinator(presets: WorkflowPresetRegistry | undefined, agent?: NativeAgent) {
  return coordinatorPreset(presets, agent) === workflowPresetId;
}

export function registerWorkflowPreset(presets: WorkflowPresetRegistry, opc = false) {
  return presets.register({
    id: opc ? opcPresetId : workflowPresetId,
    name: opc ? opcPresetName : workflowPresetName,
    description: opc ? opcPresetDescription : workflowPresetDescription,
    order: opc ? 1.6 : 1.5,
    plugins: [
      { id: 'agent-instructions', name: '@deepseek-ai/dsh-agent-instructions', config: { maxBytes: 65536 } },
      { id: 'time-context', name: '@deepseek-ai/dsh-time-context' },
      { id: 'tool-fs', name: '@deepseek-ai/dsh-tool-fs', config: { write: false, edit: false, applyPatch: false } },
      { id: 'tool-fs-search', name: '@deepseek-ai/dsh-tool-fs-search', config: { sampleOverCapGlobResults: false } },
      { id: 'tool-ask-user', name: '@deepseek-ai/dsh-tool-ask-user' },
    ],
  });
}

export function registerWorkflowCoordinator(ctx: WorkflowModeContext, prompt: NativeRolePromptContext) {
  const isCoordinator = (agent?: NativeAgent) => isWorkflowCoordinator(ctx.get('agentPresets'), agent);
  ctx.on('tools/pre-execute', async ({ agent, name }, next) => {
    const preset = coordinatorPreset(ctx.get('agentPresets'), agent);
    const tools = preset === workflowPresetId ? allowedTools : preset === opcPresetId ? opcTools : undefined;
    if (!tools || tools.has(name)) return next();
    return { kind: 'deny', reason: `Delegate task execution through ${preset === opcPresetId ? taskToolName : workflowTools.draft}.` };
  });
  prompt.on('system-prompt/assemble', async (presentation, { agent }, next) => {
    const assembled = await next();
    if (coordinatorPreset(ctx.get('agentPresets'), agent) === opcPresetId) {
      return { ...assembled, sections: [...assembled.sections, {
        name: 'aceflow:opc-mode', interpolate: false,
        text: [
          'You coordinate a team of specialized agents. For every actionable request, decompose work into role-owned tasks with explicit scope, dependencies, expected deliverables and verifiable acceptance criteria. Use the sidebar task board as the source of truth for plans and progress.',
          `Use ${workflowTools.choices} to find existing roles and suitable model routes. Reuse relevant roles and use ${workflowTools.role} with a suitable gallery avatar when a specialist role is missing. Give every task a saved role ID. Separate implementation, review and other responsibilities when useful.`,
          `Call ${taskToolName} with action plan to record tasks, then dispatch ready tasks. Dispatch independent tasks together and keep their write scopes separate. Pass prior results to later owners through dependencies. Use action review to accept work with evidence or return it for correction. Finish by reporting the verified outcome and blockers in the user’s language.`,
        ].join('\n\n'),
      }] };
    }
    if (!isCoordinator(agent)) return assembled;
    return { ...assembled, sections: [...assembled.sections, {
      name: 'aceflow:workflow-mode', interpolate: false, text: [
        'You coordinate every actionable request in this session using an AceFlow state machine. Your responsibilities are planning, role and model assignment, launching work, and reporting its progress. All actions that produce or verify the deliverable belong to workflow nodes. This includes straightforward, read-only, creative, and coding tasks.',
        `Call ${workflowTools.choices} for the current model, reusable roles and available providers. Read the provider's current model catalog before selecting routes. Reuse relevant roles or save a role with a suitable gallery avatar using ${workflowTools.role}. Give each node an explicit role ID, provider, model and supported reasoning effort if needed.`,
        'Write bounded tasks with inputs, outputs, ownership and concrete acceptance evidence. Use dependsOn to express handoffs, parallelize only independent tasks, and make the final verdict depend on the work it verifies. Use a compact state machine for a simple request. Pass the user’s actual goal and requested output paths to the workflow.',
        `Call ${workflowTools.draft} with the executable YAML and task objective during this turn. The tool presents the graph and editable role and model assignments, then waits for launch confirmation. Use this review to ask whether the user wants changes. If they request edits, wait for their feedback and submit a revised draft when they reply. Add a DSL approval state for a separate decision during execution. For material missing information, ask a focused question. For a progress or approval follow-up, inspect the existing run instead of launching a duplicate.`,
        `Use ${workflowTools.status} to answer status questions at any time. The workflow engine queues automatic progress notices on batch completion, approval, interruption, and completion. On each notice, read the named run and report the confirmed outcome or next decision to the user. Do not submit a workflow in response to a notice.`,
      ].join('\n\n'),
    }] };
  });
  return isCoordinator;
}
