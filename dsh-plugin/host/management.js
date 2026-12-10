import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { parse } from "yaml";
import { defaultRoleAvatar, isRoleAvatarId, MAX_BODY } from "../shared/types.js";
import { normalizeRoleCategory } from "../shared/role-categories.js";
import { listInvocableNativeSkills, listNativeModels, listNativeSkills } from "./native-agent.js";
function record(value) {
  return typeof value === "object" && value !== null ? value : {};
}
function field(value, label, limit, optional = false) {
  const clean = typeof value === "string" ? value.trim() : "";
  if (!optional && !clean || clean.length > limit) throw new Error(`${label}\u65E0\u6548\uFF0C\u6700\u591A ${limit} \u4E2A\u5B57\u7B26`);
  return clean;
}
function normalizeRole(input, importing = false) {
  const role = record(record(input).agent ?? input);
  const name = field(role.name ?? role.id, "\u89D2\u8272\u540D\u79F0", 100);
  const category = normalizeRoleCategory({ categoryId: role.categoryId, category: role.category });
  return {
    name,
    skills: Array.isArray(role.skills) ? [...new Set(role.skills.slice(0, 64).map((skill) => field(skill, "\u6280\u80FD", 160)))] : void 0,
    avatar: isRoleAvatarId(role.avatar) ? role.avatar : void 0,
    ...category,
    description: field(role.description ?? (importing ? role.category : void 0), "\u89D2\u8272\u8BF4\u660E", 400, true),
    systemPrompt: field(role.systemPrompt ?? role.instructions ?? role.prompt, "\u89D2\u8272\u63D0\u793A\u8BCD", 3e4, true)
  };
}
function roleIdentity(role) {
  const category = normalizeRoleCategory(role);
  return {
    id: role.id,
    name: role.name,
    avatar: role.avatar ?? defaultRoleAvatar(role.id),
    ...category,
    description: role.description,
    systemPrompt: role.systemPrompt,
    skills: role.skills
  };
}
function parseList(input) {
  const raw = parse(field(input, "\u5BFC\u5165\u5185\u5BB9", MAX_BODY), { uniqueKeys: true, maxAliasCount: 0 });
  const agents = record(raw).agents;
  return Array.isArray(raw) ? raw : Array.isArray(agents) ? agents : [raw];
}
function createManagement(home = process.env.DSH_HOME || join(homedir(), ".dsh"), native = {}) {
  const path = resolve(home, "aceflow", "registry.json");
  let pending = Promise.resolve();
  async function read() {
    try {
      const { roles, disabled, sessionRoles } = JSON.parse(await readFile(path, "utf8"));
      return { roles, disabled, sessionRoles: sessionRoles ?? {} };
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return { roles: [], sessionRoles: {} };
      throw error;
    }
  }
  function change(update) {
    const result = pending.then(async () => {
      const state = await read();
      const value = await update(state);
      await mkdir(dirname(path), { recursive: true });
      const temporary = `${path}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, `${JSON.stringify(state, null, 2)}
`, { mode: 384 });
        await rename(temporary, path);
      } finally {
        await rm(temporary, { force: true });
      }
      return value;
    });
    pending = result.then(() => {
    }, () => {
    });
    return result;
  }
  function listWorkflowProviders() {
    return native.llm?.listProviders() ?? [];
  }
  async function listWorkflowModels(provider) {
    const { llm } = native;
    if (!llm) throw new Error("DSH \u6A21\u578B\u76EE\u5F55\u4E0D\u53EF\u7528");
    return listNativeModels(llm, provider);
  }
  async function validateWorkflowModel({ provider, model, reasoningEffort }) {
    const { llm } = native;
    if (!llm || !listWorkflowProviders().some(({ id }) => id === provider)) throw new Error(`\u627E\u4E0D\u5230 DSH \u63D0\u4F9B\u5546 ${provider}`);
    if (!(await llm.listModels(provider)).some(({ id }) => id === model)) {
      throw new Error(`\u627E\u4E0D\u5230 DSH \u6A21\u578B ${provider}/${model}`);
    }
    if (reasoningEffort) {
      const { reasoning } = await llm.resolveModelInfo(provider, model);
      if (!reasoning?.efforts.some(({ id }) => id === reasoningEffort)) {
        throw new Error(`\u6A21\u578B ${provider}/${model} \u672A\u63D0\u4F9B\u63A8\u7406\u5F3A\u5EA6 ${reasoningEffort}`);
      }
    }
  }
  function storeRole(state, draft, id) {
    const index = state.roles.findIndex((entry) => entry.id === id);
    if (id && index < 0) throw new Error("\u89D2\u8272\u5DF2\u4E0D\u5B58\u5728");
    if (state.roles.some((entry) => entry.name === draft.name && entry.id !== id)) {
      throw new Error(`\u89D2\u8272\u540D\u79F0\u5DF2\u5B58\u5728 ${draft.name}`);
    }
    const saved = { ...draft, id: id ?? randomUUID() };
    if (index < 0) state.roles.push(saved);
    else state.roles[index] = saved;
    return saved;
  }
  const listRoleSkills = (sessionId, signal) => listInvocableNativeSkills(native, sessionId, signal);
  async function createWorkflowRole(input, sessionId, signal) {
    const role = normalizeRole(input);
    if (!role.avatar) throw new Error("Choose an avatar from sprite:group1:0 through sprite:group1:99.");
    if (role.skills?.length) {
      const available = new Set((await listRoleSkills(sessionId, signal)).map(({ name }) => name));
      role.skills = role.skills.filter((name) => available.has(name));
    }
    return change((state) => {
      signal.throwIfAborted();
      return storeRole(state, role);
    });
  }
  async function snapshot() {
    await pending;
    return { roles: (await read()).roles.map(roleIdentity) };
  }
  async function getRole(id) {
    await pending;
    const state = await read();
    const role = state.roles.find((entry) => entry.id === id) ?? state.roles.find((entry) => entry.name === id);
    if (!role) throw new Error(`\u627E\u4E0D\u5230\u89D2\u8272 ${id}`);
    return roleIdentity(role);
  }
  async function resolveWorkflowRoles(references) {
    await pending;
    const { roles } = await read();
    const byId = new Map(roles.map((role) => [role.id, role]));
    const byName = new Map(roles.map((role) => [role.name, role]));
    return new Map([...new Set(references)].map((reference) => {
      const role = byId.get(reference) ?? byName.get(reference);
      return [reference, role ? { role: roleIdentity(role) } : { error: `\u627E\u4E0D\u5230\u89D2\u8272 ${reference}` }];
    }));
  }
  async function getSelectedRole(sessionId) {
    const state = await read();
    const id = Object.hasOwn(state.sessionRoles, sessionId) ? state.sessionRoles[sessionId] : void 0;
    const role = state.roles.find((role2) => role2.id === id);
    return role && roleIdentity(role);
  }
  async function listWorkflowRoles() {
    await pending;
    const { roles } = await read();
    return roles.map((role) => {
      const identity = roleIdentity(role);
      const { id, name, description, categoryId, category, avatar } = identity;
      return { id, name, description, categoryId, category, avatar };
    });
  }
  async function deleteRole(id) {
    const roleId = field(id, "\u89D2\u8272 ID", 160);
    await change((state) => {
      const index = state.roles.findIndex((role) => role.id === roleId);
      if (index < 0) throw new Error("\u89D2\u8272\u5DF2\u4E0D\u5B58\u5728");
      state.roles.splice(index, 1);
      state.sessionRoles = Object.fromEntries(Object.entries(state.sessionRoles).filter(([, selectedId]) => selectedId !== roleId));
    });
    return snapshot();
  }
  async function dispatch(action, rawInput, signal) {
    const input = record(rawInput);
    if (action === "snapshot") return snapshot();
    if (action === "discoverSkills") return listNativeSkills(native, typeof input.sessionId === "string" ? input.sessionId : "", signal);
    if (action === "sessionRole" || action === "selectSessionRole") {
      const sessionId = field(input.sessionId, "\u4F1A\u8BDD", 160);
      if (action === "sessionRole") return { id: (await getSelectedRole(sessionId))?.id };
      const id = field(input.id, "\u89D2\u8272", 160, true);
      await change((state) => {
        if (!id) {
          delete state.sessionRoles[sessionId];
          return;
        }
        const role = state.roles.find((entry) => entry.id === id);
        if (!role) throw new Error("\u627E\u4E0D\u5230\u9009\u4E2D\u7684\u89D2\u8272");
        state.sessionRoles = Object.fromEntries([...Object.entries(state.sessionRoles), [sessionId, id]]);
      });
      return { id: id || void 0 };
    }
    if (action === "deleteRole") {
      return deleteRole(field(input.id, "\u89D2\u8272 ID", 160));
    }
    if (action === "createRole") {
      const role = record(input.role);
      const sessionId = typeof input.sessionId === "string" ? input.sessionId : "";
      return createWorkflowRole(role, sessionId, signal ?? new AbortController().signal);
    }
    await change((state) => {
      switch (action) {
        case "saveRole": {
          const id = field(input.id, "\u89D2\u8272", 160, true) || void 0;
          const role = normalizeRole(input);
          storeRole(state, role, id);
          break;
        }
        case "importRoles": {
          const list = parseList(input.text);
          if (!list.length || list.length > 100) throw new Error("\u6BCF\u6B21\u53EF\u5BFC\u5165 1 \u81F3 100 \u4E2A\u89D2\u8272");
          for (const item of list) storeRole(state, normalizeRole(item, true));
          break;
        }
        default:
          throw new Error("\u672A\u77E5\u7684\u7BA1\u7406\u64CD\u4F5C");
      }
    });
    return snapshot();
  }
  return {
    dispatch,
    getRole,
    getSelectedRole,
    listWorkflowRoles,
    resolveWorkflowRoles,
    createWorkflowRole,
    deleteRole,
    listRoleSkills,
    listWorkflowProviders,
    listWorkflowModels,
    validateWorkflowModel
  };
}
export {
  createManagement
};
