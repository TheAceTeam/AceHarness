import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import { defaultRoleAvatar, isRoleAvatarId, MAX_BODY } from '../shared/types.js';
import type { Model, Role, RoleDraft, Snapshot } from '../shared/types.js';
import { normalizeRoleCategory } from '../shared/role-categories.js';
import { listInvocableNativeSkills, listNativeModels, listNativeSkills } from './native-agent.js';
import type { NativeCatalogContext } from './native-agent.js';

interface Registry {
  roles: Role[];
  disabled?: string[];
  sessionRoles: Record<string, string>;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
}

function field(value: unknown, label: string, limit: number, optional = false) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if ((!optional && !clean) || clean.length > limit) throw new Error(`${label}无效，最多 ${limit} 个字符`);
  return clean;
}

function normalizeRole(input: unknown, importing = false): RoleDraft {
  const role = record(record(input).agent ?? input);
  const name = field(role.name ?? role.id, '角色名称', 100);
  const category = normalizeRoleCategory({ categoryId: role.categoryId, category: role.category });
  return {
    name,
    skills: Array.isArray(role.skills)
      ? [...new Set(role.skills.slice(0, 64).map((skill) => field(skill, '技能', 160)))] : undefined,
    avatar: isRoleAvatarId(role.avatar) ? role.avatar : undefined,
    ...category,
    description: field(role.description ?? (importing ? role.category : undefined), '角色说明', 400, true),
    systemPrompt: field(role.systemPrompt ?? role.instructions ?? role.prompt, '角色提示词', 30000, true),
  };
}

function roleIdentity(role: Role): Role {
  const category = normalizeRoleCategory(role);
  return {
    id: role.id, name: role.name, avatar: role.avatar ?? defaultRoleAvatar(role.id), ...category,
    description: role.description, systemPrompt: role.systemPrompt, skills: role.skills,
  };
}

function parseList(input: unknown): unknown[] {
  const raw: unknown = parse(field(input, '导入内容', MAX_BODY), { uniqueKeys: true, maxAliasCount: 0 });
  const agents = record(raw).agents;
  return Array.isArray(raw) ? raw : Array.isArray(agents) ? agents : [raw];
}

export function createManagement(
  home = process.env.DSH_HOME || join(homedir(), '.dsh'),
  native: NativeCatalogContext = {},
) {
  const path = resolve(home, 'aceflow', 'registry.json');
  let pending = Promise.resolve();

  async function read(): Promise<Registry> {
    try {
      const { roles, disabled, sessionRoles } = JSON.parse(await readFile(path, 'utf8'));
      return { roles, disabled, sessionRoles: sessionRoles ?? {} };
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return { roles: [], sessionRoles: {} };
      throw error;
    }
  }

  function change<Result>(update: (state: Registry) => Result | Promise<Result>): Promise<Result> {
    const result = pending.then(async () => {
      const state = await read();
      const value = await update(state);
      await mkdir(dirname(path), { recursive: true });
      const temporary = `${path}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
        await rename(temporary, path);
      } finally {
        await rm(temporary, { force: true });
      }
      return value;
    });
    pending = result.then(() => {}, () => {});
    return result;
  }

  function listWorkflowProviders(): { id: string; name: string }[] {
    return native.llm?.listProviders() ?? [];
  }

  async function listWorkflowModels(provider: string): Promise<Model[]> {
    const { llm } = native;
    if (!llm) throw new Error('DSH 模型目录不可用');
    return listNativeModels(llm, provider);
  }

  async function validateWorkflowModel({ provider, model, reasoningEffort }: { provider: string; model: string; reasoningEffort?: string }) {
    const { llm } = native;
    if (!llm || !listWorkflowProviders().some(({ id }) => id === provider)) throw new Error(`找不到 DSH 提供商 ${provider}`);
    if (!(await llm.listModels(provider)).some(({ id }) => id === model)) {
      throw new Error(`找不到 DSH 模型 ${provider}/${model}`);
    }
    if (reasoningEffort) {
      const { reasoning } = await llm.resolveModelInfo(provider, model);
      if (!reasoning?.efforts.some(({ id }) => id === reasoningEffort)) {
        throw new Error(`模型 ${provider}/${model} 未提供推理强度 ${reasoningEffort}`);
      }
    }
  }

  function storeRole(state: Registry, draft: RoleDraft, id?: string) {
    const index = state.roles.findIndex((entry) => entry.id === id);
    if (id && index < 0) throw new Error('角色已不存在');
    if (state.roles.some((entry) => entry.name === draft.name && entry.id !== id)) {
      throw new Error(`角色名称已存在 ${draft.name}`);
    }
    const saved = { ...draft, id: id ?? randomUUID() };
    if (index < 0) state.roles.push(saved);
    else state.roles[index] = saved;
    return saved;
  }

  const listRoleSkills = (sessionId: string, signal?: AbortSignal) => listInvocableNativeSkills(native, sessionId, signal);

  async function createWorkflowRole(input: RoleDraft, sessionId: string, signal: AbortSignal): Promise<Role> {
    const role = normalizeRole(input);
    if (!role.avatar) throw new Error('Choose an avatar from sprite:group1:0 through sprite:group1:99.');
    if (role.skills?.length) {
      const available = new Set((await listRoleSkills(sessionId, signal)).map(({ name }) => name));
      role.skills = role.skills.filter((name) => available.has(name));
    }
    return change((state) => {
      signal.throwIfAborted();
      return storeRole(state, role);
    });
  }

  async function snapshot(): Promise<Snapshot> {
    await pending;
    return { roles: (await read()).roles.map(roleIdentity) };
  }

  async function getRole(id: string) {
    await pending;
    const state = await read();
    const role = state.roles.find((entry) => entry.id === id) ?? state.roles.find((entry) => entry.name === id);
    if (!role) throw new Error(`找不到角色 ${id}`);
    return roleIdentity(role);
  }

  async function resolveWorkflowRoles(references: readonly string[]): Promise<Map<string, { role: Role } | { error: string }>> {
    await pending;
    const { roles } = await read();
    const byId = new Map(roles.map((role) => [role.id, role]));
    const byName = new Map(roles.map((role) => [role.name, role]));
    return new Map<string, { role: Role } | { error: string }>([...new Set(references)].map((reference) => {
      const role = byId.get(reference) ?? byName.get(reference);
      return [reference, role ? { role: roleIdentity(role) } : { error: `找不到角色 ${reference}` }];
    }));
  }

  async function getSelectedRole(sessionId: string) {
    const state = await read();
    const id = Object.hasOwn(state.sessionRoles, sessionId) ? state.sessionRoles[sessionId] : undefined;
    const role = state.roles.find((role) => role.id === id);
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

  async function deleteRole(id: string) {
    const roleId = field(id, '角色 ID', 160);
    await change((state) => {
      const index = state.roles.findIndex((role) => role.id === roleId);
      if (index < 0) throw new Error('角色已不存在');
      state.roles.splice(index, 1);
      state.sessionRoles = Object.fromEntries(Object.entries(state.sessionRoles).filter(([, selectedId]) => selectedId !== roleId));
    });
    return snapshot();
  }

  async function dispatch(action: unknown, rawInput?: unknown, signal?: AbortSignal) {
    const input = record(rawInput);
    if (action === 'snapshot') return snapshot();
    if (action === 'discoverSkills') return listNativeSkills(native, typeof input.sessionId === 'string' ? input.sessionId : '', signal);
    if (action === 'sessionRole' || action === 'selectSessionRole') {
      const sessionId = field(input.sessionId, '会话', 160);
      if (action === 'sessionRole') return { id: (await getSelectedRole(sessionId))?.id };
      const id = field(input.id, '角色', 160, true);
      await change((state) => {
        if (!id) {
          delete state.sessionRoles[sessionId];
          return;
        }
        const role = state.roles.find((entry) => entry.id === id);
        if (!role) throw new Error('找不到选中的角色');
        state.sessionRoles = Object.fromEntries([...Object.entries(state.sessionRoles), [sessionId, id]]);
      });
      return { id: id || undefined };
    }
    if (action === 'deleteRole') {
      return deleteRole(field(input.id, '角色 ID', 160));
    }
    if (action === 'createRole') {
      const role = record(input.role) as unknown as RoleDraft;
      const sessionId = typeof input.sessionId === 'string' ? input.sessionId : '';
      return createWorkflowRole(role, sessionId, signal ?? new AbortController().signal);
    }
    await change((state) => {
      switch (action) {
        case 'saveRole': {
          const id = field(input.id, '角色', 160, true) || undefined;
          const role = normalizeRole(input);
          storeRole(state, role, id);
          break;
        }
        case 'importRoles': {
          const list = parseList(input.text);
          if (!list.length || list.length > 100) throw new Error('每次可导入 1 至 100 个角色');
          for (const item of list) storeRole(state, normalizeRole(item, true));
          break;
        }
        default:
          throw new Error('未知的管理操作');
      }
    });
    return snapshot();
  }

  return {
    dispatch, getRole, getSelectedRole, listWorkflowRoles, resolveWorkflowRoles, createWorkflowRole, deleteRole,
    listRoleSkills, listWorkflowProviders, listWorkflowModels, validateWorkflowModel,
  };
}
