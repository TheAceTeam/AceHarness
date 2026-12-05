import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { once } from 'node:events';
import { dirname, join, resolve } from 'node:path';
import { parse } from 'yaml';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { errorMessage, isRoleAvatarId } from './types.js';
import type { Model, Role, RoleDraft, Snapshot } from './types.js';
import type { WorkflowChange, WorkflowEngine, WorkflowSummarySnapshot } from './workflow-engine.js';
import { normalizeRoleCategory } from './role-categories.js';
import { listNativeSkills } from './native-agent.js';
import type { NativeCatalogContext } from './native-agent.js';

interface Registry {
  roles: Role[];
  disabled?: string[];
  sessionRoles: Record<string, string>;
}

export interface ManagementContext {
  webServer: {
    host: string;
    getOrigin(): string;
    register(route: {
      kind: 'exact';
      path: string;
      handler(request: IncomingMessage, response: ServerResponse): Promise<void>;
    }): () => void;
  };
  connection: { requestRejection(request: IncomingMessage): number | undefined };
  effect(register: () => () => void): unknown;
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
}

const MAX_BODY = 512 * 1024;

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
    id: role.id, name: role.name, avatar: role.avatar, ...category,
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
    if (!llm || !listWorkflowProviders().some(({ id }) => id === provider)) throw new Error(`找不到 DSH 提供商 ${provider}`);
    return Promise.all((await llm.listModels(provider)).map(async ({ id, name }) => {
      const { reasoning } = await llm.resolveModelInfo(provider, id);
      return reasoning ? { id, name, efforts: [...reasoning.efforts], defaultEffort: reasoning.defaultEffort } : { id, name };
    }));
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

  function createWorkflowRole(input: RoleDraft): Promise<Role> {
    const role = normalizeRole(input);
    return change((state) => storeRole(state, role));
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
    listWorkflowProviders, listWorkflowModels, validateWorkflowModel,
  };
}

export function registerManagementPage(ctx: ManagementContext, management: ReturnType<typeof createManagement>) {
  registerLocalPage(ctx, '/aceflow/management', management.dispatch);
}

export function registerLocalPage(
  ctx: ManagementContext, path: string,
  dispatch: (action: unknown, input: unknown, signal: AbortSignal) => Promise<unknown>,
) {
  const server = ctx.webServer;
  if (!/^(?:127\.0\.0\.1|::1)$/u.test(server.host)) return;
  ctx.effect(() => server.register({
    kind: 'exact',
    path,
    async handler(request, response) {
      const respond = (status: number, body: unknown) => {
        response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        response.end(JSON.stringify(body));
      };
      const origin = server.getOrigin();
      if (request.method !== 'POST' || request.headers.origin !== origin || request.headers.host !== new URL(origin).host ||
        request.headers['sec-fetch-site'] !== 'same-origin' || !request.headers['content-type']?.startsWith('application/json')) {
        respond(403, { error: '请从本机 DSH 页面访问 AceFlow' });
        return;
      }
      const rejection = ctx.connection.requestRejection(request);
      if (rejection) {
        respond(rejection, { error: 'DSH 会话未通过认证，请重新打开工作台' });
        return;
      }

      const controller = new AbortController();
      response.once('close', () => controller.abort());
      try {
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const chunk of request) {
          size += chunk.length;
          if (size > MAX_BODY) {
            respond(413, { error: '导入内容超过 512 KB' });
            return;
          }
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const { action, input } = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        respond(200, await dispatch(action, input, controller.signal));
      } catch (error) {
        if (!response.destroyed) respond(400, { error: errorMessage(error) });
      }
    },
  }));
}

export function registerWorkflowEventStream(
  ctx: ManagementContext,
  path: string,
  engine: Pick<WorkflowEngine, 'subscribe' | 'listActiveSummaries'>,
) {
  const server = ctx.webServer;
  if (!/^(?:127\.0\.0\.1|::1)$/u.test(server.host)) return;
  ctx.effect(() => {
    const controllers = new Set<AbortController>();
    const unregister = server.register({
      kind: 'exact',
      path,
      async handler(request, response) {
        const origin = server.getOrigin();
        if (request.method !== 'GET' || request.headers.origin !== origin || request.headers.host !== new URL(origin).host ||
          request.headers['sec-fetch-site'] !== 'same-origin' || !request.headers.accept?.includes('text/event-stream')) {
          response.writeHead(403, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          response.end(JSON.stringify({ error: '请从本机 DSH 页面访问 AceFlow' }));
          return;
        }
        const rejection = ctx.connection.requestRejection(request);
        if (rejection) {
          response.writeHead(rejection, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          response.end(JSON.stringify({ error: 'DSH 会话未通过认证，请重新打开工作台' }));
          return;
        }

        const controller = new AbortController();
        controllers.add(controller);
        const abort = () => controller.abort();
        request.once('aborted', abort);
        response.once('close', abort);
        response.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
          'x-accel-buffering': 'no',
        });
        response.flushHeaders?.();

        let subscription: Awaited<ReturnType<typeof engine.subscribe>> | undefined;
        let heartbeat: ReturnType<typeof setInterval> | undefined;
        let writeQueue = Promise.resolve();
        let publishQueue = Promise.resolve();
        const queuedChanges: WorkflowChange[] = [];
        let snapshotSent = false;
        const write = (event: string, sequence: number, data: unknown) => {
          if (controller.signal.aborted || response.destroyed || response.writableEnded) return Promise.resolve();
          const frame = `id: ${sequence}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
          const next = writeQueue.then(async () => {
            if (controller.signal.aborted || response.destroyed || response.writableEnded) return;
            if (!response.write(frame)) {
              await once(response, 'drain', { signal: controller.signal }).catch(() => undefined);
            }
          });
          writeQueue = next.catch(() => undefined);
          return writeQueue;
        };
        const publish = (change: WorkflowChange) => {
          if (!snapshotSent) {
            queuedChanges.push(change);
            return;
          }
          const next = publishQueue.then(async () => {
            const runs = await engine.listActiveSummaries();
            if (controller.signal.aborted) return;
            const summary = runs.find(({ id }) => id === change.runId);
            await write('update', change.sequence, {
              sequence: change.sequence,
              runId: change.runId,
              revision: change.revision,
              summary: summary ? { ...summary, revision: change.revision } : null,
              ...(change.transition ? { transition: change.transition } : {}),
            });
          });
          publishQueue = next.catch(() => controller.abort());
        };

        try {
          subscription = await engine.subscribe(publish);
          if (controller.signal.aborted) return;
          const snapshot: WorkflowSummarySnapshot = { sequence: subscription.sequence, runs: subscription.runs };
          await write('snapshot', snapshot.sequence, snapshot);
          snapshotSent = true;
          for (const change of queuedChanges.splice(0)) publish(change);
          heartbeat = setInterval(() => {
            if (!controller.signal.aborted && !response.destroyed && !response.writableEnded) response.write(': heartbeat\n\n');
          }, 20_000);
          await new Promise<void>((resolve) => controller.signal.addEventListener('abort', () => resolve(), { once: true }));
        } catch {
          if (!response.destroyed && !response.writableEnded) response.end();
        } finally {
          if (heartbeat) clearInterval(heartbeat);
          subscription?.unsubscribe();
          controllers.delete(controller);
          request.off('aborted', abort);
          response.off('close', abort);
          if (!response.destroyed && !response.writableEnded) response.end();
        }
      },
    });
    return () => {
      unregister();
      for (const controller of controllers) controller.abort();
      controllers.clear();
    };
  });
}
