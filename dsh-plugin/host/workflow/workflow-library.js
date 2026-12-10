import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isSeq, parseDocument } from "yaml";
import { assertWorkflowTaskDetails, compileWorkflow } from "./workflow-dsl.js";
import { compileLangxWorkflow, langxWorkflowExample } from "./langx-workflow.js";
import { parseLangxMarkdown } from "./langx-markdown.js";
import { describeWorkflowSource, serializeWorkflowDefinition } from "./workflow-source.js";
function definitionForReuse(saved) {
  const definition = structuredClone(saved);
  for (const state of Object.values(definition.states)) {
    for (const step of state.steps) delete step.route;
  }
  return definition;
}
function publicItem(entry) {
  return { id: entry.id, name: entry.name, stateCount: entry.stateCount, stepCount: entry.stepCount, savedAt: entry.savedAt };
}
function isMissingFile(error) {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}
const maxWorkflowSource = 15e4;
function workflowSource(source, sourceLanguage) {
  if (typeof source !== "string" || source.length > maxWorkflowSource) throw new Error("\u5DE5\u4F5C\u6D41\u6E90\u7801\u65E0\u6548\uFF0C\u6700\u591A 150,000 \u4E2A\u5B57\u7B26");
  if (sourceLanguage !== "langx" && sourceLanguage !== "yaml") throw new Error("\u8BF7\u9009\u62E9 LangX \u6216 YAML \u6E90\u7801");
  const yaml = sourceLanguage === "langx" ? compileLangxWorkflow(source) : source;
  const definition = compileWorkflow(yaml, { requireTasklistPlan: true });
  assertWorkflowTaskDetails(definition);
  return { yaml, definition, ...describeWorkflowSource(yaml, definition, sourceLanguage === "langx" ? source : void 0) };
}
function roleReferences(source, language, definition, knownRoles) {
  const knownIds = new Set(knownRoles.map(({ id }) => id));
  if (language === "langx") {
    const { symbols } = parseLangxMarkdown(source);
    return [...symbols.values()].filter(({ kind }) => kind === "Agent").map(({ id, body }) => ({
      roleId: body,
      sourceReference: id,
      missing: !knownIds.has(body)
    }));
  }
  return [...new Set(Object.values(definition.states).flatMap((state) => state.steps.map((step) => step.agent)))].map((roleId) => ({
    roleId,
    sourceReference: roleId,
    missing: !knownIds.has(roleId)
  }));
}
function updateYamlAgent(source, reference, roleId) {
  const document = parseDocument(source, { version: "1.2", uniqueKeys: true, strict: true });
  const definition = compileWorkflow(source, { requireTasklistPlan: true });
  let changed = false;
  for (const state of Object.values(definition.states)) {
    if (state.kind !== "steps") continue;
    const path = ["states", state.id, "steps"];
    const entries = document.getIn(path, true);
    if (!isSeq(entries)) continue;
    const updateStep = (stepPath) => {
      if (document.getIn([...stepPath, "agent"]) !== reference) return;
      document.setIn([...stepPath, "agent"], roleId);
      changed = true;
    };
    for (const [index] of entries.items.entries()) {
      const entryPath = [...path, index];
      const branchesPath = [...entryPath, "parallel", "branches"];
      const branches = document.getIn(branchesPath, true);
      if (isSeq(branches)) {
        for (const [branch] of branches.items.entries()) updateStep([...branchesPath, branch]);
      } else updateStep(entryPath);
    }
  }
  if (!changed) throw new Error(`YAML \u4E2D\u5DF2\u627E\u4E0D\u5230\u89D2\u8272\u5F15\u7528 ${reference}`);
  const updated = document.toString({ lineWidth: 0 });
  compileWorkflow(updated, { requireTasklistPlan: true });
  return updated;
}
function updateLangxAgent(source, reference, roleId) {
  const { symbols } = parseLangxMarkdown(source);
  const agent = symbols.get(reference);
  if (!agent || agent.kind !== "Agent") throw new Error(`LangX \u4E2D\u5DF2\u627E\u4E0D\u5230 Agent \u7B26\u53F7 ${reference}`);
  if (!agent.body || /\s/.test(agent.body)) throw new Error(`LangX Agent ${reference} \u6CA1\u6709\u5355\u4E00\u5DF2\u4FDD\u5B58\u89D2\u8272 ID`);
  const lines = source.split(/(?<=\n)/u);
  const lineOffsets = [];
  let offset = 0;
  for (const line of lines) {
    lineOffsets.push(offset);
    offset += line.length;
  }
  const start = lineOffsets[agent.line - 1];
  const nextLine = [...symbols.values()].filter((symbol) => symbol.line > agent.line).reduce((next, symbol) => Math.min(next, symbol.line), Number.POSITIVE_INFINITY);
  const end = Number.isFinite(nextLine) ? lineOffsets[nextLine - 1] : source.length;
  const markerEnd = source.indexOf("\n", start);
  if (markerEnd < 0 || markerEnd >= end) throw new Error(`LangX Agent ${reference} \u7F3A\u5C11\u6807\u9898`);
  const titleEnd = source.indexOf("\n", markerEnd + 1);
  if (titleEnd < 0 || titleEnd >= end) throw new Error(`LangX Agent ${reference} \u7F3A\u5C11\u89D2\u8272\u5185\u5BB9`);
  const bodyStart = titleEnd + 1;
  const body = source.slice(bodyStart, end);
  if (body.trim() !== agent.body) throw new Error(`LangX Agent ${reference} \u7684\u6E90\u7801\u5185\u5BB9\u5DF2\u6539\u53D8\uFF0C\u8BF7\u91CD\u65B0\u9884\u89C8`);
  const leading = body.match(/^\s*/u)?.[0] ?? "";
  const trailing = body.match(/\s*$/u)?.[0] ?? "";
  const updated = source.slice(0, bodyStart) + leading + roleId + trailing + source.slice(end);
  compileLangxWorkflow(updated);
  return updated;
}
function createWorkflowLibrary(engine, assertMainSession, directory, roleCatalog) {
  const file = join(directory, "library.json");
  const staged = /* @__PURE__ */ new Map();
  let queue = Promise.resolve();
  async function read() {
    let data;
    try {
      data = JSON.parse(await readFile(file, "utf8"));
    } catch (error) {
      if (isMissingFile(error)) return { version: 1, entries: [] };
      throw error;
    }
    if (data?.version !== 1 || !Array.isArray(data.entries) || data.entries.some((entry) => typeof entry?.id !== "string" || typeof entry.source !== "string" || typeof entry.digest !== "string" || entry.langxSource !== void 0 && typeof entry.langxSource !== "string")) {
      throw new Error("\u5DE5\u4F5C\u6D41\u8D44\u6599\u5E93\u683C\u5F0F\u65E0\u6548");
    }
    return data;
  }
  async function mutate(change) {
    const result = queue.then(async () => {
      const registry = await read();
      const value = await change(registry);
      await mkdir(directory, { recursive: true });
      const temporary = file + "." + randomUUID() + ".tmp";
      try {
        await writeFile(temporary, JSON.stringify(registry, null, 2) + "\n", { encoding: "utf8", mode: 384 });
        for (let retries = 0; ; retries += 1) {
          try {
            await rename(temporary, file);
            break;
          } catch (error) {
            const code = error.code;
            if (process.platform !== "win32" || retries >= 3 || code !== "EPERM" && code !== "EBUSY") throw error;
            await new Promise((resolve) => setTimeout(resolve, 20 * (retries + 1)));
          }
        }
      } catch (error) {
        await rm(temporary, { force: true }).catch(() => void 0);
        throw error;
      }
      return value;
    });
    queue = result.catch(() => void 0);
    return result;
  }
  async function getSaved(id) {
    if (!/^[\da-f-]{36}$/i.test(id)) throw new Error("\u5DE5\u4F5C\u6D41\u8D44\u6599\u5E93\u9879\u76EE\u65E0\u6548");
    const { entries } = await read();
    const entry = entries.find(({ id: savedId }) => savedId === id);
    if (!entry) throw new Error("\u627E\u4E0D\u5230\u5DF2\u624B\u52A8\u4FDD\u5B58\u7684\u5DE5\u4F5C\u6D41");
    const definition = compileWorkflow(entry.source);
    return { ...publicItem(entry), definition, digest: entry.digest, ...describeWorkflowSource(entry.source, definition, entry.langxSource) };
  }
  async function saveFromRun(id, sessionId) {
    assertMainSession(sessionId);
    const run = await engine.get(id, sessionId);
    if (!run.visits.some(({ attempts }) => attempts.length > 0)) {
      throw new Error("\u5DE5\u4F5C\u6D41\u5C1A\u672A\u6267\u884C\u4EFB\u52A1\uFF0C\u4E0D\u80FD\u4FDD\u5B58\u5230\u5DE5\u4F5C\u6D41\u5E93");
    }
    const definition = definitionForReuse(run.definition);
    const source = serializeWorkflowDefinition(definition);
    const digest = createHash("sha256").update(run.langxSource === void 0 ? source : JSON.stringify([source, run.langxSource])).digest("hex");
    return mutate(async (registry) => {
      assertMainSession(sessionId);
      const duplicate = registry.entries.find((entry2) => entry2.digest === digest);
      if (duplicate) return { item: publicItem(duplicate), duplicate: true };
      const savedAt = (/* @__PURE__ */ new Date()).toISOString();
      const entry = {
        id: randomUUID(),
        name: definition.id,
        stateCount: Object.keys(definition.states).length,
        stepCount: Object.values(definition.states).reduce((count, state) => count + state.steps.length, 0),
        savedAt,
        source,
        digest,
        ...run.langxSource === void 0 ? {} : { langxSource: run.langxSource }
      };
      registry.entries.unshift(entry);
      return { item: publicItem(entry), duplicate: false };
    });
  }
  async function dispatch(action, raw, signal) {
    const input = raw && typeof raw === "object" ? raw : {};
    if (action === "example") return { source: langxWorkflowExample, sourceLanguage: "langx" };
    if (action === "preview" || action === "create" || action === "update" || action === "bindRole" || action === "createRole") {
      const sessionId = typeof input.sessionId === "string" ? input.sessionId : "";
      if (sessionId) assertMainSession(sessionId);
      signal?.throwIfAborted();
      if (action === "createRole") {
        if (!input.config || typeof input.config !== "object") throw new Error("\u8BF7\u63D0\u4F9B\u89D2\u8272\u914D\u7F6E");
        return roleCatalog.create(input.config, sessionId, signal ?? new AbortController().signal);
      }
      if (action === "preview") {
        const source2 = workflowSource(input.source, input.sourceLanguage);
        const roles2 = await roleCatalog.list();
        signal?.throwIfAborted();
        return {
          ...source2,
          roleReferences: roleReferences(source2.source, source2.sourceLanguage, source2.definition, roles2)
        };
      }
      if (action === "bindRole") {
        const { source: source2, sourceLanguage, reference, roleId } = input;
        if (typeof source2 !== "string" || typeof reference !== "string" || typeof roleId !== "string") throw new Error("\u8BF7\u9009\u62E9 DSL \u89D2\u8272\u548C\u5DF2\u4FDD\u5B58\u89D2\u8272");
        const roles2 = await roleCatalog.list();
        if (!roles2.some(({ id }) => id === roleId)) throw new Error("\u6240\u9009\u89D2\u8272\u5DF2\u4E0D\u5B58\u5728");
        signal?.throwIfAborted();
        return sourceLanguage === "langx" ? updateLangxAgent(source2, reference, roleId) : sourceLanguage === "yaml" ? updateYamlAgent(source2, reference, roleId) : (() => {
          throw new Error("\u8BF7\u9009\u62E9 LangX \u6216 YAML \u6E90\u7801");
        })();
      }
      const source = workflowSource(input.source, input.sourceLanguage);
      const roles = await roleCatalog.list();
      const refs = roleReferences(source.source, source.sourceLanguage, source.definition, roles);
      const missing = [...new Set(refs.filter((role) => role.missing).map(({ roleId }) => roleId))];
      if (missing.length) throw new Error(`\u8BF7\u5148\u628A\u7F3A\u5931\u89D2\u8272\u6620\u5C04\u5230\u5DF2\u4FDD\u5B58\u89D2\u8272\uFF1A${missing.join("\u3001")}`);
      const digest = createHash("sha256").update(source.sourceLanguage === "langx" ? JSON.stringify([source.yaml, source.source]) : source.yaml).digest("hex");
      signal?.throwIfAborted();
      return mutate(async (registry) => {
        const parentSessionId = typeof input.sessionId === "string" ? input.sessionId : "";
        if (parentSessionId) assertMainSession(parentSessionId);
        if (action === "update") {
          if (typeof input.id !== "string" || !/^[\da-f-]{36}$/i.test(input.id)) throw new Error("\u5DE5\u4F5C\u6D41\u8D44\u6599\u5E93\u9879\u76EE\u65E0\u6548");
          const entry2 = registry.entries.find(({ id }) => id === input.id);
          if (!entry2) throw new Error("\u627E\u4E0D\u5230\u8981\u4FEE\u6539\u7684\u5DE5\u4F5C\u6D41");
          if (typeof input.expectedDigest !== "string" || input.expectedDigest !== entry2.digest) throw new Error("\u5DE5\u4F5C\u6D41\u5DF2\u5728\u5176\u4ED6\u7A97\u53E3\u66F4\u65B0\uFF0C\u8BF7\u91CD\u65B0\u8F7D\u5165\u540E\u518D\u4FEE\u6539");
          const conflict2 = registry.entries.find((candidate) => candidate.id !== entry2.id && candidate.name === source.definition.id);
          if (conflict2) throw new Error(`\u5DE5\u4F5C\u6D41 ID ${source.definition.id} \u5DF2\u5B58\u5728`);
          entry2.name = source.definition.id;
          entry2.stateCount = Object.keys(source.definition.states).length;
          entry2.stepCount = Object.values(source.definition.states).reduce((count, state) => count + state.steps.length, 0);
          entry2.savedAt = (/* @__PURE__ */ new Date()).toISOString();
          entry2.source = source.yaml;
          entry2.langxSource = source.sourceLanguage === "langx" ? source.source : void 0;
          entry2.digest = digest;
          return { item: publicItem(entry2), duplicate: false };
        }
        const conflict = registry.entries.find((entry2) => entry2.name === source.definition.id);
        if (conflict) throw new Error(`\u5DE5\u4F5C\u6D41 ID ${source.definition.id} \u5DF2\u5B58\u5728`);
        const entry = {
          id: randomUUID(),
          name: source.definition.id,
          stateCount: Object.keys(source.definition.states).length,
          stepCount: Object.values(source.definition.states).reduce((count, state) => count + state.steps.length, 0),
          savedAt: (/* @__PURE__ */ new Date()).toISOString(),
          source: source.yaml,
          ...source.sourceLanguage === "langx" ? { langxSource: source.source } : {},
          digest
        };
        registry.entries.unshift(entry);
        return { item: publicItem(entry), duplicate: false };
      });
    }
    if (action === "save") {
      const { id, parentSessionId } = raw ?? {};
      if (typeof id !== "string" || typeof parentSessionId !== "string") throw new Error("\u8BF7\u63D0\u4F9B\u8FD0\u884C\u7248\u672C\u548C\u4E3B\u4F1A\u8BDD");
      signal?.throwIfAborted();
      assertMainSession(parentSessionId);
      const result = await saveFromRun(id, parentSessionId);
      signal?.throwIfAborted();
      return result;
    }
    if (action === "stage") {
      const { id, sessionId } = raw ?? {};
      if (typeof id !== "string" || typeof sessionId !== "string") throw new Error("\u8BF7\u9009\u62E9\u5DE5\u4F5C\u6D41\u7248\u672C\u53CA\u4E3B\u4F1A\u8BDD");
      assertMainSession(sessionId);
      await getSaved(id);
      signal?.throwIfAborted();
      assertMainSession(sessionId);
      const attached = staged.get(sessionId) ?? /* @__PURE__ */ new Set();
      attached.add(id);
      staged.set(sessionId, attached);
      return { id };
    }
    if (action === "get") {
      const { id } = raw ?? {};
      return getSaved(typeof id === "string" ? id : "");
    }
    if (action !== "list") throw new Error("\u672A\u77E5\u7684\u5DE5\u4F5C\u6D41\u8D44\u6599\u5E93\u64CD\u4F5C");
    const { entries } = await read();
    return entries.map(publicItem);
  }
  async function getStaged(sessionId, id) {
    assertMainSession(sessionId);
    if (!staged.get(sessionId)?.has(id)) throw new Error("\u8BF7\u5148\u5728\u300C\u5DE5\u4F5C\u6D41\u300D\u8D44\u6599\u5E93\u628A\u8BE5\u7248\u672C\u5E26\u5165\u5F53\u524D\u5BF9\u8BDD");
    return getSaved(id);
  }
  return { dispatch, getStaged };
}
export {
  createWorkflowLibrary
};
