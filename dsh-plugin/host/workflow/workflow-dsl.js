import { parseDocument, visit } from "yaml";
import { readTasklistDeliverables } from "../tasklist.js";
const verdicts = ["pass", "conditional_pass", "fail"];
const decisions = ["approved", "rejected"];
const taskDetails = ["scope", "deliverable", "acceptance"];
const stepFields = ["id", "agent", "task", "route", ...taskDetails];
function invalid(path, message) {
  throw new Error(`${path}\uFF1A${message}`);
}
function mapping(value, path, allowed) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) invalid(path, "\u5E94\u4E3A\u6620\u5C04");
  const result = value;
  if (allowed) {
    for (const key of Object.keys(result)) {
      if (!allowed.includes(key)) invalid(`${path}.${key}`, "\u672A\u77E5\u5B57\u6BB5");
    }
  }
  return result;
}
function sequence(value, path, min = 1) {
  if (!Array.isArray(value) || value.length < min) invalid(path, `\u5E94\u4E3A\u81F3\u5C11\u5305\u542B ${min} \u9879\u7684\u5217\u8868`);
  return value;
}
function requiredText(value, path) {
  if (typeof value !== "string" || !value.trim()) invalid(path, "\u5E94\u4E3A\u975E\u7A7A\u6587\u672C");
  return value.trim();
}
function readDesignLocks(value, path) {
  return [...new Set(sequence(value, path, 0).map((lock, index) => requiredText(lock, `${path}[${index}]`)))];
}
function identifier(value, path) {
  const text = requiredText(value, path);
  if (!/^[a-z][a-z0-9-]*$/u.test(text)) invalid(path, "\u6807\u8BC6\u987B\u4EE5\u5C0F\u5199\u5B57\u6BCD\u5F00\u5934\uFF0C\u4E14\u53EA\u5305\u542B\u5C0F\u5199\u5B57\u6BCD\u3001\u6570\u5B57\u6216\u8FDE\u5B57\u7B26");
  return text;
}
function readWorkflowRoute(value, path) {
  const route = mapping(value, path, ["provider", "model", "reasoningEffort"]);
  return {
    provider: requiredText(route.provider, `${path}.provider`),
    model: requiredText(route.model, `${path}.model`),
    ...route.reasoningEffort === void 0 ? {} : { reasoningEffort: requiredText(route.reasoningEffort, `${path}.reasoningEffort`) }
  };
}
function readStep(value, path) {
  const step = mapping(value, path, [...stepFields, "dependsOn", "output"]);
  if (step.output !== void 0 && step.output !== "verdict") invalid(`${path}.output`, "\u4EC5\u652F\u6301 verdict");
  const dependsOn = step.dependsOn === void 0 ? [] : sequence(step.dependsOn, `${path}.dependsOn`, 0).map((dependency, index) => identifier(dependency, `${path}.dependsOn[${index}]`));
  if (new Set(dependsOn).size !== dependsOn.length) invalid(`${path}.dependsOn`, "\u4F9D\u8D56\u91CD\u590D");
  const result = {
    id: identifier(step.id, `${path}.id`),
    agent: requiredText(step.agent, `${path}.agent`),
    ...step.route === void 0 ? {} : { route: readWorkflowRoute(step.route, `${path}.route`) },
    task: requiredText(step.task, `${path}.task`),
    dependsOn,
    output: step.output,
    wave: 0
  };
  for (const field of taskDetails) {
    if (Object.hasOwn(step, field)) result[field] = requiredText(step[field], `${path}.${field}`);
  }
  return result;
}
function assignWaves(steps, path) {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const released = /* @__PURE__ */ new Set();
  for (const step of steps) {
    for (const dependency of step.dependsOn) {
      if (!byId.has(dependency)) invalid(`${path}.${step.id}.dependsOn`, `\u627E\u4E0D\u5230\u6B65\u9AA4 ${dependency}`);
    }
  }
  for (let wave = 1; released.size < steps.length; wave += 1) {
    const ready = steps.filter((step) => !step.wave && step.dependsOn.every((id) => released.has(id)));
    if (!ready.length) invalid(path, "\u6B65\u9AA4\u4F9D\u8D56\u5B58\u5728\u73AF");
    for (const step of ready) {
      step.wave = wave;
      released.add(step.id);
    }
  }
  const verdict = steps.at(-1);
  if (verdict?.output !== "verdict" || steps.slice(0, -1).some((step) => step.output)) {
    invalid(path, "\u53EA\u5141\u8BB8\u6700\u540E\u4E00\u4E2A\u6B65\u9AA4\u8F93\u51FA verdict");
  }
  const ancestors = new Set(verdict.dependsOn);
  for (const id of ancestors) {
    for (const dependency of byId.get(id).dependsOn) ancestors.add(dependency);
  }
  if (ancestors.size !== steps.length - 1) invalid(path, "\u88C1\u51B3\u6B65\u9AA4\u987B\u7B49\u5F85\u6240\u6709\u6267\u884C\u6B65\u9AA4");
}
function readSteps(value, path, requireTasklistPlan) {
  const entries = sequence(value, path).map((entry, index) => mapping(entry, `${path}[${index}]`));
  const dag = entries.some((entry) => Object.hasOwn(entry, "dependsOn"));
  const usesParallelGroups = entries.some((entry) => Object.hasOwn(entry, "parallel"));
  if (requireTasklistPlan && entries.length > 1 && !usesParallelGroups) {
    entries.forEach((entry, index) => {
      if (!Object.hasOwn(entry, "dependsOn")) {
        invalid(`${path}[${index}].dependsOn`, "\u8BF7\u663E\u5F0F\u586B\u5199\u5B9E\u9645\u524D\u7F6E\u4EFB\u52A1\u3002\u65E0\u524D\u7F6E\u4F9D\u8D56\u65F6\u586B\u5199 []");
      }
    });
  }
  const ids = /* @__PURE__ */ new Set();
  let previous = [];
  const steps = entries.flatMap((entry, index) => {
    const stepPath = `${path}[${index}]`;
    let segment;
    if (Object.hasOwn(entry, "parallel")) {
      if (dag) invalid(stepPath, "\u540C\u4E00\u72B6\u6001\u8BF7\u7EDF\u4E00\u4F7F\u7528 dependsOn \u6216 parallel \u5206\u7EC4");
      mapping(entry, stepPath, ["parallel"]);
      const blockPath = `${stepPath}.parallel`;
      const block = mapping(entry.parallel, blockPath, ["id", "join", "branches"]);
      const id = identifier(block.id, `${blockPath}.id`);
      if (ids.has(id)) invalid(blockPath, `\u91CD\u590D\u6807\u8BC6 ${id}`);
      ids.add(id);
      if (block.join !== "all") invalid(`${blockPath}.join`, "\u4EC5\u652F\u6301 all");
      segment = sequence(block.branches, `${blockPath}.branches`, 2).map((branch, branchIndex) => {
        const branchPath = `${blockPath}.branches[${branchIndex}]`;
        mapping(branch, branchPath, stepFields);
        return readStep(branch, branchPath);
      });
    } else {
      segment = [readStep(entry, stepPath)];
    }
    for (const step of segment) {
      if (ids.has(step.id)) invalid(stepPath, `\u91CD\u590D\u6807\u8BC6 ${step.id}`);
      ids.add(step.id);
      if (!dag) step.dependsOn = previous;
    }
    previous = segment.map((step) => step.id);
    return segment;
  });
  assignWaves(steps, path);
  return steps;
}
function readTransitions(value, path, keys) {
  const transitions = mapping(value, path, keys);
  return Object.fromEntries(keys.map((key) => [key, identifier(transitions[key], `${path}.${key}`)]));
}
function readState(value, id, path, requireTasklistPlan) {
  const source = mapping(value, path);
  if (Object.hasOwn(source, "final")) {
    mapping(source, path, ["final"]);
    if (source.final !== "success" && source.final !== "failure") invalid(`${path}.final`, "\u5E94\u4E3A success \u6216 failure");
    return { id, kind: "final", steps: [], on: {}, final: source.final };
  }
  if (Object.hasOwn(source, "approval")) {
    mapping(source, path, ["approval", "on"]);
    return {
      id,
      kind: "approval",
      steps: [],
      approval: requiredText(source.approval, `${path}.approval`),
      on: readTransitions(source.on, `${path}.on`, decisions)
    };
  }
  mapping(source, path, ["steps", "on"]);
  return {
    id,
    kind: "steps",
    steps: readSteps(source.steps, `${path}.steps`, requireTasklistPlan),
    on: readTransitions(source.on, `${path}.on`, verdicts)
  };
}
function validateGraph(states, initial) {
  const start = states.get(initial);
  if (!start || start.kind === "final") invalid("initial", "\u987B\u5F15\u7528\u5DF2\u58F0\u660E\u7684\u975E\u7EC8\u6001");
  const reverse = new Map([...states.keys()].map((id) => [id, []]));
  const canFinish = /* @__PURE__ */ new Set();
  for (const state of states.values()) {
    if (state.kind === "final") canFinish.add(state.id);
    for (const [event, target] of Object.entries(state.on)) {
      const predecessors = reverse.get(target);
      if (!predecessors) invalid(`states.${state.id}.on.${event}`, `\u627E\u4E0D\u5230\u72B6\u6001 ${target}`);
      predecessors.push(state.id);
    }
  }
  for (const id of canFinish) {
    for (const predecessor of reverse.get(id)) canFinish.add(predecessor);
  }
  const reachable = /* @__PURE__ */ new Set([initial]);
  for (const id of reachable) {
    for (const target of Object.values(states.get(id).on)) reachable.add(target);
  }
  for (const id of states.keys()) {
    if (!reachable.has(id)) invalid(`states.${id}`, "\u521D\u59CB\u72B6\u6001\u65E0\u6CD5\u5230\u8FBE\u6B64\u72B6\u6001");
    if (!canFinish.has(id)) invalid(`states.${id}`, "\u65E0\u6CD5\u5230\u8FBE\u4EFB\u4F55\u7EC8\u6001");
  }
}
function compileWorkflow(source, { requireTasklistPlan = false } = {}) {
  if (typeof source !== "string") invalid("workflow", "\u5E94\u4E3A YAML \u6587\u672C");
  const document = parseDocument(source, { version: "1.2", uniqueKeys: true, strict: true });
  const issue = document.errors[0] ?? document.warnings[0];
  if (issue) invalid("YAML", issue.message);
  visit(document, {
    Alias: () => invalid("YAML", "\u4E0D\u652F\u6301\u522B\u540D"),
    Node: (_key, node) => {
      if (node.tag && !node.tag.startsWith("tag:yaml.org,2002:")) invalid("YAML", "\u4E0D\u652F\u6301\u81EA\u5B9A\u4E49\u6807\u7B7E");
    }
  });
  const root = mapping(document.toJS({ maxAliasCount: 0 }), "workflow", ["version", "id", "initial", "limits", "states", "designLocks", "deliverables"]);
  if (root.version !== 1) invalid("version", "\u4EC5\u652F\u6301\u7248\u672C 1");
  const id = identifier(root.id, "id");
  const initial = identifier(root.initial, "initial");
  const limits = mapping(root.limits, "limits", ["maxTransitions"]);
  const { maxTransitions } = limits;
  if (typeof maxTransitions !== "number" || !Number.isSafeInteger(maxTransitions) || maxTransitions < 1) {
    invalid("limits.maxTransitions", "\u5E94\u4E3A\u6B63\u6574\u6570");
  }
  const states = new Map(Object.entries(mapping(root.states, "states")).map(([key, value]) => {
    const path = `states.${key}`;
    if (identifier(key, path) !== key) invalid(path, "\u6807\u8BC6\u4E0D\u80FD\u5305\u542B\u7A7A\u767D");
    return [key, readState(value, key, path, requireTasklistPlan)];
  }));
  validateGraph(states, initial);
  const designLocks = root.designLocks === void 0 ? void 0 : readDesignLocks(root.designLocks, "designLocks");
  const deliverables = requireTasklistPlan || root.deliverables !== void 0 ? readTasklistDeliverables(root.deliverables, new Set([...states.values()].flatMap((state) => state.steps.map((step) => `${state.id}/${step.id}`)))) : void 0;
  return {
    version: 1,
    id,
    initial,
    maxTransitions,
    states: Object.fromEntries(states),
    ...designLocks?.length ? { designLocks } : {},
    ...deliverables ? { deliverables } : {}
  };
}
function assertWorkflowTaskDetails(definition) {
  const incomplete = Object.values(definition.states).flatMap(({ id, steps }) => steps.flatMap((step) => {
    const missing = taskDetails.filter((field) => !step[field]?.trim());
    return missing.length ? [`${id}/${step.id} (${missing.join(", ")})`] : [];
  }));
  if (incomplete.length) invalid("steps", `\u8BF7\u4E3A\u6BCF\u4E2A\u8282\u70B9\u8865\u9F50\u6267\u884C\u8303\u56F4\u3001\u4EA4\u4ED8\u7269\u548C\u53EF\u9A8C\u8BC1\u7684\u9A8C\u6536\u6761\u4EF6\uFF1A${incomplete.join("\u3001")}`);
}
function parseWorkflowVerdict(output) {
  const text = output.trim();
  const blocks = [...text.matchAll(/```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```/gi)];
  const payload = blocks.at(-1)?.[1] ?? text;
  try {
    const parsed = JSON.parse(payload);
    if (parsed && typeof parsed === "object" && "verdict" in parsed) {
      const verdict = verdicts.find((key) => key === parsed.verdict);
      if (verdict) return verdict;
    }
  } catch {
  }
  throw new Error("\u88C1\u51B3\u6B65\u9AA4\u987B\u8FD4\u56DE JSON verdict\uFF0C\u503C\u4E3A pass\u3001conditional_pass \u6216 fail");
}
export {
  assertWorkflowTaskDetails,
  compileWorkflow,
  parseWorkflowVerdict,
  readDesignLocks,
  readWorkflowRoute
};
