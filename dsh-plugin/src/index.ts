import { createCodexLogin, type Authorization } from './host/codex-login.js';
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
import { compileLangxWorkflow } from './host/workflow/langx-workflow.js';
import { workflowRolePlaceholder } from './host/workflow/langx-workflow-guide.js';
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

type ToolArgs = Record<string, unknown> & { source?: string; langx?: string; task?: string; config?: RoleDraft; provider?: string; savedRunId?: string; runId?: string };
function toolText(value: unknown, label: string) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`请提供${label}`);
  return value.trim();
}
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
  inject(services: ['authorization', 'credentials'], register: (ctx: {
    authorization: Authorization;
    effect(setup: () => () => void): unknown;
  }) => void): unknown;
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

type DraftResult = { text: string; runId?: string; feedback?: string };
const draftOutput = {
  schema: {
    type: 'object', properties: { text: { type: 'string' }, runId: { type: 'string' }, feedback: { type: 'string' } },
    required: ['text'], additionalProperties: false,
  },
  render: (_args: unknown, { text, feedback }: DraftResult) => [
    { type: 'text' as const, text },
    ...(feedback === undefined ? [] : [{ type: 'text' as const, text: feedback }]),
  ],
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
  if (workflow.definition.designLocks?.length) {
    lines.push('', '## 设计锁', '', ...workflow.definition.designLocks.map(lock => `- ${escapeReviewText(lock)}`));
  }
  if (workflow.definition.deliverables?.length) {
    lines.push('', '## 交付目标', '', ...workflow.definition.deliverables.map(({ outcome, producer }) =>
      `- ${escapeReviewText(outcome)} · ${escapeReviewText(producer)}`));
  }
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
      if (step.scope) lines.push(`- 任务范围 ${escapeReviewText(step.scope)}`);
      if (step.deliverable) lines.push(`- 交付物 ${escapeReviewText(step.deliverable)}`);
      if (step.acceptance) lines.push(`- 验收条件 ${escapeReviewText(step.acceptance)}`);
      if (step.dependsOn.length) lines.push(`- 依赖 ${step.dependsOn.join('、')}`);
    }
    lines.push(...Object.entries(state.on).map(([event, target]) => `- ${event} → ${target}`));
  }
  return lines.join('\n');
}

export function apply(ctx: HostContext) {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh');
  const nativeCatalog = {
    llm: ctx.llm,
    getSkillCatalog: () => ctx.get('sessionSkillCatalog'),
  };
  const management = createManagement(home, nativeCatalog);
  const auth = createProviderAuth({ credentials: () => ctx.get('credentials'), settings: () => ctx.get('settings') });
  const login = createCodexLogin(auth.issue);
  ctx.inject(['authorization', 'credentials'], scope => {
    scope.effect(() => login.bind(scope.authorization));
  });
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
  const runChild = registerNativeRolePrompt(ctx, nativeCatalog, management.getSelectedRole, (agent) => isCoordinator(agent) || isOpc(agent));
  const activity = createAgentActivity(ctx);
  const nativeExecutor = createNativeExecutor(ctx, runChild, (agent) => ctx.get('agentPresets')?.composedPreset(agent.ctx), activity.track);
  const assertMainSession = (id: string) => {
    const agent = ctx.agents.get(id) as { session?: { header: { id: string; origin?: string } } } | undefined;
    const header = agent?.session?.header;
    if (!header || header.id !== id || header.origin === 'subagent') {
      throw new Error('请从打开的 DSH 主会话访问工作流');
    }
  };
  async function resolveWorkflowRoles(definition: WorkflowDefinition) {
    const nodes = Object.values(definition.states).flatMap((state) => state.steps.map((step) => ({ state, step })));
    const references = [...new Set(nodes.map(({ step }) => step.agent))];
    const resolved = await management.resolveWorkflowRoles(references);
    return nodes.map(({ state, step }) => {
      const result = resolved.get(step.agent);
      const label = `${state.id} / ${step.id}`;
      if (result && 'role' in result) return { label, step, role: result.role };
      if (step.agent === workflowRolePlaceholder || step.agent === 'dsh') {
        throw new Error(`${label} 的角色 ${step.agent} 是示例占位符。调用 ${workflowTools.choices} 取得实际角色 ID，或调用 ${workflowTools.role} 创建合适的任务角色，再用返回的 ID 更新草稿。`);
      }
      throw new Error(`${label}：${result?.error ?? `找不到角色 ${step.agent}`}。请通过 ${workflowTools.choices} 核对角色 ID。`);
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
  const workflowLibrary = createWorkflowLibrary(engine, assertMainSession, join(home, 'aceflow'), {
    list: management.listWorkflowRoles,
    create: management.createWorkflowRole,
  });
  const opc = createOpcService(ctx, join(home, 'aceflow', 'opc'), {
    getRole: management.getRole, validateRoute, trackActivity: activity.track, runChild,
  });
  ctx.effect(() => () => {
    workflows.dispose();
    activity.dispose();
    reporter.dispose();
    return Promise.all([engine.dispose(), opc.dispose()]).then(() => {});
  });
  const registerRoutes = (webCtx: WebContext) => {
    registerLocalPage(webCtx, '/aceflow/management', management.dispatch);
    registerLocalPage(webCtx, '/aceflow/codex-login', login.dispatch);
    registerLocalPage(webCtx, '/aceflow/onboarding', onboarding.dispatch);
    registerLocalPage(webCtx, '/aceflow/workflows', workflows.dispatch);
    registerWorkflowEventStream(webCtx, '/aceflow/workflows/events', engine, opc, activity);
    registerLocalPage(webCtx, '/aceflow/library', workflowLibrary.dispatch);
    registerLocalPage(webCtx, '/aceflow/opc', opc.dispatch);
  };
  ctx.inject(['webServer', 'connection'], (scope) => {
    // admit() reads the authentication registry in the calling Cordis scope.
    // Legacy hosts do not provide that service.
    if (typeof scope.connection.requestRejection !== 'function' && typeof scope.connection.admit === 'function') {
      scope.inject(['webServer', 'connection', 'connection.authentication'], registerRoutes);
    } else {
      registerRoutes(scope);
    }
  });
  ctx.tools.register(createOpcTool(opc, isOpc), { when: ({ agent }) => isOpc(agent) });
  ctx.tools.register({
    name: workflowTools.choices,
    description: `List LangX and ACEHarness workflow examples, saved roles, available DSH providers, and existing model-invocable role skills. Use the returned skills' exact names when creating roles. Replace the example's ${workflowRolePlaceholder} with a saved role ID from roles. Call ${workflowTools.role} and use its returned ID when no saved role fits. Pass a provider ID to refresh its models and reasoning efforts. Pass the savedRunId attached from the workflow library to inspect its source and execution definition.`,
    parameters: { type: 'object', additionalProperties: false, properties: { provider: { type: 'string' }, savedRunId: { type: 'string' } } },
    output,
    async execute({ provider, savedRunId }, { agent, signal }) {
      const sessionId = agent?.session.header.id ?? '';
      assertMainSession(sessionId);
      if (provider) return JSON.stringify({ provider, models: await management.listWorkflowModels(provider) });
      if (savedRunId) {
        const { id, source, sourceLanguage, compiledSource } = await workflowLibrary.getStaged(sessionId, savedRunId);
        return JSON.stringify({ id, source, sourceLanguage, compiledSource });
      }
      const [templates, available, currentModel, skills] = await Promise.all([
        workflows.dispatch('templates', undefined, signal),
        catalog(),
        resolveInheritedWorkflowModel(ctx, sessionId).catch(() => undefined),
        management.listRoleSkills(sessionId, signal),
      ]);
      return JSON.stringify({ templates, ...available, currentModel, skills });
    },
  });
  ctx.tools.register({
    name: workflowTools.role,
    description: `Create and save an ACEHarness role from this conversation. Pick an avatar from the shared gallery (sprite:group1:0 through sprite:group1:99). For optional skills, first call ${workflowTools.choices} and use only existing names from its skills catalog. Describe role expertise in the role description or prompt. Use the returned role ID for task assignments.`,
    parameters: {
      type: 'object', required: ['config'], additionalProperties: false,
      properties: { config: {
        type: 'object', additionalProperties: false, required: ['name', 'avatar'],
        properties: {
          name: { type: 'string' }, description: { type: 'string' }, category: { type: 'string' }, systemPrompt: { type: 'string' },
          avatar: { type: 'string', pattern: '^sprite:group1:(?:0|[1-9][0-9]?)$', description: 'Choose a distinct gallery avatar suited to the role. Examples: sprite:group1:50 (developer), 51 (product manager), 52 (designer), 53 (tester), 55 (analyst), 66 (researcher), 73 (project manager), 75 (editor).' },
          skills: { type: 'array', items: { type: 'string' }, description: 'Optional exact names from the DSH skills catalog. Omit this field when no existing skill applies.' },
        },
      } },
    },
    output,
    async execute({ config }, { agent, signal }) {
      const sessionId = agent?.session.header.id ?? '';
      assertMainSession(sessionId);
      signal.throwIfAborted();
      if (!config) throw new Error('请提供角色配置');
      const { id, name, avatar, skills } = await management.createWorkflowRole(config, sessionId, signal);
      return JSON.stringify({ id, name, avatar, skills: skills ?? [] });
    },
  });
  ctx.tools.register({
    name: workflowTools.draft,
    description: [
      'Submit a workflow for preview and launch confirmation. Author a new workflow in the langx field using the LangX workflow profile. Pass exactly one of langx, source (an existing ACEHarness YAML definition), or savedRunId (a workflow attached by the user).',
      'The host compiles LangX to an executable ACEHarness state machine. The LangX source describes independently reviewable tasks, artifacts, handoffs, evidence, and transitions. Give each task a saved role, scope, deliverable, and observable acceptance criteria.',
      'For LangX use routes to override the execution model of individual tasks by stateId and stepId. Tasks without an override inherit the current session model. Model configuration stays outside the authored source.',
      `Call ${workflowTools.choices} to check roles, providers, models and efforts. Use the actual role IDs from the catalog or ${workflowTools.role}. Replace example role placeholders before submitting. If review returns written feedback, apply it to the next draft and ask for fresh confirmation through this tool.`,
    ].join(' '),
    parameters: {
      type: 'object', properties: {
        langx: { type: 'string', description: 'Original LangX Markdown document for a new workflow.' },
        source: { type: 'string', description: 'An existing ACEHarness YAML definition.' },
        savedRunId: { type: 'string' }, task: { type: 'string' },
        routes: { type: 'array', description: 'Optional model overrides for LangX tasks.', items: {
          type: 'object', required: ['stateId', 'stepId', 'provider', 'model'], additionalProperties: false, properties: {
            stateId: { type: 'string' }, stepId: { type: 'string' }, provider: { type: 'string' }, model: { type: 'string' },
            reasoningEffort: { type: 'string' },
          },
        } },
      },
      additionalProperties: false,
    },
    output: draftOutput,
    async execute({ source, langx, savedRunId, task, routes }, { agent, signal, callId }) {
      const sessionId = agent?.session.header.id;
      if (!sessionId) throw new Error('请从 DSH 会话创建工作流草稿');
      if ([langx, source, savedRunId].filter(Boolean).length !== 1) throw new Error('请选择一份 LangX、YAML 或已保存的工作流');
      if ((langx?.length ?? 0) > 150_000 || (source?.length ?? 0) > 150_000 || (task?.length ?? 0) > 4_000) {
        throw new Error('工作流草稿或任务目标过长');
      }
      if (routes !== undefined && !langx) throw new Error('请在提交 LangX 草稿时提供节点模型分配');
      const saved = savedRunId ? await workflowLibrary.getStaged(sessionId, savedRunId) : undefined;
      const langxSource = langx || (saved?.sourceLanguage === 'langx' ? saved.source : undefined);
      const yaml = langx ? compileLangxWorkflow(langx) : source || (saved?.compiledSource ?? saved?.source)!;
      const newCoordinatorDraft = isCoordinator(agent) && !savedRunId;
      let feedback: string | undefined;
      let requestedChanges = false;
      const run = await workflows.reviewAndStart({ sessionId, callId, source: yaml, langxSource, routes, objective: task, signal,
        requireExplicitRoutes: newCoordinatorDraft && !langx,
        requireTasklistPlan: Boolean(langx) || newCoordinatorDraft,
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
            if (result.answers.length !== 1 || answer?.id !== id || answer.selected.length !== 1) throw new Error('工作流确认信息不完整，未启动。请重新提交草稿审阅。');
            if (answer.selected[0] === reject) {
              requestedChanges = true;
              if (answer.custom?.trim()) feedback = answer.custom;
              return null;
            }
            if (answer.selected[0] !== approve) throw new Error('未识别工作流审批选项，未启动。请重新提交草稿审阅。');
            // The native Markdown card shows the original draft and sends only the option.
            // reviewAndStart rejects revision zero if any assignment has since changed.
            if (answer.custom === undefined || answer.custom === '') return 0;
            const revision = /^revision:(0|[1-9]\d*)$/u.exec(answer.custom);
            if (!revision || !Number.isSafeInteger(Number(revision[1]))) throw new Error('工作流确认版本无效，未启动。请重新提交草稿审阅。');
            return Number(revision[1]);
          } catch (error) {
            if ((error as { code?: string } | undefined)?.code === 'ASK_CANCELLED') return null;
            throw error;
          }
        },
      });
      if (run) return { text: `工作流 ${run.definition.id} 已启动。运行 ID：${run.id}`, runId: run.id };
      if (feedback !== undefined) return {
        text: `用户提交了修改意见，草稿尚未启动。下一块文本是意见原文。按意见修改刚才的草稿，在当前回合用 ${workflowTools.draft} 提交修订版并等待用户确认。`,
        feedback,
      };
      if (!requestedChanges) return { text: '工作流审阅已取消，未启动。请等待用户下一步指示。' };
      return { text: '用户选择继续调整工作流。收到具体的修改意见后重新提交草稿。' };
    },
  });
  ctx.tools.register({
    name: workflowTools.status,
    description: 'Read ACEHarness workflow progress in the current DSH conversation and summarize it for the user.',
    parameters: { type: 'object', additionalProperties: false, properties: { runId: { type: 'string' } } },
    output,
    async execute({ runId }, { agent }) {
      if (!agent?.session.header.id) throw new Error('请从 DSH 会话查看进度');
      const sessionId = agent.session.header.id;
      const runs = runId ? [await engine.get(runId, sessionId)] : await workflows.list(sessionId);
      return JSON.stringify(runs.slice(0, 5).map(({ id, definition, status, currentState, visits, approval, error, blockers }) => ({
        id, workflow: definition.id, status, currentState, approval, error, blockers,
        steps: visits.flatMap(({ stateId, attempts }) => attempts.map(({ stepId, wave, status, sessionId, output, error, verdict }) => ({
          stateId, stepId, wave, status, sessionId, output: output?.slice(0, 2000), error, verdict,
        }))).slice(-20),
      })));
    },
  });
  ctx.tools.register({
    name: workflowTools.blockers,
    description: 'Read, record or resolve actual blockers for an existing workflow run in this conversation. Include observed evidence and impact in summary, and stateId or stepId when known. Resolve by blockerId and preserve the reason and verification in resolution.',
    parameters: { type: 'object', required: ['runId', 'action'], additionalProperties: false, properties: {
      runId: { type: 'string' }, action: { type: 'string', enum: ['list', 'record', 'resolve'] },
      summary: { type: 'string' }, stateId: { type: 'string' }, stepId: { type: 'string' },
      blockerId: { type: 'string' }, resolution: { type: 'string' },
    } },
    output,
    async execute({ runId, action, summary, stateId, stepId, blockerId, resolution }, { agent, signal }) {
      const sessionId = agent?.session.header.id ?? '';
      assertMainSession(sessionId);
      const id = toolText(runId, '工作流运行 ID');
      if (action === 'list') return JSON.stringify((await engine.get(id, sessionId)).blockers ?? []);
      if (action === 'record') return JSON.stringify(await engine.updateBlockers(id, sessionId, {
        action, summary: toolText(summary, '阻塞及其影响'),
        stateId: stateId === undefined ? undefined : toolText(stateId, '状态 ID'),
        stepId: stepId === undefined ? undefined : toolText(stepId, '节点 ID'),
      }, signal));
      if (action === 'resolve') return JSON.stringify(await engine.updateBlockers(id, sessionId, {
        action, blockerId: toolText(blockerId, '阻塞 ID'), resolution: toolText(resolution, '解决说明'),
      }, signal));
      throw new Error('未知的阻塞操作');
    },
  }, { when: ({ agent }) => isCoordinator(agent) });
}
