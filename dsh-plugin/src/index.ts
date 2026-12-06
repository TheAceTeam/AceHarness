import { createWorkflowReporter } from './host/workflow/workflow-reporting.js';
import { createAgentActivity, type AgentActivityContext } from './host/agent-activity.js';
import { createManagement } from './host/management.js';
import { registerLocalPage, registerWorkflowEventStream } from './host/web.js';
import type { WebContext } from './host/web.js';
import { createNativeExecutor, disableNativeTeamForWorkflow, registerNativeRolePrompt, resolveInheritedWorkflowModel, resolveNativeWorkspace } from './host/native-agent.js';
import type { NativeCatalogContext, NativeExecutionContext, NativeRolePromptContext, NativeSkillCatalog, NativeTeamContext } from './host/native-agent.js';
import type { RoleDraft } from './shared/types.js';
import type { WorkflowDefinition } from './shared/workflow-types.js';
import { createWorkflowEngine } from './host/workflow/workflow-engine.js';
import type { PreparedWorkflow } from './host/workflow/workflow-engine.js';
import { createWorkflowHost } from './host/workflow/workflow-service.js';
import { createWorkflowLibrary } from './host/workflow/workflow-library.js';
import { coordinatorPreset, registerWorkflowCoordinator, registerWorkflowPreset } from './host/workflow/workflow-mode.js';
import type { WorkflowModeContext, WorkflowPresetRegistry } from './host/workflow/workflow-mode.js';
import { registerWorkflowTurnReminder, type WorkflowTurnContext } from './host/workflow/workflow-turn.js';
import { opcPresetId, workflowTools } from './shared/workflow-mode.js';
import { createOpcService } from './host/opc/opc-service.js';
import { createOpcTool } from './host/opc/opc-tool.js';
import { authToolIssue, createProviderAuth, type AuthSettings, type CredentialStatus, type ModelStreamChunk } from './host/provider-auth.js';
import { createOnboarding } from './host/onboarding.js';
import type { OnboardingPluginManager } from './host/onboarding.js';
import { homedir } from 'node:os';
import { join } from 'node:path';

type ToolArgs = Record<string, unknown> & { source?: string; task?: string; config?: RoleDraft; provider?: string; savedRunId?: string; runId?: string };
type ToolAgent = { session: { header: { id: string; cwd?: string } } };
interface HostContext extends NativeExecutionContext, NativeRolePromptContext, NativeTeamContext, WorkflowTurnContext, AgentActivityContext {
  on: NativeRolePromptContext['on'] & WorkflowModeContext['on'] & WorkflowTurnContext['on'] & AgentActivityContext['on'] & (
    (event: 'llm/stream', listener: (input: { provider: string; signal?: AbortSignal },
      next: () => AsyncIterable<ModelStreamChunk>) => AsyncIterable<ModelStreamChunk>) => unknown
  );
  get(key: 'credentials'): CredentialStatus | undefined;
  get(key: 'settings'): AuthSettings | undefined;
  llm: NonNullable<NativeCatalogContext['llm']>;
  get(key: 'agentTeams'): ReturnType<NonNullable<NativeTeamContext['get']>>;
  get(key: 'sessionSkillCatalog'): NativeSkillCatalog | undefined;
  get(key: 'pluginManager'): OnboardingPluginManager | undefined;
  get(key: 'agentPresets'): WorkflowPresetRegistry | undefined;
  userQuestions: {
    ask(request: {
      agent: ToolAgent; signal: AbortSignal;
      questions: { id: string; question: string; detail: string; options: { label: string; description?: string }[];
        intent: { kind: 'plan-review'; approve: string } }[];
    }): Promise<{ answers: { id: string; selected: string[]; custom?: string }[] }>;
  };
  effect(register: () => () => Promise<void>): unknown;
  inject(services: ['agentPresets'], register: (ctx: {
    agentPresets: WorkflowPresetRegistry;
    effect(setup: () => AsyncGenerator<() => Promise<void>, void>): unknown;
  }) => void): unknown;
  inject(services: string[], register: (ctx: WebContext) => void): unknown;
  tools: {
    register<Result>(tool: {
      name: string;
      description: string;
      parameters: Record<string, unknown>;
      isConcurrencySafe?(args: unknown): boolean;
      output: {
        schema: Record<string, unknown>;
        render(args: unknown, result: Result): { type: 'text'; text: string }[];
        presentationMeta?(args: unknown, result: Result): { aceflow: 'workflow-run'; runId: string } | null;
      };
      execute(args: ToolArgs, context: {
        signal: AbortSignal;
        agent?: ToolAgent & NonNullable<ReturnType<NativeExecutionContext['agents']['get']>>;
        callId?: string;
      }): Promise<Result>;
    }, options?: { when(input: { agent?: NativeExecutionContext['agents'] extends { get(id: string): infer Agent } ? Agent : never }): boolean }): unknown;
  };
}

export const name = 'aceflow';
export const inject = ['tools', 'agents', 'subagents', 'typert', 'workingDirectory', 'llm', 'systemPrompt', 'userQuestions'];

const output = {
  schema: { type: 'string' },
  render: (_args: unknown, text: string) => [{ type: 'text' as const, text }],
};

type DraftResult = { text: string; runId?: string };
const draftOutput = {
  schema: {
    type: 'object', properties: { text: { type: 'string' }, runId: { type: 'string' } },
    required: ['text'], additionalProperties: false,
  },
  render: (_args: unknown, { text }: DraftResult) => [{ type: 'text' as const, text }],
  presentationMeta: (_args: unknown, { runId }: DraftResult) => runId ? { aceflow: 'workflow-run' as const, runId } : null,
};

function escapeReviewText(value: string) {
  return value.replace(/\s+/g, ' ').replace(/[\\`*_{}\[\]()<>#+!|]/g, '\\$&');
}

function reviewMarkdown(workflow: PreparedWorkflow): string {
  const target = escapeReviewText(workflow.objective ?? '');
  const name = workflow.definition.id;
  const title = `审阅工作流 · ${name}`;
  const guidance = '角色、模型或执行顺序需要调整吗？核对下方分配后，可以要求修改或确认启动。';
  const lines = [`# ${title}`, '', target ? `${guidance} 目标为 ${target}` : guidance];
  for (const state of Object.values(workflow.definition.states)) {
    lines.push('', `## ${state.id}`);
    if (state.approval) lines.push('', escapeReviewText(state.approval));
    if (state.final) lines.push('', state.final === 'success' ? '成功终态' : '失败终态');
    for (const step of state.steps) {
      const role = workflow.roleBindings[step.agent];
      const route = step.route!;
      const assignment = escapeReviewText(`${role.name} · ${route.provider} / ${route.model} · ${route.reasoningEffort ?? '模型默认推理强度'}`);
      lines.push('', `### Wave ${step.wave} · ${step.id}`, '', `**${assignment}**`, '',
        escapeReviewText(step.task));
    }
    lines.push(...Object.entries(state.on).map(([event, target]) => `- ${event} → ${target}`));
  }
  return lines.join('\n');
}

export function apply(ctx: HostContext) {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh');
  const management = createManagement(home, {
    llm: ctx.llm,
    getSkillCatalog: () => ctx.get('sessionSkillCatalog'),
  });
  const auth = createProviderAuth({ credentials: () => ctx.get('credentials'), settings: () => ctx.get('settings') });
  ctx.on('llm/stream', ({ provider, signal }, next) => auth.stream(provider, signal, next));
  ctx.on('tools/pre-execute', async ({ name, signal }, next) => {
    const signIn = await authToolIssue(name, signal);
    return signIn ? { kind: 'deny', reason: signIn } : next();
  });
  const onboarding = createOnboarding({ manager: () => ctx.get('pluginManager'), llm: ctx.llm, providerIssue: auth.issue });
  async function validateRoute(route: Parameters<typeof management.validateWorkflowModel>[0]) {
    await auth.check(route.provider);
    await management.validateWorkflowModel(route);
  }
  ctx.inject(['agentPresets'], (scope) => {
    scope.effect(async function* () { yield await registerWorkflowPreset(scope.agentPresets); });
    scope.effect(async function* () { yield await registerWorkflowPreset(scope.agentPresets, true); });
  });
  const isCoordinator = registerWorkflowCoordinator(ctx, ctx);
  registerWorkflowTurnReminder(ctx, isCoordinator);
  const isOpc = (agent?: Parameters<typeof isCoordinator>[0]) => coordinatorPreset(ctx.get('agentPresets'), agent) === opcPresetId;
  registerNativeRolePrompt(ctx, management.getSelectedRole, (agent) => isCoordinator(agent) || isOpc(agent));
  const activity = createAgentActivity(ctx);
  const nativeExecutor = createNativeExecutor(ctx, (agent) => ctx.get('agentPresets')?.composedPreset(agent.ctx), activity.track);
  const assertMainSession = (id: string) => {
    const agent = ctx.agents.get(id) as { session?: { header: { id: string; origin?: string } } } | undefined;
    const header = agent?.session?.header;
    if (!header || header.id !== id || header.origin === 'subagent') {
      throw new Error('请从打开的 DSH 主会话访问工作流');
    }
  };
  async function resolveWorkflowRoles(definition: WorkflowDefinition) {
    const nodes = Object.values(definition.states).flatMap((state) => state.steps.map((step) => ({ state, step })));
    const references = [...new Set(nodes.map(({ step }) => step.agent))].filter((agent) => agent !== 'dsh');
    const resolved = await management.resolveWorkflowRoles(references);
    return nodes.map(({ state, step }) => {
      const result = resolved.get(step.agent);
      const label = `${state.id} / ${step.id}`;
      if (!result) throw new Error(`${label}：请选择已保存的角色`);
      if ('error' in result) throw new Error(`${label}：${result.error}`);
      return { label, step, role: result.role };
    });
  }
  async function catalog() {
    const providers = await Promise.all(management.listWorkflowProviders().map(async provider => ({
      ...provider, loginRequired: await auth.issue(provider.id),
    })));
    return { roles: await management.listWorkflowRoles(), providers };
  }
  const reporter = createWorkflowReporter(ctx.agents);
  const engine = createWorkflowEngine({
    reportProgress: reporter.record,
    directory: join(home, 'aceflow', 'runs'),
    async prepare({ definition, sessionId }) {
      const nodes = await resolveWorkflowRoles(definition);
      const missing = nodes.find(({ step }) => !step.route);
      const inherited = missing && await resolveInheritedWorkflowModel(ctx, sessionId).catch((error: unknown) => {
        throw new Error(`${missing.label}：${error instanceof Error ? error.message : String(error)}`);
      });
      const validations = new Map<string, Promise<void>>();
      return Object.fromEntries(await Promise.all(nodes.map(async ({ label, step, role }) => {
        const route = step.route ?? inherited!;
        const key = JSON.stringify(route);
        let validation = validations.get(key);
        if (!validation) {
          validation = validateRoute(route);
          validations.set(key, validation);
        }
        try { await validation; }
        catch (error) { throw new Error(`${label}：${error instanceof Error ? error.message : String(error)}`); }
        step.agent = role.id;
        step.route = { ...route };
        return [role.id, role];
      })));
    },
    executeStep: nativeExecutor,
  });
  const workflows = createWorkflowHost(engine, (id, signal) => resolveNativeWorkspace(ctx, id, signal), assertMainSession,
    (id, signal) => disableNativeTeamForWorkflow(ctx, id, signal), catalog, management.listWorkflowModels);
  const workflowLibrary = createWorkflowLibrary(engine, assertMainSession, join(home, 'aceflow'));
  const opc = createOpcService(ctx, join(home, 'aceflow', 'opc'), {
    getRole: management.getRole, validateRoute,
  });
  ctx.effect(() => () => {
    workflows.dispose();
    activity.dispose();
    reporter.dispose();
    return Promise.all([engine.dispose(), opc.dispose()]).then(() => {});
  });
  ctx.inject(['webServer', 'connection'], (webCtx) => {
    registerLocalPage(webCtx, '/aceflow/management', management.dispatch);
    registerLocalPage(webCtx, '/aceflow/onboarding', onboarding.dispatch);
    registerLocalPage(webCtx, '/aceflow/workflows', workflows.dispatch);
    registerWorkflowEventStream(webCtx, '/aceflow/workflows/events', engine, opc, activity);
    registerLocalPage(webCtx, '/aceflow/library', workflowLibrary.dispatch);
    registerLocalPage(webCtx, '/aceflow/opc', opc.dispatch);
  });
  ctx.tools.register(createOpcTool(opc, isOpc), { when: ({ agent }) => isOpc(agent) });
  ctx.tools.register({
    name: workflowTools.choices,
    description: 'List AceFlow v1 templates, saved roles, and available DSH providers. Pass a provider ID to refresh its models and reasoning efforts. Pass the savedRunId attached from the workflow library to read its YAML before adapting any unavailable assignments. Choose a saved role and an available model route for each task node. Create a role first if no saved role fits.',
    parameters: { type: 'object', additionalProperties: false, properties: { provider: { type: 'string' }, savedRunId: { type: 'string' } } },
    output,
    async execute({ provider, savedRunId }, { agent, signal }) {
      const sessionId = agent?.session.header.id ?? '';
      assertMainSession(sessionId);
      if (provider) return JSON.stringify({ provider, models: await management.listWorkflowModels(provider) });
      if (savedRunId) {
        const { id, source } = await workflowLibrary.getStaged(sessionId, savedRunId);
        return JSON.stringify({ id, source });
      }
      const [templates, available, currentModel] = await Promise.all([
        workflows.dispatch('templates', undefined, signal),
        catalog(),
        resolveInheritedWorkflowModel(ctx, sessionId).catch(() => undefined),
      ]);
      return JSON.stringify({ templates, ...available, currentModel });
    },
  });
  ctx.tools.register({
    name: workflowTools.role,
    description: 'Create and save an AceFlow role when no existing role suits a task. Pick an avatar from the shared gallery (sprite:group1:0 through sprite:group1:99). Use the returned role ID for task assignments.',
    parameters: {
      type: 'object', required: ['config'], additionalProperties: false,
      properties: { config: {
        type: 'object', additionalProperties: false, required: ['name', 'avatar'],
        properties: {
          name: { type: 'string' }, description: { type: 'string' }, category: { type: 'string' }, systemPrompt: { type: 'string' },
          avatar: { type: 'string', pattern: '^sprite:group1:(?:0|[1-9][0-9]?)$', description: 'Choose a distinct gallery avatar suited to the role. Examples: sprite:group1:50 (developer), 51 (product manager), 52 (designer), 53 (tester), 55 (analyst), 66 (researcher), 73 (project manager), 75 (editor).' },
          skills: { type: 'array', items: { type: 'string' } },
        },
      } },
    },
    output,
    async execute({ config }, { agent, signal }) {
      assertMainSession(agent?.session.header.id ?? '');
      signal.throwIfAborted();
      if (!config) throw new Error('请提供角色配置');
      const { id, name, avatar } = await management.createWorkflowRole(config);
      return JSON.stringify({ id, name, avatar });
    },
  });
  ctx.tools.register({
    name: workflowTools.draft,
    description: 'Submit an executable AceFlow state machine. Present a validated workflow for preview and editable task assignments. Execution starts after the user confirms. The review already asks the user whether they want changes. Pass exactly one of source (YAML) or savedRunId (a workflow previously attached by the user). Use aceflow_workflow_choices to check roles, providers, models and efforts. DSL: version: 1, lowercase kebab-case id, initial state, limits: {maxTransitions: 8}, states. Each step has id, agent (saved role ID), route: {provider, model, reasoningEffort?}, task and dependsOn. The final step has output: verdict. Route pass, conditional_pass and fail via on. Approval states have approval and on: {approved, rejected}. Terminal states have final: success or failure.',
    parameters: {
      type: 'object', properties: { source: { type: 'string' }, savedRunId: { type: 'string' }, task: { type: 'string' } },
      additionalProperties: false,
    },
    output: draftOutput,
    async execute({ source, savedRunId, task }, { agent, signal, callId }) {
      const sessionId = agent?.session.header.id;
      if (!sessionId) throw new Error('请从 DSH 会话创建工作流草稿');
      if (Boolean(source) === Boolean(savedRunId)) throw new Error('请提供一份 DSL 或选择一个已保存的工作流');
      if ((source?.length ?? 0) > 150_000 || (task?.length ?? 0) > 4_000) throw new Error('工作流草稿或任务目标过长');
      const yaml = source || (await workflowLibrary.getStaged(sessionId, savedRunId!)).source;
      const run = await workflows.reviewAndStart({ sessionId, callId, source: yaml, objective: task, signal,
        requireExplicitRoutes: isCoordinator(agent),
        async ask(id, workflow, approvalSignal) {
          const approve = '启动工作流';
          const reject = '继续讨论';
          try {
            const result = await ctx.userQuestions.ask({ agent, signal: approvalSignal, questions: [{
              id, question: `审阅 ${workflow.definition.id}：角色、模型或执行顺序需要调整吗？`,
              detail: reviewMarkdown(workflow),
              options: [{ label: approve, description: '确认当前分配，并按依赖启动子 Agent' }, { label: reject }],
              intent: { kind: 'plan-review', approve },
            }] });
            const [answer] = result.answers;
            if (result.answers.length !== 1 || answer?.id !== id || answer.selected.length !== 1 || answer.selected[0] !== approve) return null;
            const revision = /^revision:(0|[1-9]\d*)$/u.exec(answer.custom ?? '');
            return revision && Number.isSafeInteger(Number(revision[1])) ? Number(revision[1]) : null;
          } catch (error) {
            if ((error as { code?: string } | undefined)?.code === 'ASK_CANCELLED') return null;
            throw error;
          }
        },
      });
      return run ? { text: `工作流 ${run.definition.id} 已启动。运行 ID：${run.id}`, runId: run.id }
        : { text: '用户选择继续调整工作流。等待用户说明要调整的内容，在收到反馈前不要重新提交或启动。' };
    },
  });
  ctx.tools.register({
    name: workflowTools.status,
    description: 'Read AceFlow workflow progress in the current DSH conversation and summarize it for the user.',
    parameters: { type: 'object', additionalProperties: false, properties: { runId: { type: 'string' } } },
    output,
    async execute({ runId }, { agent }) {
      if (!agent?.session.header.id) throw new Error('请从 DSH 会话查看进度');
      const sessionId = agent.session.header.id;
      const runs = runId ? [await engine.get(runId, sessionId)] : await workflows.list(sessionId);
      return JSON.stringify(runs.slice(0, 5).map(({ id, definition, status, currentState, visits, approval, error }) => ({
        id, workflow: definition.id, status, currentState, approval, error,
        steps: visits.flatMap(({ stateId, attempts }) => attempts.map(({ stepId, wave, status, sessionId, output, error, verdict }) => ({
          stateId, stepId, wave, status, sessionId, output: output?.slice(0, 2000), error, verdict,
        }))).slice(-20),
      })));
    },
  });
}
