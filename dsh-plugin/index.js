import { createCodexLogin } from "./host/codex-login.js";
import { createWorkflowReporter } from "./host/workflow/workflow-reporting.js";
import { createAgentActivity } from "./host/agent-activity.js";
import { createManagement } from "./host/management.js";
import { registerLocalPage, registerWorkflowEventStream } from "./host/web.js";
import { createNativeExecutor, disableNativeTeamForWorkflow, registerNativeRolePrompt, resolveInheritedWorkflowModel, resolveNativeWorkspace } from "./host/native-agent.js";
import { createWorkflowEngine } from "./host/workflow/workflow-engine.js";
import { createWorkflowHost } from "./host/workflow/workflow-service.js";
import { createWorkflowLibrary } from "./host/workflow/workflow-library.js";
import { compileLangxWorkflow } from "./host/workflow/langx-workflow.js";
import { workflowRolePlaceholder } from "./host/workflow/langx-workflow-guide.js";
import { coordinatorPreset, registerWorkflowCoordinator, registerWorkflowPreset } from "./host/workflow/workflow-mode.js";
import { registerWorkflowTurnReminder } from "./host/workflow/workflow-turn.js";
import { opcPresetId, workflowTools } from "./shared/workflow-mode.js";
import { createOpcService } from "./host/opc/opc-service.js";
import { createOpcTool } from "./host/opc/opc-tool.js";
import { authToolIssue, createProviderAuth } from "./host/provider-auth.js";
import { createOnboarding } from "./host/onboarding.js";
import { homedir } from "node:os";
import { join } from "node:path";
function toolText(value, label) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`\u8BF7\u63D0\u4F9B${label}`);
  return value.trim();
}
const name = "aceflow";
const inject = ["tools", "agents", "subagents", "typert", "workingDirectory", "llm", "systemPrompt", "userQuestions"];
const output = {
  schema: { type: "string" },
  render: (_args, text) => [{ type: "text", text }]
};
const draftOutput = {
  schema: {
    type: "object",
    properties: { text: { type: "string" }, runId: { type: "string" }, feedback: { type: "string" } },
    required: ["text"],
    additionalProperties: false
  },
  render: (_args, { text, feedback }) => [
    { type: "text", text },
    ...feedback === void 0 ? [] : [{ type: "text", text: feedback }]
  ],
  presentationMeta: (_args, { runId }) => runId ? { aceflow: "workflow-run", runId } : null
};
function escapeReviewText(value) {
  return value.replace(/\s+/g, " ").replace(/[\\`*_{}\[\]()<>#+!|]/g, "\\$&");
}
function reviewMarkdown(workflow) {
  const target = escapeReviewText(workflow.objective ?? "");
  const name2 = workflow.definition.id;
  const title = `\u5BA1\u9605\u5DE5\u4F5C\u6D41 \xB7 ${name2}`;
  const guidance = "\u89D2\u8272\u3001\u6A21\u578B\u6216\u6267\u884C\u987A\u5E8F\u9700\u8981\u8C03\u6574\u5417\uFF1F\u6838\u5BF9\u4E0B\u65B9\u5206\u914D\u540E\uFF0C\u53EF\u4EE5\u8981\u6C42\u4FEE\u6539\u6216\u786E\u8BA4\u542F\u52A8\u3002";
  const lines = [`# ${title}`, "", target ? `${guidance} \u76EE\u6807\u4E3A ${target}` : guidance];
  if (workflow.definition.designLocks?.length) {
    lines.push("", "## \u8BBE\u8BA1\u9501", "", ...workflow.definition.designLocks.map((lock) => `- ${escapeReviewText(lock)}`));
  }
  if (workflow.definition.deliverables?.length) {
    lines.push("", "## \u4EA4\u4ED8\u76EE\u6807", "", ...workflow.definition.deliverables.map(({ outcome, producer }) => `- ${escapeReviewText(outcome)} \xB7 ${escapeReviewText(producer)}`));
  }
  for (const state of Object.values(workflow.definition.states)) {
    lines.push("", `## ${state.id}`);
    if (state.approval) lines.push("", escapeReviewText(state.approval));
    if (state.final) lines.push("", state.final === "success" ? "\u6210\u529F\u7EC8\u6001" : "\u5931\u8D25\u7EC8\u6001");
    for (const step of state.steps) {
      const role = workflow.roleBindings[step.agent];
      const route = step.route;
      const assignment = escapeReviewText(`${role.name} \xB7 ${route.provider} / ${route.model} \xB7 ${route.reasoningEffort ?? "\u6A21\u578B\u9ED8\u8BA4\u63A8\u7406\u5F3A\u5EA6"}`);
      lines.push(
        "",
        `### Wave ${step.wave} \xB7 ${step.id}`,
        "",
        `**${assignment}**`,
        "",
        escapeReviewText(step.task)
      );
      if (step.scope) lines.push(`- \u4EFB\u52A1\u8303\u56F4 ${escapeReviewText(step.scope)}`);
      if (step.deliverable) lines.push(`- \u4EA4\u4ED8\u7269 ${escapeReviewText(step.deliverable)}`);
      if (step.acceptance) lines.push(`- \u9A8C\u6536\u6761\u4EF6 ${escapeReviewText(step.acceptance)}`);
      if (step.dependsOn.length) lines.push(`- \u4F9D\u8D56 ${step.dependsOn.join("\u3001")}`);
    }
    lines.push(...Object.entries(state.on).map(([event, target2]) => `- ${event} \u2192 ${target2}`));
  }
  return lines.join("\n");
}
function apply(ctx) {
  const home = process.env.DSH_HOME || join(homedir(), ".dsh");
  const nativeCatalog = {
    llm: ctx.llm,
    getSkillCatalog: () => ctx.get("sessionSkillCatalog")
  };
  const management = createManagement(home, nativeCatalog);
  const auth = createProviderAuth({ credentials: () => ctx.get("credentials"), settings: () => ctx.get("settings") });
  const login = createCodexLogin(auth.issue);
  ctx.inject(["authorization", "credentials"], (scope) => {
    scope.effect(() => login.bind(scope.authorization));
  });
  ctx.on("llm/stream", ({ provider, signal }, next) => auth.stream(provider, signal, next));
  ctx.on("tools/pre-execute", async ({ name: name2, signal }, next) => {
    const signIn = await authToolIssue(name2, signal);
    return signIn ? { kind: "deny", reason: signIn } : next();
  });
  const onboarding = createOnboarding({ manager: () => ctx.get("pluginManager"), llm: ctx.llm, providerIssue: auth.issue });
  async function validateRoute(route) {
    await auth.check(route.provider);
    await management.validateWorkflowModel(route);
  }
  ctx.inject(["agentPresets"], (scope) => {
    scope.effect(async function* () {
      yield await registerWorkflowPreset(scope.agentPresets);
    });
    scope.effect(async function* () {
      yield await registerWorkflowPreset(scope.agentPresets, true);
    });
  });
  const isCoordinator = registerWorkflowCoordinator(ctx, ctx);
  registerWorkflowTurnReminder(ctx, isCoordinator);
  const isOpc = (agent) => coordinatorPreset(ctx.get("agentPresets"), agent) === opcPresetId;
  const runChild = registerNativeRolePrompt(ctx, nativeCatalog, management.getSelectedRole, (agent) => isCoordinator(agent) || isOpc(agent));
  const activity = createAgentActivity(ctx);
  const nativeExecutor = createNativeExecutor(ctx, runChild, (agent) => ctx.get("agentPresets")?.composedPreset(agent.ctx), activity.track);
  const assertMainSession = (id) => {
    const agent = ctx.agents.get(id);
    const header = agent?.session?.header;
    if (!header || header.id !== id || header.origin === "subagent") {
      throw new Error("\u8BF7\u4ECE\u6253\u5F00\u7684 DSH \u4E3B\u4F1A\u8BDD\u8BBF\u95EE\u5DE5\u4F5C\u6D41");
    }
  };
  async function resolveWorkflowRoles(definition) {
    const nodes = Object.values(definition.states).flatMap((state) => state.steps.map((step) => ({ state, step })));
    const references = [...new Set(nodes.map(({ step }) => step.agent))];
    const resolved = await management.resolveWorkflowRoles(references);
    return nodes.map(({ state, step }) => {
      const result = resolved.get(step.agent);
      const label = `${state.id} / ${step.id}`;
      if (result && "role" in result) return { label, step, role: result.role };
      if (step.agent === workflowRolePlaceholder || step.agent === "dsh") {
        throw new Error(`${label} \u7684\u89D2\u8272 ${step.agent} \u662F\u793A\u4F8B\u5360\u4F4D\u7B26\u3002\u8C03\u7528 ${workflowTools.choices} \u53D6\u5F97\u5B9E\u9645\u89D2\u8272 ID\uFF0C\u6216\u8C03\u7528 ${workflowTools.role} \u521B\u5EFA\u5408\u9002\u7684\u4EFB\u52A1\u89D2\u8272\uFF0C\u518D\u7528\u8FD4\u56DE\u7684 ID \u66F4\u65B0\u8349\u7A3F\u3002`);
      }
      throw new Error(`${label}\uFF1A${result?.error ?? `\u627E\u4E0D\u5230\u89D2\u8272 ${step.agent}`}\u3002\u8BF7\u901A\u8FC7 ${workflowTools.choices} \u6838\u5BF9\u89D2\u8272 ID\u3002`);
    });
  }
  async function catalog() {
    const providers = await Promise.all(management.listWorkflowProviders().map(async (provider) => ({
      ...provider,
      loginRequired: await auth.issue(provider.id)
    })));
    return { roles: await management.listWorkflowRoles(), providers };
  }
  const reporter = createWorkflowReporter(ctx.agents);
  const engine = createWorkflowEngine({
    reportProgress: reporter.record,
    directory: join(home, "aceflow", "runs"),
    async prepare({ definition, sessionId }) {
      const nodes = await resolveWorkflowRoles(definition);
      const missing = nodes.find(({ step }) => !step.route);
      const inherited = missing && await resolveInheritedWorkflowModel(ctx, sessionId).catch((error) => {
        throw new Error(`${missing.label}\uFF1A${error instanceof Error ? error.message : String(error)}`);
      });
      const validations = /* @__PURE__ */ new Map();
      return Object.fromEntries(await Promise.all(nodes.map(async ({ label, step, role }) => {
        const route = step.route ?? inherited;
        const key = JSON.stringify(route);
        let validation = validations.get(key);
        if (!validation) {
          validation = validateRoute(route);
          validations.set(key, validation);
        }
        try {
          await validation;
        } catch (error) {
          throw new Error(`${label}\uFF1A${error instanceof Error ? error.message : String(error)}`);
        }
        step.agent = role.id;
        step.route = { ...route };
        return [role.id, role];
      })));
    },
    executeStep: nativeExecutor
  });
  const workflows = createWorkflowHost(
    engine,
    (id, signal) => resolveNativeWorkspace(ctx, id, signal),
    assertMainSession,
    (id, signal) => disableNativeTeamForWorkflow(ctx, id, signal),
    catalog,
    management.listWorkflowModels
  );
  const workflowLibrary = createWorkflowLibrary(engine, assertMainSession, join(home, "aceflow"), {
    list: management.listWorkflowRoles,
    create: management.createWorkflowRole
  });
  const opc = createOpcService(ctx, join(home, "aceflow", "opc"), {
    getRole: management.getRole,
    validateRoute,
    trackActivity: activity.track,
    runChild
  });
  ctx.effect(() => () => {
    workflows.dispose();
    activity.dispose();
    reporter.dispose();
    return Promise.all([engine.dispose(), opc.dispose()]).then(() => {
    });
  });
  const registerRoutes = (webCtx) => {
    registerLocalPage(webCtx, "/aceflow/management", management.dispatch);
    registerLocalPage(webCtx, "/aceflow/codex-login", login.dispatch);
    registerLocalPage(webCtx, "/aceflow/onboarding", onboarding.dispatch);
    registerLocalPage(webCtx, "/aceflow/workflows", workflows.dispatch);
    registerWorkflowEventStream(webCtx, "/aceflow/workflows/events", engine, opc, activity);
    registerLocalPage(webCtx, "/aceflow/library", workflowLibrary.dispatch);
    registerLocalPage(webCtx, "/aceflow/opc", opc.dispatch);
  };
  ctx.inject(["webServer", "connection"], (scope) => {
    if (typeof scope.connection.requestRejection !== "function" && typeof scope.connection.admit === "function") {
      scope.inject(["webServer", "connection", "connection.authentication"], registerRoutes);
    } else {
      registerRoutes(scope);
    }
  });
  ctx.tools.register(createOpcTool(opc, isOpc), { when: ({ agent }) => isOpc(agent) });
  ctx.tools.register({
    name: workflowTools.choices,
    description: `List LangX and ACEHarness workflow examples, saved roles, available DSH providers, and existing model-invocable role skills. Use the returned skills' exact names when creating roles. Replace the example's ${workflowRolePlaceholder} with a saved role ID from roles. Call ${workflowTools.role} and use its returned ID when no saved role fits. Pass a provider ID to refresh its models and reasoning efforts. Pass the savedRunId attached from the workflow library to inspect its source and execution definition.`,
    parameters: { type: "object", additionalProperties: false, properties: { provider: { type: "string" }, savedRunId: { type: "string" } } },
    output,
    async execute({ provider, savedRunId }, { agent, signal }) {
      const sessionId = agent?.session.header.id ?? "";
      assertMainSession(sessionId);
      if (provider) return JSON.stringify({ provider, models: await management.listWorkflowModels(provider) });
      if (savedRunId) {
        const { id, source, sourceLanguage, compiledSource } = await workflowLibrary.getStaged(sessionId, savedRunId);
        return JSON.stringify({ id, source, sourceLanguage, compiledSource });
      }
      const [templates, available, currentModel, skills] = await Promise.all([
        workflows.dispatch("templates", void 0, signal),
        catalog(),
        resolveInheritedWorkflowModel(ctx, sessionId).catch(() => void 0),
        management.listRoleSkills(sessionId, signal)
      ]);
      return JSON.stringify({ templates, ...available, currentModel, skills });
    }
  });
  ctx.tools.register({
    name: workflowTools.role,
    description: `Create and save an ACEHarness role from this conversation. Pick an avatar from the shared gallery (sprite:group1:0 through sprite:group1:99). For optional skills, first call ${workflowTools.choices} and use only existing names from its skills catalog. Describe role expertise in the role description or prompt. Use the returned role ID for task assignments.`,
    parameters: {
      type: "object",
      required: ["config"],
      additionalProperties: false,
      properties: { config: {
        type: "object",
        additionalProperties: false,
        required: ["name", "avatar"],
        properties: {
          name: { type: "string" },
          description: { type: "string" },
          category: { type: "string" },
          systemPrompt: { type: "string" },
          avatar: { type: "string", pattern: "^sprite:group1:(?:0|[1-9][0-9]?)$", description: "Choose a distinct gallery avatar suited to the role. Examples: sprite:group1:50 (developer), 51 (product manager), 52 (designer), 53 (tester), 55 (analyst), 66 (researcher), 73 (project manager), 75 (editor)." },
          skills: { type: "array", items: { type: "string" }, description: "Optional exact names from the DSH skills catalog. Omit this field when no existing skill applies." }
        }
      } }
    },
    output,
    async execute({ config }, { agent, signal }) {
      const sessionId = agent?.session.header.id ?? "";
      assertMainSession(sessionId);
      signal.throwIfAborted();
      if (!config) throw new Error("\u8BF7\u63D0\u4F9B\u89D2\u8272\u914D\u7F6E");
      const { id, name: name2, avatar, skills } = await management.createWorkflowRole(config, sessionId, signal);
      return JSON.stringify({ id, name: name2, avatar, skills: skills ?? [] });
    }
  });
  ctx.tools.register({
    name: workflowTools.draft,
    description: [
      "Submit a workflow for preview and launch confirmation. Author a new workflow in the langx field using the LangX workflow profile. Pass exactly one of langx, source (an existing ACEHarness YAML definition), or savedRunId (a workflow attached by the user).",
      "The host compiles LangX to an executable ACEHarness state machine. The LangX source describes independently reviewable tasks, artifacts, handoffs, evidence, and transitions. Give each task a saved role, scope, deliverable, and observable acceptance criteria.",
      "For LangX use routes to override the execution model of individual tasks by stateId and stepId. Tasks without an override inherit the current session model. Model configuration stays outside the authored source.",
      `Call ${workflowTools.choices} to check roles, providers, models and efforts. Use the actual role IDs from the catalog or ${workflowTools.role}. Replace example role placeholders before submitting. If review returns written feedback, apply it to the next draft and ask for fresh confirmation through this tool.`
    ].join(" "),
    parameters: {
      type: "object",
      properties: {
        langx: { type: "string", description: "Original LangX Markdown document for a new workflow." },
        source: { type: "string", description: "An existing ACEHarness YAML definition." },
        savedRunId: { type: "string" },
        task: { type: "string" },
        routes: { type: "array", description: "Optional model overrides for LangX tasks.", items: {
          type: "object",
          required: ["stateId", "stepId", "provider", "model"],
          additionalProperties: false,
          properties: {
            stateId: { type: "string" },
            stepId: { type: "string" },
            provider: { type: "string" },
            model: { type: "string" },
            reasoningEffort: { type: "string" }
          }
        } }
      },
      additionalProperties: false
    },
    output: draftOutput,
    async execute({ source, langx, savedRunId, task, routes }, { agent, signal, callId }) {
      const sessionId = agent?.session.header.id;
      if (!sessionId) throw new Error("\u8BF7\u4ECE DSH \u4F1A\u8BDD\u521B\u5EFA\u5DE5\u4F5C\u6D41\u8349\u7A3F");
      if ([langx, source, savedRunId].filter(Boolean).length !== 1) throw new Error("\u8BF7\u9009\u62E9\u4E00\u4EFD LangX\u3001YAML \u6216\u5DF2\u4FDD\u5B58\u7684\u5DE5\u4F5C\u6D41");
      if ((langx?.length ?? 0) > 15e4 || (source?.length ?? 0) > 15e4 || (task?.length ?? 0) > 4e3) {
        throw new Error("\u5DE5\u4F5C\u6D41\u8349\u7A3F\u6216\u4EFB\u52A1\u76EE\u6807\u8FC7\u957F");
      }
      if (routes !== void 0 && !langx) throw new Error("\u8BF7\u5728\u63D0\u4EA4 LangX \u8349\u7A3F\u65F6\u63D0\u4F9B\u8282\u70B9\u6A21\u578B\u5206\u914D");
      const saved = savedRunId ? await workflowLibrary.getStaged(sessionId, savedRunId) : void 0;
      const langxSource = langx || (saved?.sourceLanguage === "langx" ? saved.source : void 0);
      const yaml = langx ? compileLangxWorkflow(langx) : source || (saved?.compiledSource ?? saved?.source);
      const newCoordinatorDraft = isCoordinator(agent) && !savedRunId;
      let feedback;
      let requestedChanges = false;
      const run = await workflows.reviewAndStart({
        sessionId,
        callId,
        source: yaml,
        langxSource,
        routes,
        objective: task,
        signal,
        requireExplicitRoutes: newCoordinatorDraft && !langx,
        requireTasklistPlan: Boolean(langx) || newCoordinatorDraft,
        async ask(id, workflow, approvalSignal) {
          const approve = "\u542F\u52A8\u5DE5\u4F5C\u6D41";
          const reject = "\u7EE7\u7EED\u8BA8\u8BBA";
          try {
            const result = await ctx.userQuestions.ask({ agent, signal: approvalSignal, questions: [{
              id,
              question: `\u5BA1\u9605 ${workflow.definition.id}\uFF1A\u89D2\u8272\u3001\u6A21\u578B\u6216\u6267\u884C\u987A\u5E8F\u9700\u8981\u8C03\u6574\u5417\uFF1F`,
              detail: reviewMarkdown(workflow),
              options: [{ label: approve, description: "\u786E\u8BA4\u5F53\u524D\u5206\u914D\uFF0C\u5E76\u6309\u4F9D\u8D56\u542F\u52A8\u5B50 Agent" }, { label: reject }],
              intent: { kind: "plan-review", approve }
            }] });
            const [answer] = result.answers;
            if (result.answers.length !== 1 || answer?.id !== id || answer.selected.length !== 1) throw new Error("\u5DE5\u4F5C\u6D41\u786E\u8BA4\u4FE1\u606F\u4E0D\u5B8C\u6574\uFF0C\u672A\u542F\u52A8\u3002\u8BF7\u91CD\u65B0\u63D0\u4EA4\u8349\u7A3F\u5BA1\u9605\u3002");
            if (answer.selected[0] === reject) {
              requestedChanges = true;
              if (answer.custom?.trim()) feedback = answer.custom;
              return null;
            }
            if (answer.selected[0] !== approve) throw new Error("\u672A\u8BC6\u522B\u5DE5\u4F5C\u6D41\u5BA1\u6279\u9009\u9879\uFF0C\u672A\u542F\u52A8\u3002\u8BF7\u91CD\u65B0\u63D0\u4EA4\u8349\u7A3F\u5BA1\u9605\u3002");
            if (answer.custom === void 0 || answer.custom === "") return 0;
            const revision = /^revision:(0|[1-9]\d*)$/u.exec(answer.custom);
            if (!revision || !Number.isSafeInteger(Number(revision[1]))) throw new Error("\u5DE5\u4F5C\u6D41\u786E\u8BA4\u7248\u672C\u65E0\u6548\uFF0C\u672A\u542F\u52A8\u3002\u8BF7\u91CD\u65B0\u63D0\u4EA4\u8349\u7A3F\u5BA1\u9605\u3002");
            return Number(revision[1]);
          } catch (error) {
            if (error?.code === "ASK_CANCELLED") return null;
            throw error;
          }
        }
      });
      if (run) return { text: `\u5DE5\u4F5C\u6D41 ${run.definition.id} \u5DF2\u542F\u52A8\u3002\u8FD0\u884C ID\uFF1A${run.id}`, runId: run.id };
      if (feedback !== void 0) return {
        text: `\u7528\u6237\u63D0\u4EA4\u4E86\u4FEE\u6539\u610F\u89C1\uFF0C\u8349\u7A3F\u5C1A\u672A\u542F\u52A8\u3002\u4E0B\u4E00\u5757\u6587\u672C\u662F\u610F\u89C1\u539F\u6587\u3002\u6309\u610F\u89C1\u4FEE\u6539\u521A\u624D\u7684\u8349\u7A3F\uFF0C\u5728\u5F53\u524D\u56DE\u5408\u7528 ${workflowTools.draft} \u63D0\u4EA4\u4FEE\u8BA2\u7248\u5E76\u7B49\u5F85\u7528\u6237\u786E\u8BA4\u3002`,
        feedback
      };
      if (!requestedChanges) return { text: "\u5DE5\u4F5C\u6D41\u5BA1\u9605\u5DF2\u53D6\u6D88\uFF0C\u672A\u542F\u52A8\u3002\u8BF7\u7B49\u5F85\u7528\u6237\u4E0B\u4E00\u6B65\u6307\u793A\u3002" };
      return { text: "\u7528\u6237\u9009\u62E9\u7EE7\u7EED\u8C03\u6574\u5DE5\u4F5C\u6D41\u3002\u6536\u5230\u5177\u4F53\u7684\u4FEE\u6539\u610F\u89C1\u540E\u91CD\u65B0\u63D0\u4EA4\u8349\u7A3F\u3002" };
    }
  });
  ctx.tools.register({
    name: workflowTools.status,
    description: "Read ACEHarness workflow progress in the current DSH conversation and summarize it for the user.",
    parameters: { type: "object", additionalProperties: false, properties: { runId: { type: "string" } } },
    output,
    async execute({ runId }, { agent }) {
      if (!agent?.session.header.id) throw new Error("\u8BF7\u4ECE DSH \u4F1A\u8BDD\u67E5\u770B\u8FDB\u5EA6");
      const sessionId = agent.session.header.id;
      const runs = runId ? [await engine.get(runId, sessionId)] : await workflows.list(sessionId);
      return JSON.stringify(runs.slice(0, 5).map(({ id, definition, status, currentState, visits, approval, error, blockers }) => ({
        id,
        workflow: definition.id,
        status,
        currentState,
        approval,
        error,
        blockers,
        steps: visits.flatMap(({ stateId, attempts }) => attempts.map(({ stepId, wave, status: status2, sessionId: sessionId2, output: output2, error: error2, verdict }) => ({
          stateId,
          stepId,
          wave,
          status: status2,
          sessionId: sessionId2,
          output: output2?.slice(0, 2e3),
          error: error2,
          verdict
        }))).slice(-20)
      })));
    }
  });
  ctx.tools.register({
    name: workflowTools.blockers,
    description: "Read, record or resolve actual blockers for an existing workflow run in this conversation. Include observed evidence and impact in summary, and stateId or stepId when known. Resolve by blockerId and preserve the reason and verification in resolution.",
    parameters: { type: "object", required: ["runId", "action"], additionalProperties: false, properties: {
      runId: { type: "string" },
      action: { type: "string", enum: ["list", "record", "resolve"] },
      summary: { type: "string" },
      stateId: { type: "string" },
      stepId: { type: "string" },
      blockerId: { type: "string" },
      resolution: { type: "string" }
    } },
    output,
    async execute({ runId, action, summary, stateId, stepId, blockerId, resolution }, { agent, signal }) {
      const sessionId = agent?.session.header.id ?? "";
      assertMainSession(sessionId);
      const id = toolText(runId, "\u5DE5\u4F5C\u6D41\u8FD0\u884C ID");
      if (action === "list") return JSON.stringify((await engine.get(id, sessionId)).blockers ?? []);
      if (action === "record") return JSON.stringify(await engine.updateBlockers(id, sessionId, {
        action,
        summary: toolText(summary, "\u963B\u585E\u53CA\u5176\u5F71\u54CD"),
        stateId: stateId === void 0 ? void 0 : toolText(stateId, "\u72B6\u6001 ID"),
        stepId: stepId === void 0 ? void 0 : toolText(stepId, "\u8282\u70B9 ID")
      }, signal));
      if (action === "resolve") return JSON.stringify(await engine.updateBlockers(id, sessionId, {
        action,
        blockerId: toolText(blockerId, "\u963B\u585E ID"),
        resolution: toolText(resolution, "\u89E3\u51B3\u8BF4\u660E")
      }, signal));
      throw new Error("\u672A\u77E5\u7684\u963B\u585E\u64CD\u4F5C");
    }
  }, { when: ({ agent }) => isCoordinator(agent) });
}
export {
  apply,
  inject,
  name
};
