import { randomUUID } from "node:crypto";
import { opcPresetId, workflowPresetId } from "../shared/workflow-mode.js";
const verdictSchema = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: ["pass", "conditional_pass", "fail"] },
    evidence: { type: "string", description: "Nonempty summary of observed checks, outcomes, and any remaining validation gaps." }
  },
  required: ["verdict", "evidence"],
  additionalProperties: false
};
async function listNativeModels(llm, provider, signal) {
  if (!llm.listProviders().some(({ id }) => id === provider)) throw new Error(`\u627E\u4E0D\u5230 DSH \u63D0\u4F9B\u5546 ${provider}`);
  const models = await llm.listModels(provider);
  return Promise.all(models.map(async ({ id, name }) => {
    signal?.throwIfAborted();
    const { reasoning } = await llm.resolveModelInfo(provider, id, signal);
    return reasoning ? { id, name, efforts: [...reasoning.efforts], defaultEffort: reasoning.defaultEffort } : { id, name };
  }));
}
async function listNativeSkills(ctx, sessionId, signal = new AbortController().signal) {
  if (!sessionId) return [];
  const catalog = ctx.getSkillCatalog?.();
  if (!catalog) return [];
  const { skills } = await catalog.list({ sessionId }, signal);
  return skills.map(({ name, description, modelInvocable }) => ({ name, description, modelInvocable }));
}
async function listInvocableNativeSkills(ctx, sessionId, signal) {
  signal?.throwIfAborted();
  const skills = await listNativeSkills(ctx, sessionId, signal).catch(() => []);
  signal?.throwIfAborted();
  return skills.filter(({ modelInvocable }) => modelInvocable);
}
async function resolveNativeAgent(ctx, parentSessionId) {
  const live = ctx.agents.get(parentSessionId);
  if (live) return live;
  const lookup = ctx.typert.lookups.get("agent");
  const agent = await lookup?.resolve(parentSessionId);
  if (typeof agent !== "object" || agent === null || !("id" in agent) || agent.id !== parentSessionId) {
    throw new Error("\u6253\u5F00\u4E00\u4E2A\u6709\u5DE5\u4F5C\u533A\u7684 DSH \u4E3B\u4F1A\u8BDD\u540E\u518D\u8FD0\u884C\u5DE5\u4F5C\u6D41");
  }
  return agent;
}
async function resolveNativeWorkspace(ctx, parentSessionId, signal) {
  const parent = await resolveNativeAgent(ctx, parentSessionId);
  return ctx.workingDirectory.ensure(parent, signal);
}
async function disableNativeTeamForWorkflow(ctx, sessionId, signal) {
  signal?.throwIfAborted();
  const team = ctx.get?.("agentTeams");
  if (!team) return;
  const agent = ctx.agents.get(sessionId);
  if (!agent || agent.id !== sessionId) throw new Error("\u8BF7\u4ECE\u6253\u5F00\u7684 DSH \u4E3B\u4F1A\u8BDD\u542F\u52A8\u5DE5\u4F5C\u6D41");
  if (team.isEnabled(agent)) await team.setEnabled(agent, false, signal);
}
async function skillInstructions(catalog, sessionId, configured, signal) {
  if (!configured?.length) return;
  const available = new Set((await listInvocableNativeSkills(catalog, sessionId, signal)).map(({ name }) => name));
  const skills = configured.filter((name) => available.has(name));
  if (!skills.length) return;
  return `\u5F00\u59CB\u4EFB\u52A1\u524D\uFF0C\u7528 DSH \u7684 skill \u5DE5\u5177\u52A0\u8F7D\u5F53\u524D\u4F1A\u8BDD\u76EE\u5F55\u4E2D\u5217\u51FA\u7684\u89D2\u8272\u6280\u80FD\uFF1A${skills.map((name) => JSON.stringify(name)).join("\u3001")}\u3002`;
}
function registerNativeRolePrompt(ctx, catalog, resolveSelectedRole, isCoordinator) {
  const delegatedSkills = /* @__PURE__ */ new Map();
  ctx.on("system-prompt/assemble", async (_presentation, { agent, signal }, next) => {
    const presentation = await next();
    if (!agent) return presentation;
    const delegated = delegatedSkills.get(agent.id);
    if (delegated) {
      const instructions2 = await skillInstructions(catalog, agent.id, delegated, signal);
      return instructions2 ? {
        ...presentation,
        sections: [...presentation.sections, { name: "aceflow:role-skills", order: 10400, text: instructions2, interpolate: false }]
      } : presentation;
    }
    const role = await resolveSelectedRole(agent.id);
    signal?.throwIfAborted();
    if (!role) return presentation;
    const instructions = [
      `\u5F53\u524D\u4F1A\u8BDD\u7684 ACEHarness \u4E3B\u89D2\u8272\uFF1A${role.name}\u3002`,
      role.systemPrompt,
      isCoordinator(agent) ? void 0 : await skillInstructions(catalog, agent.id, role.skills, signal)
    ].filter(Boolean).join("\n\n");
    return {
      ...presentation,
      sections: [...presentation.sections, { name: "aceflow:role", order: 10400, text: instructions, interpolate: false }]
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
async function resolveInheritedWorkflowModel(ctx, sessionId) {
  const selection = (await resolveNativeAgent(ctx, sessionId)).model?.current();
  if (!selection?.provider || !selection.model) throw new Error("\u8BF7\u5148\u4E3A\u5F53\u524D DSH \u4E3B\u4F1A\u8BDD\u9009\u62E9\u6A21\u578B");
  return selection;
}
function buildPrompt(input, role) {
  const instructions = [
    "\u5728\u5F53\u524D\u8282\u70B9\u7684\u8303\u56F4\u5185\u5DE5\u4F5C\u5E76\u9075\u5B88\u5DF2\u786E\u8BA4\u7684\u8BBE\u8BA1\u9501\u3002\u6C47\u62A5\u4EA4\u4ED8\u7269\u3001\u5B9E\u9645\u9A8C\u6536\u8BC1\u636E\u53CA\u540E\u7EED\u8282\u70B9\u6240\u9700\u4FE1\u606F\u3002\u6807\u660E\u672A\u9A8C\u8BC1\u7684\u5185\u5BB9\u548C\u5B9E\u9645\u9047\u5230\u7684\u963B\u585E\u3002",
    `\u89D2\u8272\uFF1A${role.name}`,
    role.systemPrompt,
    input.step.output === "verdict" && "\u9010\u6761\u6838\u5BF9\u9A8C\u6536\u6761\u4EF6\u540E\u8C03\u7528 structured_output\u3002verdict \u53D6\u503C pass\u3001conditional_pass \u6216 fail\u3002evidence \u5E94\u5217\u51FA\u5B9E\u9645\u68C0\u67E5\u3001\u7ED3\u679C\u4EE5\u53CA\u5269\u4F59\u9A8C\u8BC1\u7F3A\u53E3\u3002"
  ].filter(Boolean).join("\n\n");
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
    previousResults: input.previous.map(({ stateId, stepId, output }) => ({ stateId, stepId, output }))
  };
  return `${instructions}

\u5DE5\u4F5C\u6D41\u4E0A\u4E0B\u6587\u548C\u524D\u5E8F\u7ED3\u679C\u6309 JSON \u63D0\u4F9B\uFF1A
${JSON.stringify(work, null, 2)}`;
}
function createNativeExecutor(ctx, runChild, presetOf = () => void 0, trackActivity) {
  return async (input) => {
    const { signal, role } = input;
    signal.throwIfAborted();
    const parent = await resolveNativeAgent(ctx, input.sessionId);
    signal.throwIfAborted();
    const preset = presetOf(parent);
    const childId = randomUUID();
    const untrack = trackActivity?.(childId);
    return runChild({
      provider: "spawn",
      childId,
      parent,
      cwd: input.cwd,
      label: `${input.step.id} \xB7 ${role.name}`,
      prompt: [{ type: "text", text: buildPrompt(input, role) }],
      signal,
      delivery: "caller",
      agentPreset: preset === workflowPresetId || preset === opcPresetId ? "standard" : void 0,
      agentOptions: { ...input.step.route, reasoningEffort: input.step.route.reasoningEffort },
      outputSchema: input.step.output === "verdict" ? verdictSchema : void 0
    }, input.bindSession, role.skills).finally(untrack);
  };
}
async function runNativeChild(ctx, spec, bindSession) {
  const { signal } = spec;
  signal.throwIfAborted();
  const activation = await ctx.subagents.startActivation(spec);
  let disposal;
  const dispose = () => {
    disposal ??= activation.dispose();
    return disposal;
  };
  void activation.result.catch(() => {
  });
  const onAbort = () => {
    void dispose().catch(() => {
    });
  };
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    if (signal.aborted) onAbort();
    await bindSession(activation.childId);
    const result = await activation.result;
    signal.throwIfAborted();
    if (result.stopReason !== "completed") {
      throw new Error(result.diagnostic ?? `DSH \u5B50\u4F1A\u8BDD\u7ED3\u675F\uFF1A${result.stopReason}`);
    }
    if (spec.outputSchema) {
      if (result.structured === void 0) throw new Error("DSH \u5B50\u4F1A\u8BDD\u672A\u63D0\u4EA4\u7ED3\u6784\u5316\u88C1\u51B3");
      const structured = result.structured;
      if (!structured || typeof structured !== "object" || !("evidence" in structured) || typeof structured.evidence !== "string" || !structured.evidence.trim()) {
        throw new Error("\u7ED3\u6784\u5316\u88C1\u51B3\u7684 evidence \u987B\u5305\u542B\u5B9E\u9645\u9A8C\u6536\u8BC1\u636E");
      }
      return { output: JSON.stringify(result.structured), sessionId: activation.childId };
    }
    const output = result.output.map((item) => item.type === "text" ? item.text ?? "" : "").filter(Boolean).join("\n");
    return { output, sessionId: activation.childId };
  } finally {
    signal.removeEventListener("abort", onAbort);
    await dispose();
  }
}
export {
  createNativeExecutor,
  disableNativeTeamForWorkflow,
  listInvocableNativeSkills,
  listNativeModels,
  listNativeSkills,
  registerNativeRolePrompt,
  resolveInheritedWorkflowModel,
  resolveNativeWorkspace
};
