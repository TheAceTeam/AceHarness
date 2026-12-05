import type { WorkflowStepContext, WorkflowStepResult } from './workflow-engine.js';

export interface NativeRole {
  name: string;
  skills?: readonly string[];
  systemPrompt?: string;
  preset?: string;
}

export interface NativeModel {
  id: string;
  name: string;
  efforts?: { id: string; name: string }[];
  defaultEffort?: string;
}

export interface NativeSkill {
  name: string;
  description: string;
  modelInvocable: boolean;
}

interface NativeSelection {
  provider: string;
  model: string;
  reasoningEffort?: string;
}

export interface NativeAgent {
  readonly id: string;
  readonly model?: {
    current(): NativeSelection | undefined;
    select(selection: NativeSelection): void;
  };
}

interface NativeContent {
  type: string;
  text?: string;
}

interface NativeActivation {
  readonly childId: string;
  readonly result: Promise<{
    stopReason: string;
    output: readonly NativeContent[];
    structured?: unknown;
    diagnostic?: string;
  }>;
  dispose(): Promise<void>;
}

export interface NativeExecutionContext {
  agents: { get(id: string): NativeAgent | undefined };
  subagents: {
    startActivation(spec: {
      provider: string;
      parent: NativeAgent;
      cwd: string;
      label: string;
      prompt: { type: 'text'; text: string }[];
      signal: AbortSignal;
      delivery: 'caller';
      agentOptions?: Partial<NativeSelection>;
      agentPreset?: string;
      outputSchema?: typeof verdictSchema;
    }): Promise<NativeActivation>;
  };
  typert: { lookups: { get(key: 'agent'): { resolve(id: string): unknown } | undefined } };
  workingDirectory: { ensure(agent: NativeAgent, signal?: AbortSignal): Promise<string> };
}

export interface NativeCatalogContext {
  llm?: {
    listProviders(): { id: string; name: string }[];
    listModels(provider: string): Promise<{ id: string; name: string }[]>;
    resolveModelInfo(provider: string, model: string): Promise<{
      reasoning?: { efforts: readonly { id: string; name: string }[]; defaultEffort?: string };
    }>;
  };
  getSkillCatalog?(): NativeSkillCatalog | undefined;
}

export interface NativeSkillCatalog {
  list(request: { sessionId: string }, signal: AbortSignal): Promise<{ skills: readonly NativeSkill[] }>;
}

export interface NativeTeamContext {
  get?(key: 'agentTeams'): {
    isEnabled(agent: NativeAgent): boolean;
    setEnabled(agent: NativeAgent, enabled: boolean, signal?: AbortSignal): Promise<void>;
  } | undefined;
}

interface PromptSection {
  name: string;
  text: string;
  interpolate?: boolean;
}

interface PromptPresentation {
  sections: PromptSection[];
}

export interface NativeRolePromptContext {
  on(
    event: 'system-prompt/assemble',
    listener: (
      presentation: PromptPresentation,
      context: { agent?: NativeAgent; signal?: AbortSignal },
      next: () => Promise<PromptPresentation>,
    ) => Promise<PromptPresentation>,
  ): unknown;
}

const nativeEnginePrefix = 'dsh:';
const verdictSchema = {
  type: 'object',
  properties: { verdict: { type: 'string', enum: ['pass', 'conditional_pass', 'fail'] } },
  required: ['verdict'],
  additionalProperties: false,
} as const;

export function isNativeEngine(engine: string): boolean {
  return engine === 'dsh' || (engine.startsWith(nativeEnginePrefix) && engine.length > nativeEnginePrefix.length);
}

export function listNativeProviders(ctx: NativeCatalogContext): { id: string; name: string }[] {
  return (ctx.llm?.listProviders() ?? []).map(({ id, name }) => ({ id: `${nativeEnginePrefix}${id}`, name }));
}

export async function listNativeModels(ctx: NativeCatalogContext, engine: string): Promise<NativeModel[]> {
  if (engine === 'dsh') return [];
  if (!isNativeEngine(engine) || !ctx.llm) throw new Error('DSH 模型目录不可用');
  const llm = ctx.llm;
  const provider = engine.slice(nativeEnginePrefix.length);
  if (!llm.listProviders().some(({ id }) => id === provider)) throw new Error(`找不到 DSH 引擎 ${provider}`);
  const models = await llm.listModels(provider);
  return Promise.all(models.map(async ({ id, name }) => {
    const { reasoning } = await llm.resolveModelInfo(provider, id);
    return reasoning ? { id, name, efforts: [...reasoning.efforts], defaultEffort: reasoning.defaultEffort } : { id, name };
  }));
}

export async function listNativeSkills(
  ctx: NativeCatalogContext,
  sessionId: string,
  signal: AbortSignal = new AbortController().signal,
): Promise<NativeSkill[]> {
  if (!sessionId) return [];
  const catalog = ctx.getSkillCatalog?.();
  if (!catalog) return [];
  const { skills } = await catalog.list({ sessionId }, signal);
  return skills.map(({ name, description, modelInvocable }) => ({ name, description, modelInvocable }));
}

async function resolveNativeAgent(ctx: NativeExecutionContext, parentSessionId: string): Promise<NativeAgent> {
  const live = ctx.agents.get(parentSessionId);
  if (live) return live;
  const lookup = ctx.typert.lookups.get('agent');
  const agent = await lookup?.resolve(parentSessionId);
  if (typeof agent !== 'object' || agent === null || !('id' in agent) || agent.id !== parentSessionId) {
    throw new Error('打开一个有工作区的 DSH 主会话后再运行工作流');
  }
  return agent as NativeAgent;
}

export async function resolveNativeWorkspace(
  ctx: NativeExecutionContext,
  parentSessionId: string,
  signal?: AbortSignal,
): Promise<string> {
  const parent = await resolveNativeAgent(ctx, parentSessionId);
  return ctx.workingDirectory.ensure(parent, signal);
}

export async function disableNativeTeamForWorkflow(
  ctx: NativeExecutionContext & NativeTeamContext,
  sessionId: string,
  signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  const team = ctx.get?.('agentTeams');
  if (!team) return;
  const agent = ctx.agents.get(sessionId);
  if (!agent || agent.id !== sessionId) throw new Error('请从打开的 DSH 主会话启动工作流');
  if (team.isEnabled(agent)) await team.setEnabled(agent, false, signal);
}

function skillInstructions(skills: readonly string[] | undefined): string | undefined {
  if (!skills?.length) return;
  return `开始任务前，用 DSH 的 skill 工具按名称加载这些技能：${skills.map((name) => JSON.stringify(name)).join('、')}。`;
}

export function registerNativeRolePrompt(
  ctx: NativeRolePromptContext,
  resolveSelectedRole: (sessionId: string) => Promise<NativeRole | undefined>,
): unknown {
  return ctx.on('system-prompt/assemble', async (_presentation, { agent, signal }, next) => {
    const presentation = await next();
    if (!agent) return presentation;
    const role = await resolveSelectedRole(agent.id);
    signal?.throwIfAborted();
    if (!role) return presentation;
    const instructions = [
      `当前会话的 AceFlow 主角色：${role.name}。`,
      role.systemPrompt,
      skillInstructions(role.skills),
      '遇到新的开发任务时，先让用户选择使用现有模板或按需求草拟工作流。用 aceflow_workflow_choices 查看可用模板和角色。选定流程及各节点角色后，用 aceflow_workflow_draft 在当前对话提交原生审阅卡。',
      '每个子 Agent 必须使用已保存的角色。先查角色列表，使用角色 ID 填写节点的 agent。没有合适角色时先用 aceflow_create_role 保存角色，使用其返回的 ID 分配节点，再提交草稿。',
      '用户在原生审阅卡确认后，Host 直接按 Wave 调度子 Agent，右侧工作流看板会随运行打开。主角色用 aceflow_workflow_status 跟踪进度、汇报结果和提示人工审批。',
    ]
      .filter(Boolean).join('\n\n');
    return {
      ...presentation,
      sections: [...presentation.sections, { name: 'aceflow:role', text: instructions, interpolate: false }],
    };
  });
}

export async function resolveInheritedWorkflowModel(ctx: NativeExecutionContext, sessionId: string): Promise<NativeSelection> {
  const selection = (await resolveNativeAgent(ctx, sessionId)).model?.current();
  if (!selection?.provider || !selection.model) throw new Error('请先为当前 DSH 主会话选择模型');
  return selection;
}

function buildPrompt(input: WorkflowStepContext, role: NativeRole): string {
  const instructions = [
    '执行工作流当前节点，并在完成后汇报结果及后续节点所需信息。',
    `角色：${role.name}`,
    role.systemPrompt,
    skillInstructions(role.skills),
    input.step.output === 'verdict' && '检查工作结果后调用 structured_output，返回 verdict。取值 pass、conditional_pass 或 fail。',
  ].filter(Boolean).join('\n\n');
  const work = {
    objective: input.objective,
    state: input.stateId,
    step: input.step.id,
    task: input.step.task,
    previousDecision: input.decision,
    previousResults: input.previous.map(({ stateId, stepId, output }) => ({ stateId, stepId, output })),
  };
  return `${instructions}\n\n工作流上下文和前序结果按 JSON 提供：\n${JSON.stringify(work, null, 2)}`;
}

export function createNativeExecutor(
  ctx: NativeExecutionContext,
): (input: WorkflowStepContext) => Promise<WorkflowStepResult> {
  return async (input) => {
    const { signal, role } = input;
    signal.throwIfAborted();
    const parent = await resolveNativeAgent(ctx, input.sessionId);
    signal.throwIfAborted();
    const activation = await ctx.subagents.startActivation({
      provider: 'spawn',
      parent,
      cwd: input.cwd,
      label: `${input.step.id} · ${role.name}`,
      prompt: [{ type: 'text', text: buildPrompt(input, role) }],
      signal,
      delivery: 'caller',
      agentOptions: { ...input.step.route, reasoningEffort: input.step.route.reasoningEffort },
      outputSchema: input.step.output === 'verdict' ? verdictSchema : undefined,
    });

    let disposal: Promise<void> | undefined;
    const dispose = () => {
      disposal ??= activation.dispose();
      return disposal;
    };
    // Observe rejection even when persisting the child ID fails before result is awaited.
    void activation.result.catch(() => {});
    const onAbort = () => { void dispose().catch(() => {}); };
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      if (signal.aborted) onAbort();
      await input.bindSession(activation.childId);
      const result = await activation.result;
      signal.throwIfAborted();
      if (result.stopReason !== 'completed') {
        throw new Error(result.diagnostic ?? `DSH 子会话结束：${result.stopReason}`);
      }
      if (input.step.output === 'verdict') {
        if (result.structured === undefined) throw new Error('DSH 子会话未提交结构化裁决');
        return { output: JSON.stringify(result.structured), sessionId: activation.childId };
      }
      const output = result.output.map((item) => item.type === 'text' ? item.text ?? '' : '').filter(Boolean).join('\n');
      return { output, sessionId: activation.childId };
    } finally {
      signal.removeEventListener('abort', onAbort);
      await dispose();
    }
  };
}
