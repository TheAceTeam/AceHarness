import type { WorkflowProgressNotice } from './workflow/workflow-reporting.js';
import { randomUUID } from 'node:crypto';
import type { WorkflowStepContext, WorkflowStepResult } from './workflow/workflow-engine.js';
import type { Model } from '../shared/types.js';
import { opcPresetId, workflowPresetId } from '../shared/workflow-mode.js';

export interface NativeRole {
  name: string;
  skills?: readonly string[];
  systemPrompt?: string;
  preset?: string;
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
  followup?(message: WorkflowProgressNotice): void;
  readonly ctx?: unknown;
  readonly session?: { header: { origin?: string } };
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
      childId?: string;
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
    listModels(provider: string): Promise<readonly { id: string; name: string }[]>;
    resolveModelInfo(provider: string, model: string, signal?: AbortSignal): Promise<{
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

const verdictSchema = {
  type: 'object',
  properties: { verdict: { type: 'string', enum: ['pass', 'conditional_pass', 'fail'] } },
  required: ['verdict'],
  additionalProperties: false,
} as const;

export async function listNativeModels(
  llm: NonNullable<NativeCatalogContext['llm']>, provider: string, signal?: AbortSignal,
): Promise<Model[]> {
  if (!llm.listProviders().some(({ id }) => id === provider)) throw new Error(`找不到 DSH 提供商 ${provider}`);
  const models = await llm.listModels(provider);
  return Promise.all(models.map(async ({ id, name }) => {
    signal?.throwIfAborted();
    const { reasoning } = await llm.resolveModelInfo(provider, id, signal);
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

export function skillInstructions(skills: readonly string[] | undefined): string | undefined {
  if (!skills?.length) return;
  return `开始任务前，用 DSH 的 skill 工具按名称加载这些技能：${skills.map((name) => JSON.stringify(name)).join('、')}。`;
}

export function registerNativeRolePrompt(
  ctx: NativeRolePromptContext,
  resolveSelectedRole: (sessionId: string) => Promise<NativeRole | undefined>,
  isCoordinator: (agent: NativeAgent) => boolean = () => false,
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
      isCoordinator(agent) ? undefined : skillInstructions(role.skills),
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
  presetOf: (agent: NativeAgent) => string | undefined = () => undefined,
  trackActivity?: (id: string) => () => void,
): (input: WorkflowStepContext) => Promise<WorkflowStepResult> {
  return async (input) => {
    const { signal, role } = input;
    signal.throwIfAborted();
    const parent = await resolveNativeAgent(ctx, input.sessionId);
    signal.throwIfAborted();
    const preset = presetOf(parent);
    const childId = randomUUID();
    const untrack = trackActivity?.(childId);
    return runNativeChild(ctx, {
      provider: 'spawn', childId,
      parent,
      cwd: input.cwd,
      label: `${input.step.id} · ${role.name}`,
      prompt: [{ type: 'text', text: buildPrompt(input, role) }],
      signal,
      delivery: 'caller',
      agentPreset: preset === workflowPresetId || preset === opcPresetId ? 'standard' : undefined,
      agentOptions: { ...input.step.route, reasoningEffort: input.step.route.reasoningEffort },
      outputSchema: input.step.output === 'verdict' ? verdictSchema : undefined,
    }, input.bindSession).finally(untrack);
  };
}

export async function runNativeChild(
  ctx: NativeExecutionContext,
  spec: Parameters<NativeExecutionContext['subagents']['startActivation']>[0],
  bindSession: (id: string) => Promise<void>,
): Promise<WorkflowStepResult> {
    const { signal } = spec;
    signal.throwIfAborted();
    const activation = await ctx.subagents.startActivation(spec);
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
      await bindSession(activation.childId);
      const result = await activation.result;
      signal.throwIfAborted();
      if (result.stopReason !== 'completed') {
        throw new Error(result.diagnostic ?? `DSH 子会话结束：${result.stopReason}`);
      }
      if (spec.outputSchema) {
        if (result.structured === undefined) throw new Error('DSH 子会话未提交结构化裁决');
        return { output: JSON.stringify(result.structured), sessionId: activation.childId };
      }
      const output = result.output.map((item) => item.type === 'text' ? item.text ?? '' : '').filter(Boolean).join('\n');
      return { output, sessionId: activation.childId };
    } finally {
      signal.removeEventListener('abort', onAbort);
      await dispose();
    }
}
