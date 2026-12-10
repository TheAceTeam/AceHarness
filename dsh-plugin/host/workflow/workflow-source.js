import { isDeepStrictEqual } from "node:util";
import { isSeq, parseDocument, stringify } from "yaml";
import { compileLangxWorkflow } from "./langx-workflow.js";
import { assertWorkflowTaskDetails, compileWorkflow } from "./workflow-dsl.js";
function symbol(id, type, clauses = []) {
  return `<!-- ${id} <: ${type}${clauses.length ? ` & ${clauses.join(" & ")}` : ""} -->`;
}
function block(id, type, title, body = "", clauses = []) {
  return `${symbol(id, type, clauses)}
## ${title || id}${body ? `

${body}` : ""}`;
}
function textBlock(value) {
  const [title, ...body] = value.trim().split(/\n\s*\n/u);
  return { title: title || value.trim(), body: body.join("\n\n") };
}
function renderLangxWorkflow(definition) {
  assertWorkflowTaskDetails(definition);
  const states = Object.values(definition.states);
  const stateTarget = (id) => {
    const target = definition.states[id];
    if (target?.kind !== "final") return target.id;
    return target.final === "success" ? "Accept" : "Reject";
  };
  const parts = [`---
format: langx.fsm
version: 1
id: ${definition.id}
initial: ${definition.initial}
maxTransitions: ${definition.maxTransitions}
---`];
  const agents = [...new Set(states.flatMap((state) => state.steps.map((step) => step.agent)))];
  const taskIds = states.flatMap((state) => state.steps.map((step) => step.id));
  if (new Set(taskIds).size !== taskIds.length) throw new Error("\u8DE8\u72B6\u6001\u91CD\u590D\u4F7F\u7528\u7684\u4EFB\u52A1\u6807\u8BC6\u6682\u4E0D\u80FD\u8F6C\u6362\u4E3A LangX");
  if (states.some((state) => state.kind === "steps" && state.steps.some((step) => step.route))) {
    throw new Error("\u5E26\u6709\u6A21\u578B\u8DEF\u7531\u7684 YAML \u6682\u4E0D\u80FD\u8F6C\u6362\u4E3A LangX");
  }
  const agentIds = new Map(agents.map((roleId, index) => [roleId, `agent-${index + 1}`]));
  agents.forEach((roleId, index) => {
    parts.push(block(`agent-${index + 1}`, "Agent", `Agent ${index + 1}`, roleId));
  });
  for (const [index, lock] of (definition.designLocks ?? []).entries()) {
    const { title, body } = textBlock(lock);
    parts.push(block(`design-lock-${index + 1}`, "Constraint", title, body));
  }
  for (const state of states) {
    if (state.kind === "final") continue;
    const on = Object.entries(state.on);
    if (state.kind === "approval") {
      const { title, body } = textBlock(state.approval ?? state.id);
      parts.push(block(state.id, "Decision", title, body, on.map(([event, target]) => `On<${event}, ${stateTarget(target)}>`)));
      continue;
    }
    parts.push(block(state.id, "Region", state.id));
    const verdict = state.steps.at(-1);
    if (!verdict || verdict.output !== "verdict") throw new Error(`YAML \u72B6\u6001 ${state.id} \u7F3A\u5C11\u88C1\u51B3\u4EFB\u52A1\uFF0C\u4E0D\u80FD\u8F6C\u6362\u4E3A LangX`);
    const evidenceId = `evidence-${state.id}`;
    const reasonId = `reason-${state.id}`;
    parts.push(block(evidenceId, "Evidence", verdict.deliverable ?? `${state.id} evidence`));
    if (state.on.fail) parts.push(block(reasonId, "Reason", `${state.id} failure reason`));
    for (const [stepIndex, step] of state.steps.entries()) {
      const isVerdict = stepIndex === state.steps.length - 1;
      const symbolId = step.id;
      const { title, body } = textBlock(step.task);
      const clauses = [
        `In<${state.id}>`,
        `Uses<${agentIds.get(step.agent)}>`,
        ...isVerdict ? [] : [`Produces<artifact-${state.id}-${step.id}>`],
        ...isVerdict ? [`Produces<${evidenceId}>`] : [],
        ...step.dependsOn.map((dependency) => `DependsOn<${dependency}>`),
        ...isVerdict ? on.map(([event, target]) => `On<${event === "pass" ? "Ok" : event === "conditional_pass" ? "Warn" : "Fail"}<${evidenceId}${event === "fail" ? `, ${reasonId}` : ""}>, ${stateTarget(target)}>`) : []
      ];
      parts.push(block(symbolId, isVerdict ? "Check" : "Task", title, body, clauses));
      if (!isVerdict) {
        const deliverableId = `artifact-${state.id}-${step.id}`;
        parts.push(`### Scope

${step.scope}`);
        parts.push(`### Acceptance

${step.acceptance}`);
        parts.push(block(deliverableId, "Artifact", step.deliverable ?? step.id));
      } else {
        parts.push(`### Scope

${step.scope}`);
        parts.push(`### Acceptance

${step.acceptance}`);
      }
    }
  }
  const source = parts.join("\n\n");
  const compiled = compileWorkflow(compileLangxWorkflow(source), { requireTasklistPlan: true });
  if (!isDeepStrictEqual(JSON.parse(JSON.stringify(compiled)), JSON.parse(JSON.stringify(definition)))) {
    throw new Error("\u8FD9\u4EFD YAML \u542B\u6709 LangX \u4E0D\u80FD\u65E0\u635F\u5F80\u8FD4\u7684\u5DE5\u4F5C\u6D41\u7ED3\u6784");
  }
  return source;
}
function serializeWorkflowDefinition({ id, initial, maxTransitions, states, designLocks, deliverables }) {
  return stringify({
    version: 1,
    id,
    initial,
    limits: { maxTransitions },
    ...designLocks?.length ? { designLocks } : {},
    ...deliverables?.length ? { deliverables } : {},
    states: Object.fromEntries(Object.values(states).map((state) => {
      if (state.kind === "final") return [state.id, { final: state.final }];
      if (state.kind === "approval") return [state.id, { approval: state.approval, on: state.on }];
      const steps = state.steps.map(({ id: id2, agent, task, scope, deliverable, acceptance, route, dependsOn, output }) => ({
        id: id2,
        agent,
        task,
        scope,
        deliverable,
        acceptance,
        route,
        dependsOn,
        output
      }));
      return [state.id, { steps, on: state.on }];
    }))
  }, { lineWidth: 0, aliasDuplicateObjects: false });
}
function workflowPreviewSource(source, definition) {
  const expected = JSON.parse(JSON.stringify(definition));
  const matches = (candidate) => isDeepStrictEqual(JSON.parse(JSON.stringify(candidate)), expected);
  try {
    const original = compileWorkflow(source);
    if (matches(original)) return source;
    const document = parseDocument(source);
    const updateAssignment = (path, steps) => {
      const id = document.getIn([...path, "id"]);
      const step = typeof id === "string" ? steps.get(id.trim()) : void 0;
      if (!step) return;
      if (document.getIn([...path, "agent"]) !== step.agent) document.setIn([...path, "agent"], step.agent);
      if (!step.route) {
        document.deleteIn([...path, "route"]);
        return;
      }
      const { provider, model, reasoningEffort } = step.route;
      const routePath = [...path, "route"];
      for (const [key, value] of Object.entries({ provider, model, reasoningEffort })) {
        const field = [...routePath, key];
        if (value === void 0) document.deleteIn(field);
        else if (document.getIn(field) !== value) document.setIn(field, value);
      }
    };
    for (const state of Object.values(definition.states)) {
      const path = ["states", state.id, "steps"];
      const entries = document.getIn(path, true);
      if (!isSeq(entries)) continue;
      const steps = new Map(state.steps.map((step) => [step.id, step]));
      for (const [index] of entries.items.entries()) {
        const entryPath = [...path, index];
        const branchesPath = [...entryPath, "parallel", "branches"];
        const branches = document.getIn(branchesPath, true);
        if (isSeq(branches)) {
          for (const [branch] of branches.items.entries()) updateAssignment([...branchesPath, branch], steps);
        } else updateAssignment(entryPath, steps);
      }
    }
    const updated = document.toString({ lineWidth: 0 });
    if (matches(compileWorkflow(updated))) return updated;
  } catch {
  }
  return serializeWorkflowDefinition(definition);
}
function describeWorkflowSource(source, definition, langxSource) {
  const yaml = workflowPreviewSource(source, definition);
  let canonicalLangxSource;
  if (langxSource === void 0) {
    try {
      canonicalLangxSource = renderLangxWorkflow(compileWorkflow(yaml, { requireTasklistPlan: true }));
    } catch {
    }
  }
  return langxSource === void 0 ? { source: yaml, sourceLanguage: "yaml", ...canonicalLangxSource ? { canonicalLangxSource } : {} } : { source: langxSource, sourceLanguage: "langx", compiledSource: yaml };
}
export {
  describeWorkflowSource,
  renderLangxWorkflow,
  serializeWorkflowDefinition,
  workflowPreviewSource
};
