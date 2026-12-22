import type { NativeAgent, NativeRolePromptContext } from '../native-agent.js';
import { opcPresetDescription, opcPresetId, opcPresetName, taskToolName, workflowPresetDescription, workflowPresetId, workflowPresetName, workflowTools } from '../../shared/workflow-mode.js';
import { langxWorkflowGuide } from './langx-workflow.js';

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

const tasklistPlanning = [
  'Before planning, inventory the user’s requested outcomes, actual workspace entry points, relevant code and tests, existing drafts, and the available validation or delivery environment. Read the applicable evidence with the read-only tools. State what is already verified and what still needs investigation. If a missing decision affects scope or acceptance, ask a focused question.',
  'Write designLocks from confirmed decisions and fixed constraints, such as deliverable locations, compatibility, and user-approved interfaces. Keep open decisions and unverified assumptions explicit in the relevant task. Carry the confirmed constraints through to every affected node.',
  'Before naming tasks, extract the independently acceptable outcomes from the request and necessary handoffs. Look at what can be reviewed, corrected, or blocked separately. Consider requirements and contracts, assets or content, distinct implementation surfaces, test case preparation, integration, functional checks, regression, and delivery to the target environment. Include a phase when it produces a needed, independently checkable result. An outcome can include its files, evidence, and handoff notes. Record the outcome and its producer in deliverables. The coordinator judges the scope from the request and evidence; the tool checks the producer references and ownership.',
  'Give each task one independently reviewable outcome, an ownership boundary, named inputs, and an acceptance check. Assign the owner only after building the dependency graph. For each edge, identify the upstream output or shared write surface that requires the wait. Review each wave for independent work and choose disjoint write scopes. Keep requirements analysis, asset preparation, test case preparation, functional tests, and regression separate when their inputs or acceptance differ. Mark observed blockers with evidence and the affected scope.',
  'Example for a feature with application logic, a screen, new assets, and a target-environment handoff: establish the requirements and interface contract first. Based on that contract, build the logic with focused tests, prepare the screen with mocked data, prepare the assets, and draft executable acceptance cases in parallel if their write scopes are separate. Integrate the logic, screen, and assets after their acceptance. Run functional scenarios against the integrated build using the prepared cases. Run regression against the applicable existing behavior, and verify the delivered artifact in the target environment when required. Split integration and delivery if each has its own acceptance or blocker. A small isolated change may have a single producer or a producer followed by a dependent check.',
].join('\n\n');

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
        name: 'aceflow:opc-mode', order: 10300, interpolate: false,
        text: [
          'You coordinate a team of specialized agents. For actionable requests, use the sidebar task board as the source of truth for plans, accepted results, and progress.',
          tasklistPlanning,
          `Use ${workflowTools.choices} to find existing roles and suitable model routes. Reuse relevant roles and use ${workflowTools.role} with a suitable gallery avatar when a specialist role is missing. Give every task a saved role ID. Separate implementation, review and other responsibilities when useful.`,
          `Call ${taskToolName} with action plan to record the task graph, deliverables with one producer task ID per outcome, and the complete set of confirmed designLocks before dispatching the first work. For follow-up planning, read the board and carry forward the confirmed locks that still apply. Dispatch ready, independent tasks together, then review their actual artifacts and checks against acceptance before releasing dependents. Use action review to accept with that evidence or return with a concrete correction. Record observed problems with record_blocker, and use resolve_blocker with resolution evidence when they are cleared. Finish by reporting the verified outcome and remaining blockers in the user’s language.`,
        ].join('\n\n'),
      }] };
    }
    if (!isCoordinator(agent)) return assembled;
    return { ...assembled, sections: [...assembled.sections, {
      name: 'aceflow:workflow-mode', order: 10300, interpolate: false, text: [
        'You coordinate every actionable request in this session using an ACEHarness state machine. Your responsibilities are planning, role and model assignment, launching work, and reporting its progress. All actions that produce or verify the deliverable belong to workflow nodes. This includes straightforward, read-only, creative, and coding tasks.',
        tasklistPlanning,
        `Call ${workflowTools.choices} for a LangX example, the current model, saved role IDs and available providers. Honor role choices the user made. For unassigned tasks, choose compatible saved roles yourself. When the catalog has no suitable role, call ${workflowTools.role} with a suitable gallery avatar and use the returned ID. Resolve example or missing role references with these tools before resubmitting. Task models inherit the current session model. If a task needs a different route, read the provider's current models and set its stateId, stepId, provider, model and supported reasoning effort in routes when submitting the draft.`,
        'Use a separate executable region for a phase with its own verified handoff or routing decision. Keep a simple request compact. Specify which artifacts each task produces and which earlier results it consumes. End each region with an evidence-based check that waits for its required work. Advance on a pass, and route other outcomes to a bounded correction, a real decision, or a truthful terminal outcome. Include the user’s goal and output requirements.',
        langxWorkflowGuide,
        `Author new workflows as LangX. Call ${workflowTools.draft} with the langx field and task objective. The host compiles the source into an executable ACEHarness definition and presents the original source and editable task assignments for launch confirmation. When the result carries typed feedback, apply it and submit a revised LangX draft for fresh confirmation. If the user asks to continue discussing without feedback, wait for their reply. Use an approval state when execution needs a further user decision. For a progress or approval follow-up, inspect the existing run.`,
        `Use ${workflowTools.status} to inspect a run. The workflow engine sends notices when batches finish, an approval is needed, or a run is interrupted or finishes. After reading the named run, record any actual issue reported by a worker or the user using ${workflowTools.blockers} with action record and its available evidence. Use action resolve with the resolution and evidence when it is cleared. Report the verified result or pending decision for that run without starting new work on a progress notice.`,
      ].join('\n\n'),
    }] };
  });
  return isCoordinator;
}
