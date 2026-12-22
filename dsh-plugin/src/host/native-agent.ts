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
  // DSH persists this field in system/message and rejects undefined values.
  order: number;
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
  properties: {
    verdict: { type: 'string', enum: ['pass', 'conditional_pass', 'fail'] },
    evidence: { type: 'string', description: 'Nonempty summary of observed checks, outcomes, and any remaining validation gaps.' },
  },
  required: ['verdict', 'evidence'],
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

export async function listInvocableNativeSkills(
  ctx: NativeCatalogContext,
  sessionId: string,
  signal?: AbortSignal,
): Promise<NativeSkill[]> {
  signal?.throwIfAborted();
  const skills = await listNativeSkills(ctx, sessionId, signal).catch(() => []);
  signal?.throwIfAborted();
  return skills.filter(({ modelInvocable }) => modelInvocable);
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

async function skillInstructions(
  catalog: NativeCatalogContext,
  sessionId: string,
  configured: readonly string[] | undefined,
  signal?: AbortSignal,
): Promise<string | undefined> {
  if (!configured?.length) return;
  const available = new Set((await listInvocableNativeSkills(catalog, sessionId, signal)).map(({ name }) => name));
  const skills = configured.filter((name) => available.has(name));
  if (!skills.length) return;
  return `开始任务前，用 DSH 的 skill 工具加载当前会话目录中列出的角色技能：${skills.map((name) => JSON.stringify(name)).join('、')}。`;
}

export function registerNativeRolePrompt(
  ctx: NativeRolePromptContext & NativeExecutionContext,
  catalog: NativeCatalogContext,
  resolveSelectedRole: (sessionId: string) => Promise<NativeRole | undefined>,
  isCoordinator: (agent: NativeAgent) => boolean,
): NativeChildRunner {
  const delegatedSkills = new Map<string, readonly string[]>();
  ctx.on('system-prompt/assemble', async (_presentation, { agent, signal }, next) => {
    const presentation = await next();
    if (!agent) return presentation;
    const delegated = delegatedSkills.get(agent.id);
    if (delegated) {
      const instructions = await skillInstructions(catalog, agent.id, delegated, signal);
      return instructions ? {
        ...presentation,
        sections: [...presentation.sections, { name: 'aceflow:role-skills', order: 10400, text: instructions, interpolate: false }],
      } : presentation;
    }
    const role = await resolveSelectedRole(agent.id);
    signal?.throwIfAborted();
    if (!role) return presentation;
    const instructions = [
      `当前会话的 ACEHarness 主角色：${role.name}。`,
      role.systemPrompt,
      isCoordinator(agent) ? undefined : await skillInstructions(catalog, agent.id, role.skills, signal),
    ]
      .filter(Boolean).join('\n\n');
    return {
      ...presentation,
      sections: [...presentation.sections, { name: 'aceflow:role', order: 10400, text: instructions, interpolate: false }],
    };
  });
  return async (spec, bindSession, skills) => {
    if (!skills?.length) return runNativeChild(ctx, spec, bindSession);
    delegatedSkills.set(spec.childId, skills);
    try {
      return await runNativeChild(ctx, spec, bindSession);
    } finally {
      delegatedSkills.delete(spec.childId);
    }
  };
}

export async function resolveInheritedWorkflowModel(ctx: NativeExecutionContext, sessionId: string): Promise<NativeSelection> {
  const selection = (await resolveNativeAgent(ctx, sessionId)).model?.current();
  if (!selection?.provider || !selection.model) throw new Error('请先为当前 DSH 主会话选择模型');
  return selection;
}

function buildPrompt(input: WorkflowStepContext, role: NativeRole): string {
  const instructions = [
    '在当前节点的范围内工作并遵守已确认的设计锁。汇报交付物、实际验收证据及后续节点所需信息。标明未验证的内容和实际遇到的阻塞。',
    `角色：${role.name}`,
    role.systemPrompt,
    input.step.output === 'verdict' && '逐条核对验收条件后调用 structured_output。verdict 取值 pass、conditional_pass 或 fail。evidence 应列出实际检查、结果以及剩余验证缺口。',
  ].filter(Boolean).join('\n\n');
  const work = {
    objective: input.objective,
    state: input.stateId,
    step: input.step.id,
    task: input.step.task,
    scope: input.step.scope,
    deliverable: input.step.deliverable,
    acceptance: input.step.acceptance,
    designLocks: input.designLocks,
    previousDecision: input.decision,
    previousResults: input.previous.map(({ stateId, stepId, output }) => ({ stateId, stepId, output })),
  };
  return `${instructions}\n\n工作流上下文和前序结果按 JSON 提供：\n${JSON.stringify(work, null, 2)}`;
}

export function createNativeExecutor(
  ctx: NativeExecutionContext,
  runChild: NativeChildRunner,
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
    return runChild({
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
    }, input.bindSession, role.skills).finally(untrack);
  };
}

type NativeChildSpec = Parameters<NativeExecutionContext['subagents']['startActivation']>[0];

export type NativeChildRunner = (
  spec: NativeChildSpec & { childId: string },
  bindSession: (id: string) => Promise<void>,
  skills: readonly string[] | undefined,
) => Promise<WorkflowStepResult>;

async function runNativeChild(
  ctx: NativeExecutionContext,
  spec: NativeChildSpec,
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
        const structured = result.structured;
        if (!structured || typeof structured !== 'object' || !('evidence' in structured) ||
            typeof structured.evidence !== 'string' || !structured.evidence.trim()) {
          throw new Error('结构化裁决的 evidence 须包含实际验收证据');
        }
        return { output: JSON.stringify(result.structured), sessionId: activation.childId };
      }
      const output = result.output.map((item) => item.type === 'text' ? item.text ?? '' : '').filter(Boolean).join('\n');
      return { output, sessionId: activation.childId };
    } finally {
      signal.removeEventListener('abort', onAbort);
      await dispose();
    }
}
