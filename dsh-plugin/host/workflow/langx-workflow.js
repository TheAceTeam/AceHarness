import { stringify } from "yaml";
import { langxError, parseLangxMarkdown } from "./langx-markdown.js";
import { assertWorkflowTaskDetails, compileWorkflow } from "./workflow-dsl.js";
import { langxWorkflowExample, langxWorkflowGuide } from "./langx-workflow-guide.js";
const verdictEvents = ["pass", "conditional_pass", "fail"];
const decisionEvents = ["approved", "rejected"];
const executionClauses = /* @__PURE__ */ new Set(["In", "Uses", "Consumes", "Produces", "Verifies", "DependsOn", "On"]);
const inputs = /* @__PURE__ */ new Set(["Artifact", "Evidence", "Input", "Criteria", "Requirement", "Context", "Constraint", "Design"]);
const outputs = /* @__PURE__ */ new Set(["Artifact", "Evidence"]);
function slug(id) {
  return id.toLowerCase().replaceAll("_", "-");
}
function blockText(symbol) {
  return symbol.body ? `${symbol.heading}

${symbol.body}` : symbol.heading;
}
function singleSymbol(term, owner) {
  if (term.args.length) langxError(owner.line, `${term.name} \u5E94\u5F15\u7528\u4E00\u4E2A\u7B26\u53F7`);
  return term.name;
}
function refs(symbol, clause) {
  return [...new Set(symbol.clauses.filter((term) => term.name === clause).map(({ args }) => {
    if (args.length !== 1) langxError(symbol.line, `${clause} \u9700\u8981\u4E00\u4E2A\u7B26\u53F7\u53C2\u6570`);
    return singleSymbol(args[0], symbol);
  }))];
}
function verdictEvent(condition, owner, produced, resolve) {
  const event = condition.name === "Ok" ? "pass" : condition.name === "Warn" ? "conditional_pass" : condition.name === "Fail" ? "fail" : void 0;
  if (!event || condition.args.length < 1 || condition.args.length > (event === "fail" ? 2 : 1)) {
    langxError(owner.line, "\u88C1\u51B3\u4F7F\u7528 Ok<Evidence>\u3001Warn<Evidence> \u548C Fail<Evidence, Reason>");
  }
  const report = singleSymbol(condition.args[0], owner);
  if (!produced.includes(report)) langxError(owner.line, `${report} \u9700\u8981\u7531\u6B64\u88C1\u51B3\u8282\u70B9\u901A\u8FC7 Produces \u58F0\u660E`);
  if (condition.args.length === 2) resolve(singleSymbol(condition.args[1], owner), owner, "Reason");
  return event;
}
function compileLangxWorkflow(source) {
  const { metadata, symbols } = parseLangxMarkdown(source);
  if (metadata.format !== "langx.fsm" || metadata.version !== 1) {
    langxError(1, "\u9700\u8981 format: langx.fsm \u548C version: 1");
  }
  for (const key of Object.keys(metadata)) {
    if (!["format", "version", "id", "initial", "maxTransitions", "title"].includes(key)) langxError(1, `\u672A\u77E5\u5B57\u6BB5 ${key}`);
  }
  if (typeof metadata.id !== "string" || !/^[a-z][a-z0-9-]*$/.test(metadata.id)) langxError(1, "id \u987B\u4E3A\u5C0F\u5199\u8FDE\u5B57\u7B26\u6807\u8BC6");
  if (typeof metadata.initial !== "string") langxError(1, "initial \u987B\u5F15\u7528\u5165\u53E3 Region \u6216 Decision");
  if (typeof metadata.maxTransitions !== "number" || !Number.isSafeInteger(metadata.maxTransitions) || metadata.maxTransitions < 1) {
    langxError(1, "maxTransitions \u987B\u4E3A\u6B63\u6574\u6570");
  }
  const resolve = (id, owner, kind) => {
    const found = symbols.get(id);
    if (!found) langxError(owner.line, `${owner.id} \u5F15\u7528\u4E86\u672A\u58F0\u660E\u7684\u7B26\u53F7 ${id}`);
    if (kind && found.kind !== kind) langxError(owner.line, `${id} \u987B\u4E3A ${kind}`);
    return found;
  };
  const stateKinds = /* @__PURE__ */ new Set(["Region", "Decision", "Accept", "Reject"]);
  const stateSymbols = [...symbols.values()].filter((node) => stateKinds.has(node.kind));
  const initials = symbols.get(metadata.initial);
  if (initials?.kind !== "Region" && initials?.kind !== "Decision") langxError(1, "initial \u987B\u5F15\u7528\u5DF2\u58F0\u660E\u7684 Region \u6216 Decision");
  const initial = slug(initials.id);
  const transitions = /* @__PURE__ */ new Map();
  const builtInFinals = /* @__PURE__ */ new Set();
  function readTransitions(owner, events, produced = []) {
    const branches = /* @__PURE__ */ new Map();
    for (const term of owner.clauses.filter(({ name }) => name === "On")) {
      if (term.args.length !== 2) langxError(owner.line, "On \u9700\u8981\u6761\u4EF6\u548C\u76EE\u6807\u4E24\u4E2A\u53C2\u6570");
      const event = owner.kind === "Decision" ? singleSymbol(term.args[0], owner) : verdictEvent(term.args[0], owner, produced, resolve);
      if (!events.includes(event) || branches.has(event)) langxError(owner.line, `\u8F6C\u6362\u6761\u4EF6 ${event} \u65E0\u6548\u6216\u91CD\u590D`);
      const target = singleSymbol(term.args[1], owner);
      if (target === "Accept" || target === "Reject") builtInFinals.add(target);
      else if (!stateKinds.has(resolve(target, owner).kind)) langxError(owner.line, `${target} \u9700\u8981\u662F\u9636\u6BB5\u3001\u5BA1\u6279\u6216\u7EC8\u6001`);
      branches.set(event, slug(target));
    }
    const missing = events.filter((event) => !branches.has(event));
    if (missing.length) langxError(owner.line, `\u7F3A\u5C11\u8F6C\u6362 ${missing.join("\u3001")}`);
    return Object.fromEntries(branches);
  }
  const producers = /* @__PURE__ */ new Map();
  const taskNodes = [...symbols.values()].filter(({ kind }) => kind === "Task" || kind === "Check");
  const regionOf = /* @__PURE__ */ new Map();
  const roleOf = /* @__PURE__ */ new Map();
  for (const node of symbols.values()) {
    const unknown = node.clauses.find(({ name }) => node.kind === "Decision" ? name !== "On" : node.kind !== "Task" && node.kind !== "Check" || !executionClauses.has(name));
    if (unknown) langxError(node.line, `${node.kind} \u5757\u4E0D\u652F\u6301 ${unknown.name}`);
  }
  for (const task of taskNodes) {
    const regions = refs(task, "In");
    if (regions.length !== 1) langxError(task.line, "\u6BCF\u4E2A\u4EFB\u52A1\u9700\u8981\u4E00\u4E2A In<Region>");
    regionOf.set(task.id, resolve(regions[0], task, "Region"));
    const agents = refs(task, "Uses");
    if (agents.length !== 1) langxError(task.line, "\u6BCF\u4E2A\u4EFB\u52A1\u9700\u8981\u4E00\u4E2A Uses<Agent>");
    const agent = resolve(agents[0], task, "Agent");
    if (!agent.body || /\s/.test(agent.body)) langxError(agent.line, "Agent \u6807\u9898\u4E0B\u586B\u5199\u5DF2\u4FDD\u5B58\u7684\u89D2\u8272 ID");
    roleOf.set(task.id, agent.body);
    const produced = refs(task, "Produces");
    if (!produced.length) langxError(task.line, "\u6BCF\u4E2A\u4EFB\u52A1\u9700\u8981\u58F0\u660E Produces<Artifact> \u6216 Produces<Evidence>");
    if (produced.filter((id) => resolve(id, task).kind === "Artifact").length > 1) {
      langxError(task.line, "\u4E00\u4E2A\u4EFB\u52A1\u5BF9\u5E94\u4E00\u9879\u72EC\u7ACB\u4EA4\u4ED8\u7269\u3002\u5C06\u914D\u5957\u6587\u4EF6\u4E0E\u9A8C\u6536\u8BC1\u636E\u5199\u5728\u540C\u4E00\u4EA4\u4ED8\u7269\u4E2D");
    }
    for (const id of produced) {
      const output = resolve(id, task);
      if (!outputs.has(output.kind)) langxError(task.line, `${id} \u987B\u4E3A Artifact \u6216 Evidence`);
      const producer = producers.get(id);
      if (producer) langxError(task.line, `${id} \u5DF2\u7531 ${producer.id} \u4EA7\u51FA`);
      producers.set(id, task);
    }
  }
  const crossRegion = [];
  const deliverables = [];
  const emitted = /* @__PURE__ */ new Map();
  function addState(id, data, line) {
    if (emitted.has(id)) langxError(line, `\u72B6\u6001\u6807\u8BC6 ${id} \u91CD\u590D`);
    emitted.set(id, data);
  }
  function compileTask(task) {
    const region = regionOf.get(task.id);
    const consumed = refs(task, "Consumes").map((id) => {
      const input = resolve(id, task);
      if (!inputs.has(input.kind)) langxError(task.line, `${id} \u7684\u7C7B\u578B\u4E0D\u80FD\u7528\u4E8E Consumes`);
      if (outputs.has(input.kind) && !producers.has(id)) langxError(task.line, `${id} \u7F3A\u5C11 Produces \u58F0\u660E`);
      return input;
    });
    const verifications = refs(task, "Verifies").map((id) => {
      const target = resolve(id, task);
      if (!inputs.has(target.kind)) langxError(task.line, `${id} \u7684\u7C7B\u578B\u4E0D\u80FD\u7528\u4E8E Verifies`);
      if (outputs.has(target.kind) && !producers.has(id)) langxError(task.line, `${id} \u7F3A\u5C11 Produces \u58F0\u660E`);
      return target;
    });
    const dependencies = new Set(refs(task, "DependsOn").map((id) => {
      const dependency = resolve(id, task);
      if (!regionOf.has(id)) langxError(task.line, `${id} \u4E0D\u662F\u4EFB\u52A1\u6216\u68C0\u67E5`);
      return dependency;
    }));
    for (const symbol of [...consumed, ...verifications]) {
      const producer = producers.get(symbol.id);
      if (producer) dependencies.add(producer);
    }
    const localDependencies = [];
    for (const producer of dependencies) {
      if (producer.id === task.id) langxError(task.line, `${task.id} \u4E0D\u80FD\u4F9D\u8D56\u81EA\u8EAB`);
      if (regionOf.get(producer.id) === region) localDependencies.push(slug(producer.id));
      else crossRegion.push({ consumer: task, producer });
    }
    const produced = refs(task, "Produces").map((id) => resolve(id, task));
    const artifact = produced.find((node) => node.kind === "Artifact") ?? produced[0];
    deliverables.push({ outcome: artifact.heading, producer: `${slug(region.id)}/${slug(task.id)}` });
    const context = consumed.length ? `\u8F93\u5165\u4E0E\u524D\u5E8F\u4EA7\u7269

${consumed.map((input) => {
      const producer = producers.get(input.id);
      const source2 = producer && `${slug(regionOf.get(producer.id).id)}/${slug(producer.id)}`;
      return source2 ? `${blockText(input)}

\u4EA7\u51FA\u8282\u70B9 ${source2}` : blockText(input);
    }).join("\n\n")}` : "";
    return {
      id: slug(task.id),
      agent: roleOf.get(task.id),
      task: [blockText(task), context].filter(Boolean).join("\n\n"),
      scope: task.scope,
      deliverable: produced.map(blockText).join("\n\n"),
      acceptance: [task.acceptance, ...verifications.map(blockText)].filter(Boolean).join("\n\n"),
      dependsOn: localDependencies
    };
  }
  for (const state of stateSymbols) {
    const id = slug(state.id);
    if (state.kind === "Accept" || state.kind === "Reject") {
      addState(id, { final: state.kind === "Accept" ? "success" : "failure" }, state.line);
      continue;
    }
    if (state.kind === "Decision") {
      const on2 = readTransitions(state, decisionEvents);
      transitions.set(id, on2);
      addState(id, { approval: blockText(state), on: on2 }, state.line);
      continue;
    }
    const tasks = taskNodes.filter((task) => regionOf.get(task.id) === state);
    const verdicts = tasks.filter((task) => task.clauses.some(({ name }) => name === "On"));
    if (verdicts.length !== 1 || verdicts[0].kind !== "Check") langxError(state.line, "\u6BCF\u4E2A Region \u9700\u8981\u4E00\u4E2A\u5E26\u6709 On \u8F6C\u6362\u7684\u6700\u7EC8 Check");
    const verdict = verdicts[0];
    const stepIds = /* @__PURE__ */ new Set();
    const steps = [...tasks.filter((task) => task !== verdict), verdict].map((task) => {
      const step = compileTask(task);
      if (stepIds.has(step.id)) langxError(task.line, `\u4EFB\u52A1\u6807\u8BC6 ${step.id} \u91CD\u590D`);
      stepIds.add(step.id);
      return task === verdict ? { ...step, output: "verdict" } : step;
    });
    const on = readTransitions(verdict, verdictEvents, refs(verdict, "Produces"));
    transitions.set(id, on);
    addState(id, { steps, on }, state.line);
  }
  for (const terminal of builtInFinals) addState(slug(terminal), { final: terminal === "Accept" ? "success" : "failure" });
  const reachableWithout = /* @__PURE__ */ new Map();
  for (const { consumer, producer } of crossRegion) {
    const prerequisite = slug(regionOf.get(producer.id).id);
    const destination = slug(regionOf.get(consumer.id).id);
    let reachable = reachableWithout.get(prerequisite);
    if (!reachable) {
      reachable = new Set(initial !== prerequisite ? [initial] : []);
      for (const state of reachable) for (const target of Object.values(transitions.get(state) ?? {})) {
        if (target !== prerequisite) reachable.add(target);
      }
      reachableWithout.set(prerequisite, reachable);
    }
    if (reachable.has(destination)) langxError(consumer.line, `\u6709\u8DEF\u5F84\u8DF3\u8FC7 ${producer.id} \u7684\u524D\u7F6E\u9636\u6BB5\uFF0C${consumer.id} \u65E0\u6CD5\u4FDD\u8BC1\u83B7\u5F97\u7ED3\u679C`);
  }
  const designLocks = [...symbols.values()].filter((node) => node.kind === "Constraint").map(blockText);
  const yaml = stringify({
    version: 1,
    id: metadata.id,
    initial,
    limits: { maxTransitions: metadata.maxTransitions },
    ...designLocks.length ? { designLocks } : {},
    deliverables,
    states: Object.fromEntries(emitted)
  }, { lineWidth: 0, aliasDuplicateObjects: false });
  try {
    assertWorkflowTaskDetails(compileWorkflow(yaml, { requireTasklistPlan: true }));
  } catch (error) {
    langxError(void 0, error instanceof Error ? error.message : String(error));
  }
  return yaml;
}
export {
  compileLangxWorkflow,
  langxWorkflowExample,
  langxWorkflowGuide
};
