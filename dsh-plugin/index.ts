import { createManagement, registerLocalPage, registerManagementPage, registerWorkflowEventStream } from './management.js';
import type { ManagementContext } from './management.js';
import { createNativeExecutor, disableNativeTeamForWorkflow, registerNativeRolePrompt, resolveInheritedWorkflowModel, resolveNativeWorkspace } from './native-agent.js';
import type { NativeCatalogContext, NativeExecutionContext, NativeRolePromptContext, NativeSkillCatalog, NativeTeamContext } from './native-agent.js';
import type { RoleDraft } from './types.js';
import type { WorkflowDefinition } from './workflow-dsl.js';
import { createWorkflowEngine } from './workflow-engine.js';
import type { PreparedWorkflow } from './workflow-engine.js';
import { createWorkflowHost } from './workflow-host.js';
import { createWorkflowLibrary } from './workflow-library.js';
import { createOnboarding } from './onboarding.js';
import type { OnboardingPluginManager } from './onboarding.js';
import { homedir } from 'node:os';
import { join } from 'node:path';

type ToolArgs = { source?: string; task?: string; config?: RoleDraft; provider?: string; savedRunId?: string };
type ToolAgent = { session: { header: { id: string; cwd?: string } } };
interface HostContext extends NativeExecutionContext, NativeRolePromptContext, NativeTeamContext {
  llm: NonNullable<NativeCatalogContext['llm']>;
  get(key: 'agentTeams'): ReturnType<NonNullable<NativeTeamContext['get']>>;
  get(key: 'sessionSkillCatalog'): NativeSkillCatalog | undefined;
  get(key: 'pluginManager'): OnboardingPluginManager | undefined;
  userQuestions: {
    ask(request: {
      agent: ToolAgent; signal: AbortSignal;
      questions: { id: string; question: string; detail: string; options: { label: string; description?: string }[];
        intent: { kind: 'plan-review'; approve: string } }[];
    }): Promise<{ answers: { id: string; selected: string[]; custom?: string }[] }>;
  };
  effect(register: () => () => Promise<void>): unknown;
  inject(services: string[], register: (ctx: ManagementContext) => void): unknown;
  tools: {
    register<Result>(tool: {
      name: string;
      description: string;
      parameters: Record<string, unknown>;
      output: {
        schema: Record<string, unknown>;
        render(args: unknown, result: Result): { type: 'text'; text: string }[];
        presentationMeta?(args: unknown, result: Result): { aceflow: 'workflow-run'; runId: string } | null;
      };
      execute(args: ToolArgs, context: {
        signal: AbortSignal;
        agent?: ToolAgent;
        callId?: string;
      }): Promise<Result>;
    }): unknown;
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

function reviewMarkdown(workflow: PreparedWorkflow, editable: boolean): string {
  const target = escapeReviewText(workflow.objective ?? '');
  const name = workflow.definition.id;
  const title = editable ? `审阅任务分配 · ${name}` : `确认启动 · ${name}`;
  const guidance = editable ? '查看节点分配。需要调整时，选择「编辑任务分配」。' : '确认后，子 Agent 将按任务依赖分批启动。';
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
  const onboarding = createOnboarding({ manager: () => ctx.get('pluginManager'), llm: ctx.llm });
  registerNativeRolePrompt(ctx, management.getSelectedRole);
  const nativeExecutor = createNativeExecutor(ctx);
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
    return { roles: await management.listWorkflowRoles(), providers: management.listWorkflowProviders() };
  }
  const engine = createWorkflowEngine({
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
          validation = management.validateWorkflowModel(route);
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
  ctx.effect(() => () => {
    workflows.dispose();
    return engine.dispose();
  });
  ctx.inject(['webServer', 'connection'], (webCtx) => {
    registerManagementPage(webCtx, management);
    registerLocalPage(webCtx, '/aceflow/onboarding', onboarding.dispatch);
    registerLocalPage(webCtx, '/aceflow/workflows', workflows.dispatch);
    registerWorkflowEventStream(webCtx, '/aceflow/workflows/events', engine);
    registerLocalPage(webCtx, '/aceflow/library', workflowLibrary.dispatch);
  });
  ctx.tools.register({
    name: 'aceflow_workflow_choices',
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
    name: 'aceflow_create_role',
    description: 'Create and save an AceFlow role when no existing role suits a task. Use the returned role ID in the workflow node. Select the provider, model and effort separately for each node.',
    parameters: {
      type: 'object', required: ['config'], additionalProperties: false,
      properties: { config: {
        type: 'object', additionalProperties: false, required: ['name'],
        properties: {
          name: { type: 'string' }, description: { type: 'string' }, category: { type: 'string' }, systemPrompt: { type: 'string' },
          skills: { type: 'array', items: { type: 'string' } },
        },
      } },
    },
    output,
    async execute({ config }, { agent, signal }) {
      assertMainSession(agent?.session.header.id ?? '');
      signal.throwIfAborted();
      if (!config) throw new Error('请提供角色配置');
      const { id, name } = await management.createWorkflowRole(config);
      return JSON.stringify({ id, name });
    },
  });
  ctx.tools.register({
    name: 'aceflow_workflow_draft',
    description: 'Submit a draft for editable review and final user confirmation in the current DSH conversation. Pass exactly one of source (YAML) or savedRunId (a workflow previously attached by the user). If a saved assignment is unavailable, read its YAML via aceflow_workflow_choices and submit an adjusted source. Use aceflow_workflow_choices to check roles, providers, models and efforts before assigning each node. DSL: version: 1, lowercase kebab-case id, initial state, limits: {maxTransitions: 8}, states. Each step has id, agent (saved role ID), route: {provider, model, reasoningEffort?}, task and dependsOn. The final step has output: verdict. Route pass, conditional_pass and fail via on. Approval states have approval and on: {approved, rejected}. Terminal states have final: success or failure.',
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
        async ask(id, workflow, approvalSignal, editable) {
          const approve = editable ? '继续确认' : '启动工作流';
          const reject = '继续讨论';
          try {
            const result = await ctx.userQuestions.ask({ agent, signal: approvalSignal, questions: [{
              id, question: editable ? `审阅 ${workflow.definition.id} 的节点分配` : `是否启动 ${workflow.definition.id}？`,
              detail: reviewMarkdown(workflow, editable),
              options: [{ label: approve, description: editable ? '保存编辑后，进入最终确认' : '确认并按 Wave 启动已绑定的子 Agent' }, { label: reject }],
              intent: { kind: 'plan-review', approve },
            }] });
            const [answer] = result.answers;
            return result.answers.length === 1 && answer?.id === id && !answer.custom?.trim()
              && answer.selected.length === 1 && answer.selected[0] === approve;
          } catch (error) {
            if ((error as { code?: string } | undefined)?.code === 'ASK_CANCELLED') return false;
            throw error;
          }
        },
      });
      return run ? { text: `工作流 ${run.definition.id} 已启动。运行 ID：${run.id}`, runId: run.id }
        : { text: '本次工作流没有获得启动确认。' };
    },
  });
  ctx.tools.register({
    name: 'aceflow_workflow_status',
    description: 'Read AceFlow workflow progress in the current DSH conversation and summarize it for the user.',
    parameters: { type: 'object', additionalProperties: false },
    output,
    async execute(_args, { agent }) {
      if (!agent?.session.header.id) throw new Error('请从 DSH 会话查看进度');
      const runs = await workflows.list(agent.session.header.id);
      return JSON.stringify(runs.slice(0, 5).map(({ id, definition, status, currentState, visits, approval, error }) => ({
        id, workflow: definition.id, status, currentState, approval, error,
        steps: visits.at(-1)?.attempts.map(({ stepId, wave, status }) => ({ stepId, wave, status })),
      })));
    },
  });
}
