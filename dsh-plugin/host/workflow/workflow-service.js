import { randomUUID } from "node:crypto";
import { compileLangxWorkflow, langxWorkflowExample } from "./langx-workflow.js";
import { workflowRolePlaceholder } from "./langx-workflow-guide.js";
import { compileWorkflow, readWorkflowRoute } from "./workflow-dsl.js";
import { describeWorkflowSource } from "./workflow-source.js";
const source = `version: 1
id: workspace-overview
initial: inspect
limits: { maxTransitions: 4 }
deliverables:
  - outcome: \u6838\u5BF9\u540E\u7684\u9879\u76EE\u6982\u89C8\u4E0E\u547D\u4EE4\u6E05\u5355
    producer: inspect/review
states:
  inspect:
    steps:
      - id: outline
        agent: ${workflowRolePlaceholder}
        dependsOn: []
        task: \u53EA\u8BFB\u68C0\u67E5\u9879\u76EE\u5165\u53E3\u548C\u76EE\u5F55\uFF0C\u7528\u4E24\u4E09\u53E5\u8BDD\u603B\u7ED3\u3002
        scope: \u5728\u5DE5\u4F5C\u533A\u9605\u8BFB\u5165\u53E3\u4EE3\u7801\u548C\u9876\u5C42\u76EE\u5F55\u3002
        deliverable: \u5165\u53E3\u4E0E\u76EE\u5F55\u7528\u9014\u6458\u8981\uFF0C\u9644\u5B9E\u9645\u8DEF\u5F84\u3002
        acceptance: \u6458\u8981\u533A\u5206\u786E\u8BA4\u7684\u5165\u53E3\u548C\u5F85\u6838\u5B9E\u7684\u5165\u53E3\u3002
      - id: tooling
        agent: ${workflowRolePlaceholder}
        dependsOn: []
        task: \u53EA\u8BFB\u67E5\u770B\u9879\u76EE\u7684\u6784\u5EFA\u548C\u6D4B\u8BD5\u914D\u7F6E\uFF0C\u5217\u51FA\u5E38\u7528\u547D\u4EE4\u3002
        scope: \u9605\u8BFB\u9879\u76EE\u73B0\u6709\u6784\u5EFA\u3001\u6D4B\u8BD5\u914D\u7F6E\u53CA\u4F7F\u7528\u8BF4\u660E\u3002
        deliverable: \u6784\u5EFA\u548C\u6D4B\u8BD5\u547D\u4EE4\u5217\u8868\uFF0C\u9644\u914D\u7F6E\u6765\u6E90\u3002
        acceptance: \u6BCF\u6761\u547D\u4EE4\u53EF\u8FFD\u6EAF\u5230\u4ED3\u5E93\u914D\u7F6E\u6216\u6587\u6863\uFF0C\u4E14\u6CE8\u660E\u6267\u884C\u72B6\u6001\u3002
      - id: review
        agent: ${workflowRolePlaceholder}
        dependsOn: [outline, tooling]
        task: \u6C47\u603B\u4E24\u4E2A\u6B65\u9AA4\u7684\u53D1\u73B0\u3002\u4FE1\u606F\u8DB3\u4EE5\u4E86\u89E3\u9879\u76EE\u65F6\u8FD4\u56DE pass\uFF0C\u4ECD\u9700\u4EBA\u5DE5\u6838\u5BF9\u65F6\u8FD4\u56DE conditional_pass\uFF0C\u65E0\u6CD5\u8BFB\u53D6\u9879\u76EE\u65F6\u8FD4\u56DE fail\u3002
        scope: \u7EFC\u5408\u5E76\u6838\u5BF9\u4E24\u4E2A\u524D\u7F6E\u8282\u70B9\u7684\u53EA\u8BFB\u7ED3\u679C\u3002
        deliverable: \u9879\u76EE\u6982\u89C8\u3001\u6784\u5EFA\u6D4B\u8BD5\u547D\u4EE4\u548C\u5F85\u6838\u5B9E\u9879\u3002
        acceptance: \u6982\u89C8\u80FD\u5E2E\u52A9\u7528\u6237\u5B9A\u4F4D\u5165\u53E3\u548C\u5E38\u7528\u547D\u4EE4\uFF0C\u5F85\u6838\u5B9E\u4FE1\u606F\u5355\u72EC\u5217\u51FA\u3002
        output: verdict
    on: { pass: approve, conditional_pass: approve, fail: failed }
  approve:
    approval: \u786E\u8BA4\u9879\u76EE\u6982\u89C8\u548C\u6784\u5EFA\u6D4B\u8BD5\u547D\u4EE4\u3002
    on: { approved: done, rejected: failed }
  done: { final: success }
  failed: { final: failure }
`;
function describeChatRun(run) {
  const workers = /* @__PURE__ */ new Map();
  for (const visit of run.visits) {
    const steps = run.definition.states[visit.stateId]?.steps ?? [];
    for (const attempt of visit.attempts) {
      const step = steps.find(({ id }) => id === attempt.stepId);
      if (!step) continue;
      workers.set(attempt.sessionId ?? attempt.id, {
        id: attempt.sessionId ?? attempt.id,
        state: visit.stateId,
        step: step.id,
        attempt: attempt.number,
        status: attempt.status,
        sessionId: attempt.sessionId,
        role: run.roleBindings?.[step.agent],
        agent: step.agent,
        route: step.route
      });
    }
  }
  return { name: run.definition.id, status: run.status, workers: [...workers.values()] };
}
function createWorkflowHost(engine, workspace, assertMainSession, beforeStart, catalog, models) {
  const pending = /* @__PURE__ */ new Set();
  const reviews = /* @__PURE__ */ new Map();
  const lifetime = new AbortController();
  function describeReview(review) {
    const { definition, roleBindings, objective, source: source2, langxSource } = review.workflow;
    return {
      id: review.id,
      revision: review.revision,
      definition,
      objective,
      ...describeWorkflowSource(source2, definition, langxSource),
      roleBindings: Object.fromEntries(Object.entries(roleBindings).map(([reference, role]) => {
        const { id, name, avatar, category } = role;
        return [reference, { id, name, avatar, category }];
      }))
    };
  }
  function readReview(sessionId, id) {
    const review = reviews.get(sessionId);
    if (review?.id !== id) throw new Error("\u5DE5\u4F5C\u6D41\u5BA1\u9605\u5DF2\u7ED3\u675F\u6216\u4E0D\u5C5E\u4E8E\u5F53\u524D\u4F1A\u8BDD");
    return review;
  }
  async function reviewAndStart(input) {
    const { sessionId, callId, source: source2, langxSource, routes, objective, ask } = input;
    assertMainSession(sessionId);
    if (pending.has(sessionId)) throw new Error("\u5F53\u524D\u4F1A\u8BDD\u5DF2\u6709\u5F85\u786E\u8BA4\u7684\u5DE5\u4F5C\u6D41");
    pending.add(sessionId);
    const signal = AbortSignal.any([input.signal, lifetime.signal]);
    try {
      signal.throwIfAborted();
      if (callId) {
        const existing = await engine.confirmedCall(sessionId, callId);
        if (existing) return existing;
      }
      const cwd = await workspace(sessionId, signal);
      const prepared = await engine.prepareStart({
        source: source2,
        langxSource,
        routes,
        objective,
        sessionId,
        cwd,
        requireExplicitRoutes: input.requireExplicitRoutes,
        requireTasklistPlan: input.requireTasklistPlan
      });
      signal.throwIfAborted();
      const review = { id: `aceflow-edit-${randomUUID()}`, revision: 0, workflow: prepared };
      reviews.set(sessionId, review);
      const confirmedRevision = await ask(review.id, prepared, signal);
      if (confirmedRevision === null) return null;
      if (confirmedRevision !== review.revision) throw new Error("\u5DE5\u4F5C\u6D41\u5206\u914D\u5DF2\u66F4\u65B0\uFF0C\u8BF7\u91CD\u65B0\u5BA1\u9605\u5E76\u786E\u8BA4\u3002");
      reviews.delete(sessionId);
      const workflow = review.workflow;
      const id = review.id;
      const at = (/* @__PURE__ */ new Date()).toISOString();
      assertMainSession(sessionId);
      if (await workspace(sessionId, signal) !== cwd) throw new Error("\u4E3B\u4F1A\u8BDD\u7684\u5DE5\u4F5C\u76EE\u5F55\u5DF2\u66F4\u6539\uFF0C\u8BF7\u91CD\u65B0\u786E\u8BA4\u5DE5\u4F5C\u6D41");
      signal.throwIfAborted();
      await beforeStart(sessionId, signal);
      signal.throwIfAborted();
      return await engine.startConfirmed(workflow, { id, at, callId }, signal);
    } finally {
      reviews.delete(sessionId);
      pending.delete(sessionId);
    }
  }
  function list(sessionId) {
    assertMainSession(sessionId);
    return engine.list(sessionId);
  }
  function subscribe(listener) {
    return engine.subscribe(listener);
  }
  async function dispatch(action, raw, signal) {
    const input = raw && typeof raw === "object" ? raw : {};
    const id = typeof input.id === "string" ? input.id : "";
    const sessionId = typeof input.parentSessionId === "string" ? input.parentSessionId : "";
    const definitionSource = typeof input.source === "string" ? input.source : "";
    if (action === "templates") return [
      { id: "langx-workflow", name: "LangX \u5DE5\u4F5C\u6D41\u793A\u4F8B", source: langxWorkflowExample, sourceLanguage: "langx" },
      { id: "workspace-overview", name: "\u9879\u76EE\u6982\u89C8", source, sourceLanguage: "yaml" }
    ];
    if (action === "preview") return input.sourceLanguage === "langx" ? compileWorkflow(compileLangxWorkflow(definitionSource), { requireTasklistPlan: true }) : compileWorkflow(definitionSource);
    if (action === "activeSummaries") return engine.listActiveSummaries();
    if (action === "list") return sessionId ? list(sessionId) : [];
    if (action === "activation" && !sessionId) return null;
    assertMainSession(sessionId);
    switch (action) {
      case "catalog":
        return catalog();
      case "models":
        if (typeof input.provider !== "string" || !input.provider) throw new Error("\u8BF7\u9009\u62E9 DSH \u63D0\u4F9B\u5546");
        return models(input.provider);
      case "review":
        return describeReview(readReview(sessionId, id));
      case "updateReview": {
        const review = readReview(sessionId, id);
        const revision = input.revision;
        if (revision !== review.revision) throw new Error("\u5DE5\u4F5C\u6D41\u5BA1\u9605\u5DF2\u66F4\u65B0\uFF0C\u8BF7\u91CD\u65B0\u6253\u5F00\u540E\u63D0\u4EA4");
        if (!Array.isArray(input.assignments) || !input.assignments.length) throw new Error("\u7F3A\u5C11\u8282\u70B9\u914D\u7F6E");
        const definition = structuredClone(review.workflow.definition);
        const edited = /* @__PURE__ */ new Set();
        for (const item of input.assignments) {
          const { stateId, stepId, roleId, provider, model, reasoningEffort } = item ?? {};
          if (typeof stateId !== "string" || !Object.hasOwn(definition.states, stateId) || typeof stepId !== "string" || typeof roleId !== "string" || !roleId.trim()) {
            throw new Error("\u8282\u70B9\u6216\u89D2\u8272\u65E0\u6548");
          }
          const step = definition.states[stateId].steps.find(({ id: id2 }) => id2 === stepId);
          if (!step) throw new Error(`\u627E\u4E0D\u5230\u8282\u70B9 ${stateId} / ${stepId}`);
          const key = `${stateId}/${stepId}`;
          if (edited.has(key)) throw new Error(`\u8282\u70B9 ${key} \u91CD\u590D\u63D0\u4EA4`);
          edited.add(key);
          step.agent = roleId.trim();
          step.route = readWorkflowRoute({ provider, model, reasoningEffort }, key);
        }
        const prepared = await engine.prepareStart(review.workflow, definition);
        signal.throwIfAborted();
        if (readReview(sessionId, id) !== review || revision !== review.revision) throw new Error("\u5DE5\u4F5C\u6D41\u5BA1\u9605\u5DF2\u66F4\u65B0\uFF0C\u8BF7\u91CD\u65B0\u6253\u5F00\u540E\u63D0\u4EA4");
        review.workflow = prepared;
        review.revision += 1;
        return describeReview(review);
      }
      case "activation":
        return engine.activation(sessionId);
      case "get":
        return engine.get(id, sessionId);
      case "source": {
        const run = await engine.get(id, sessionId);
        return describeWorkflowSource(run.source, run.definition, run.langxSource);
      }
      case "chatSummary": {
        const run = await engine.get(id, sessionId);
        if (!run.confirmation?.callId || run.confirmation.callId !== input.callId) throw new Error("\u8FD0\u884C\u8BB0\u5F55\u4E0D\u5C5E\u4E8E\u8FD9\u6B21\u5DE5\u4F5C\u6D41\u6D88\u606F");
        return describeChatRun(run);
      }
      case "cancel":
        return engine.cancel(id, sessionId);
      case "retry":
      case "approve": {
        const run = await engine.get(id, sessionId);
        const cwd = await workspace(sessionId, signal);
        signal.throwIfAborted();
        if (cwd !== run.cwd) throw new Error("\u4E3B\u4F1A\u8BDD\u7684\u5DE5\u4F5C\u76EE\u5F55\u5DF2\u66F4\u6539");
        if (action === "retry") return engine.retry(id, sessionId);
        if (typeof input.approvalId !== "string" || input.decision !== "approved" && input.decision !== "rejected") {
          throw new Error("\u5BA1\u6279\u4FE1\u606F\u65E0\u6548");
        }
        return engine.decide(id, sessionId, input.approvalId, input.decision);
      }
      default:
        throw new Error("\u672A\u77E5\u7684\u5DE5\u4F5C\u6D41\u64CD\u4F5C");
    }
  }
  return { dispatch, list, subscribe, reviewAndStart, dispose: () => lifetime.abort() };
}
export {
  createWorkflowHost
};
