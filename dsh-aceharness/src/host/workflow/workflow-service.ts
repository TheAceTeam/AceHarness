import { randomUUID } from 'node:crypto';
import { compileLangxWorkflow, langxWorkflowExample } from './langx-workflow.js';
import { workflowRolePlaceholder } from './langx-workflow-guide.js';
import { compileWorkflow, readWorkflowRoute } from './workflow-dsl.js';
import { describeWorkflowSource } from './workflow-source.js';
import type { PreparedWorkflow, WorkflowEngine } from './workflow-engine.js';
import type { WorkflowChatSummary, WorkflowRoleSummary, WorkflowRoute, WorkflowRun } from '../../shared/workflow-types.js';
import type { Model } from '../../shared/types.js';

const source = `version: 1
id: workspace-overview
initial: inspect
limits: { maxTransitions: 4 }
deliverables:
  - outcome: 核对后的项目概览与命令清单
    producer: inspect/review
states:
  inspect:
    steps:
      - id: outline
        agent: ${workflowRolePlaceholder}
        dependsOn: []
        task: 只读检查项目入口和目录，用两三句话总结。
        scope: 在工作区阅读入口代码和顶层目录。
        deliverable: 入口与目录用途摘要，附实际路径。
        acceptance: 摘要区分确认的入口和待核实的入口。
      - id: tooling
        agent: ${workflowRolePlaceholder}
        dependsOn: []
        task: 只读查看项目的构建和测试配置，列出常用命令。
        scope: 阅读项目现有构建、测试配置及使用说明。
        deliverable: 构建和测试命令列表，附配置来源。
        acceptance: 每条命令可追溯到仓库配置或文档，且注明执行状态。
      - id: review
        agent: ${workflowRolePlaceholder}
        dependsOn: [outline, tooling]
        task: 汇总两个步骤的发现。信息足以了解项目时返回 pass，仍需人工核对时返回 conditional_pass，无法读取项目时返回 fail。
        scope: 综合并核对两个前置节点的只读结果。
        deliverable: 项目概览、构建测试命令和待核实项。
        acceptance: 概览能帮助用户定位入口和常用命令，待核实信息单独列出。
        output: verdict
    on: { pass: approve, conditional_pass: approve, fail: failed }
  approve:
    approval: 确认项目概览和构建测试命令。
    on: { approved: done, rejected: failed }
  done: { final: success }
  failed: { final: failure }
`;

function describeChatRun(run: WorkflowRun): WorkflowChatSummary {
  const workers = new Map<string, WorkflowChatSummary['workers'][number]>();
  for (const visit of run.visits) {
    const steps = run.definition.states[visit.stateId]?.steps ?? [];
    for (const attempt of visit.attempts) {
      const step = steps.find(({ id }) => id === attempt.stepId);
      if (!step) continue;
      workers.set(attempt.sessionId ?? attempt.id, {
        id: attempt.sessionId ?? attempt.id, state: visit.stateId, step: step.id,
        attempt: attempt.number, status: attempt.status, sessionId: attempt.sessionId,
        role: run.roleBindings?.[step.agent], agent: step.agent, route: step.route,
      });
    }
  }
  return { name: run.definition.id, status: run.status, workers: [...workers.values()] };
}

export function createWorkflowHost(
  engine: WorkflowEngine,
  workspace: (id: string, signal?: AbortSignal) => Promise<string>,
  assertMainSession: (id: string) => void,
  beforeStart: (id: string, signal: AbortSignal) => Promise<void>,
  catalog: () => Promise<unknown>,
  models: (provider: string) => Promise<Model[]>,
) {
  const pending = new Set<string>();
  const reviews = new Map<string, { id: string; revision: number; workflow: PreparedWorkflow }>();
  const lifetime = new AbortController();

  function describeReview(review: { id: string; revision: number; workflow: PreparedWorkflow }) {
    const { definition, roleBindings, objective, source, langxSource } = review.workflow;
    return {
      id: review.id, revision: review.revision, definition, objective,
      ...describeWorkflowSource(source, definition, langxSource),
      roleBindings: Object.fromEntries(Object.entries(roleBindings).map(([reference, role]) => {
        const { id, name, avatar, category } = role;
        return [reference, { id, name, avatar, category }];
      })),
    };
  }

  function readReview(sessionId: string, id: string) {
    const review = reviews.get(sessionId);
    if (review?.id !== id) throw new Error('工作流审阅已结束或不属于当前会话');
    return review;
  }

  async function reviewAndStart(input: {
    sessionId: string;
    callId?: string;
    source: string;
    langxSource?: string;
    routes?: unknown;
    objective?: string;
    requireExplicitRoutes?: boolean;
    requireTasklistPlan?: boolean;
    signal: AbortSignal;
    ask(id: string, workflow: PreparedWorkflow, signal: AbortSignal): Promise<number | null>;
  }) {
    const { sessionId, callId, source, langxSource, routes, objective, ask } = input;
    assertMainSession(sessionId);
    if (pending.has(sessionId)) throw new Error('当前会话已有待确认的工作流');
    pending.add(sessionId);
    const signal = AbortSignal.any([input.signal, lifetime.signal]);
    try {
      signal.throwIfAborted();
      if (callId) {
        const existing = await engine.confirmedCall(sessionId, callId);
        if (existing) return existing;
      }
      const cwd = await workspace(sessionId, signal);
      const prepared = await engine.prepareStart({ source, langxSource, routes, objective, sessionId, cwd,
        requireExplicitRoutes: input.requireExplicitRoutes, requireTasklistPlan: input.requireTasklistPlan });
      signal.throwIfAborted();
      const review = { id: `aceflow-edit-${randomUUID()}`, revision: 0, workflow: prepared };
      reviews.set(sessionId, review);
      const confirmedRevision = await ask(review.id, prepared, signal);
      if (confirmedRevision === null) return null;
      if (confirmedRevision !== review.revision) throw new Error('工作流分配已更新，请重新审阅并确认。');
      reviews.delete(sessionId);
      const workflow = review.workflow;
      const id = review.id;
      const at = new Date().toISOString();
      assertMainSession(sessionId);
      if (await workspace(sessionId, signal) !== cwd) throw new Error('主会话的工作目录已更改，请重新确认工作流');
      signal.throwIfAborted();
      await beforeStart(sessionId, signal);
      signal.throwIfAborted();
      return await engine.startConfirmed(workflow, { id, at, callId }, signal);
    } finally {
      reviews.delete(sessionId);
      pending.delete(sessionId);
    }
  }

  function list(sessionId: string) {
    assertMainSession(sessionId);
    return engine.list(sessionId);
  }

  function subscribe(listener: Parameters<WorkflowEngine['subscribe']>[0]) {
    return engine.subscribe(listener);
  }

  async function dispatch(action: unknown, raw: unknown, signal: AbortSignal) {
    const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const id = typeof input.id === 'string' ? input.id : '';
    const sessionId = typeof input.parentSessionId === 'string' ? input.parentSessionId : '';
    const definitionSource = typeof input.source === 'string' ? input.source : '';
    if (action === 'templates') return [
      { id: 'langx-workflow', name: 'LangX 工作流示例', source: langxWorkflowExample, sourceLanguage: 'langx' },
      { id: 'workspace-overview', name: '项目概览', source, sourceLanguage: 'yaml' },
    ];
    if (action === 'preview') return input.sourceLanguage === 'langx'
      ? compileWorkflow(compileLangxWorkflow(definitionSource), { requireTasklistPlan: true })
      : compileWorkflow(definitionSource);
    if (action === 'activeSummaries') return engine.listActiveSummaries();
    if (action === 'list') return sessionId ? list(sessionId) : [];
    if (action === 'activation' && !sessionId) return null;
    assertMainSession(sessionId);
    switch (action) {
      case 'catalog':
        return catalog();
      case 'models':
        if (typeof input.provider !== 'string' || !input.provider) throw new Error('请选择 DSH 提供商');
        return models(input.provider);
      case 'review':
        return describeReview(readReview(sessionId, id));
      case 'updateReview': {
        const review = readReview(sessionId, id);
        const revision = input.revision;
        if (revision !== review.revision) throw new Error('工作流审阅已更新，请重新打开后提交');
        if (!Array.isArray(input.assignments) || !input.assignments.length) throw new Error('缺少节点配置');
        const definition = structuredClone(review.workflow.definition);
        const edited = new Set<string>();
        for (const item of input.assignments) {
          const { stateId, stepId, roleId, provider, model, reasoningEffort } = item ?? {};
          if (typeof stateId !== 'string' || !Object.hasOwn(definition.states, stateId) || typeof stepId !== 'string' || typeof roleId !== 'string' || !roleId.trim()) {
            throw new Error('节点或角色无效');
          }
          const step = definition.states[stateId].steps.find(({ id }) => id === stepId);
          if (!step) throw new Error(`找不到节点 ${stateId} / ${stepId}`);
          const key = `${stateId}/${stepId}`;
          if (edited.has(key)) throw new Error(`节点 ${key} 重复提交`);
          edited.add(key);
          step.agent = roleId.trim();
          step.route = readWorkflowRoute({ provider, model, reasoningEffort }, key);
        }
        const prepared = await engine.prepareStart(review.workflow, definition);
        signal.throwIfAborted();
        if (readReview(sessionId, id) !== review || revision !== review.revision) throw new Error('工作流审阅已更新，请重新打开后提交');
        review.workflow = prepared;
        review.revision += 1;
        return describeReview(review);
      }
      case 'activation':
        return engine.activation(sessionId);
      case 'get':
        return engine.get(id, sessionId);
      case 'source': {
        const run = await engine.get(id, sessionId);
        return describeWorkflowSource(run.source, run.definition, run.langxSource);
      }
      case 'chatSummary': {
        const run = await engine.get(id, sessionId);
        if (!run.confirmation?.callId || run.confirmation.callId !== input.callId) throw new Error('运行记录不属于这次工作流消息');
        return describeChatRun(run);
      }
      case 'cancel':
        return engine.cancel(id, sessionId);
      case 'retry':
      case 'approve': {
        const run = await engine.get(id, sessionId);
        const cwd = await workspace(sessionId, signal);
        signal.throwIfAborted();
        if (cwd !== run.cwd) throw new Error('主会话的工作目录已更改');
        if (action === 'retry') return engine.retry(id, sessionId);
        if (typeof input.approvalId !== 'string' || (input.decision !== 'approved' && input.decision !== 'rejected')) {
          throw new Error('审批信息无效');
        }
        return engine.decide(id, sessionId, input.approvalId, input.decision);
      }
      default:
        throw new Error('未知的工作流操作');
    }
  }

  return { dispatch, list, subscribe, reviewAndStart, dispose: () => lifetime.abort() };
}
