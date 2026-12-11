import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isSeq, parseDocument } from 'yaml';
import { assertWorkflowTaskDetails, compileWorkflow } from './workflow-dsl.js';
import { compileLangxWorkflow, langxWorkflowExample } from './langx-workflow.js';
import { parseLangxMarkdown } from './langx-markdown.js';
import { describeWorkflowSource, serializeWorkflowDefinition } from './workflow-source.js';
import type { WorkflowEngine } from './workflow-engine.js';
import type { WorkflowDefinition, WorkflowEditorPreview, WorkflowLibraryDetail, WorkflowLibraryItem, WorkflowRoleReference, WorkflowRun } from '../../shared/workflow-types.js';
import type { Role, RoleDraft } from '../../shared/types.js';

interface StoredEntry extends WorkflowLibraryItem {
  source: string;
  langxSource?: string;
  digest: string;
}

interface Registry {
  version: 1;
  entries: StoredEntry[];
}

function definitionForReuse(saved: WorkflowDefinition): WorkflowDefinition {
  const definition = structuredClone(saved);
  for (const state of Object.values(definition.states)) {
    for (const step of state.steps) delete step.route;
  }
  return definition;
}

function publicItem(entry: StoredEntry): WorkflowLibraryItem {
  return { id: entry.id, name: entry.name, stateCount: entry.stateCount, stepCount: entry.stepCount, savedAt: entry.savedAt };
}

function isMissingFile(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

const maxWorkflowSource = 150_000;

function workflowSource(source: unknown, sourceLanguage: unknown) {
  if (typeof source !== 'string' || source.length > maxWorkflowSource) throw new Error('工作流源码无效，最多 150,000 个字符');
  if (sourceLanguage !== 'langx' && sourceLanguage !== 'yaml') throw new Error('请选择 LangX 或 YAML 源码');
  const yaml = sourceLanguage === 'langx' ? compileLangxWorkflow(source) : source;
  const definition = compileWorkflow(yaml, { requireTasklistPlan: true });
  assertWorkflowTaskDetails(definition);
  return { yaml, definition, ...describeWorkflowSource(yaml, definition, sourceLanguage === 'langx' ? source : undefined) };
}

function roleReferences(source: string, language: 'langx' | 'yaml', definition: WorkflowDefinition, knownRoles: readonly Pick<Role, 'id'>[]): WorkflowRoleReference[] {
  const knownIds = new Set(knownRoles.map(({ id }) => id));
  if (language === 'langx') {
    const { symbols } = parseLangxMarkdown(source);
    return [...symbols.values()].filter(({ kind }) => kind === 'Agent').map(({ id, body }) => ({
      roleId: body, sourceReference: id, missing: !knownIds.has(body),
    }));
  }
  return [...new Set(Object.values(definition.states).flatMap(state => state.steps.map(step => step.agent)))].map(roleId => ({
    roleId, sourceReference: roleId, missing: !knownIds.has(roleId),
  }));
}

function updateYamlAgent(source: string, reference: string, roleId: string) {
  const document = parseDocument(source, { version: '1.2', uniqueKeys: true, strict: true });
  const definition = compileWorkflow(source, { requireTasklistPlan: true });
  let changed = false;
  for (const state of Object.values(definition.states)) {
    if (state.kind !== 'steps') continue;
    const path = ['states', state.id, 'steps'];
    const entries = document.getIn(path, true);
    if (!isSeq(entries)) continue;
    const updateStep = (stepPath: (string | number)[]) => {
      if (document.getIn([...stepPath, 'agent']) !== reference) return;
      document.setIn([...stepPath, 'agent'], roleId);
      changed = true;
    };
    for (const [index] of entries.items.entries()) {
      const entryPath = [...path, index];
      const branchesPath = [...entryPath, 'parallel', 'branches'];
      const branches = document.getIn(branchesPath, true);
      if (isSeq(branches)) {
        for (const [branch] of branches.items.entries()) updateStep([...branchesPath, branch]);
      } else updateStep(entryPath);
    }
  }
  if (!changed) throw new Error(`YAML 中已找不到角色引用 ${reference}`);
  const updated = document.toString({ lineWidth: 0 });
  compileWorkflow(updated, { requireTasklistPlan: true });
  return updated;
}

function updateLangxAgent(source: string, reference: string, roleId: string) {
  const { symbols } = parseLangxMarkdown(source);
  const agent = symbols.get(reference);
  if (!agent || agent.kind !== 'Agent') throw new Error(`LangX 中已找不到 Agent 符号 ${reference}`);
  if (!agent.body || /\s/.test(agent.body)) throw new Error(`LangX Agent ${reference} 没有单一已保存角色 ID`);
  const lines = source.split(/(?<=\n)/u);
  const lineOffsets: number[] = [];
  let offset = 0;
  for (const line of lines) { lineOffsets.push(offset); offset += line.length; }
  const start = lineOffsets[agent.line - 1];
  const nextLine = [...symbols.values()].filter(symbol => symbol.line > agent.line).reduce((next, symbol) => Math.min(next, symbol.line), Number.POSITIVE_INFINITY);
  const end = Number.isFinite(nextLine) ? lineOffsets[nextLine - 1] : source.length;
  const markerEnd = source.indexOf('\n', start);
  if (markerEnd < 0 || markerEnd >= end) throw new Error(`LangX Agent ${reference} 缺少标题`);
  const titleEnd = source.indexOf('\n', markerEnd + 1);
  if (titleEnd < 0 || titleEnd >= end) throw new Error(`LangX Agent ${reference} 缺少角色内容`);
  const bodyStart = titleEnd + 1;
  const body = source.slice(bodyStart, end);
  if (body.trim() !== agent.body) throw new Error(`LangX Agent ${reference} 的源码内容已改变，请重新预览`);
  const leading = body.match(/^\s*/u)?.[0] ?? '';
  const trailing = body.match(/\s*$/u)?.[0] ?? '';
  const updated = source.slice(0, bodyStart) + leading + roleId + trailing + source.slice(end);
  compileLangxWorkflow(updated);
  return updated;
}

export function createWorkflowLibrary(
  engine: Pick<WorkflowEngine, 'get'>,
  assertMainSession: (id: string) => void,
  directory: string,
  roleCatalog: {
    list(): Promise<Pick<Role, 'id' | 'name'>[]>;
    create(input: RoleDraft, sessionId: string, signal: AbortSignal): Promise<Role>;
  },
) {
  const file = join(directory, 'library.json');
  const staged = new Map<string, Set<string>>();
  let queue: Promise<unknown> = Promise.resolve();

  async function read(): Promise<Registry> {
    let data: Registry;
    try {
      data = JSON.parse(await readFile(file, 'utf8')) as Registry;
    } catch (error) {
      if (isMissingFile(error)) return { version: 1, entries: [] };
      throw error;
    }
    if (data?.version !== 1 || !Array.isArray(data.entries)
      || data.entries.some((entry) => typeof entry?.id !== 'string'
        || typeof entry.source !== 'string' || typeof entry.digest !== 'string'
        || (entry.langxSource !== undefined && typeof entry.langxSource !== 'string'))) {
      throw new Error('工作流资料库格式无效');
    }
    return data;
  }

  async function mutate<T>(change: (registry: Registry) => Promise<T>): Promise<T> {
    const result = queue.then(async () => {
      const registry = await read();
      const value = await change(registry);
      await mkdir(directory, { recursive: true });
      const temporary = file + '.' + randomUUID() + '.tmp';
      try {
        await writeFile(temporary, JSON.stringify(registry, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
        for (let retries = 0; ; retries += 1) {
          try {
            await rename(temporary, file);
            break;
          } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (process.platform !== 'win32' || retries >= 3 || (code !== 'EPERM' && code !== 'EBUSY')) throw error;
            await new Promise((resolve) => setTimeout(resolve, 20 * (retries + 1)));
          }
        }
      } catch (error) {
        await rm(temporary, { force: true }).catch(() => undefined);
        throw error;
      }
      return value;
    });
    queue = result.catch(() => undefined);
    return result;
  }

  async function getSaved(id: string): Promise<WorkflowLibraryDetail> {
    if (!/^[\da-f-]{36}$/i.test(id)) throw new Error('工作流资料库项目无效');
    const { entries } = await read();
    const entry = entries.find(({ id: savedId }) => savedId === id);
    if (!entry) throw new Error('找不到已手动保存的工作流');
    const definition = compileWorkflow(entry.source);
    return { ...publicItem(entry), definition, digest: entry.digest, ...describeWorkflowSource(entry.source, definition, entry.langxSource) };
  }

  async function saveFromRun(id: string, sessionId: string): Promise<{ item: WorkflowLibraryItem; duplicate: boolean }> {
    assertMainSession(sessionId);
    const run: WorkflowRun = await engine.get(id, sessionId);
    if (!run.visits.some(({ attempts }) => attempts.length > 0)) {
      throw new Error('工作流尚未执行任务，不能保存到工作流库');
    }
    const definition = definitionForReuse(run.definition);
    const source = serializeWorkflowDefinition(definition);
    const digest = createHash('sha256').update(run.langxSource === undefined ? source : JSON.stringify([source, run.langxSource])).digest('hex');
    return mutate(async (registry) => {
      assertMainSession(sessionId);
      const duplicate = registry.entries.find((entry) => entry.digest === digest);
      if (duplicate) return { item: publicItem(duplicate), duplicate: true };
      const savedAt = new Date().toISOString();
      const entry: StoredEntry = {
        id: randomUUID(), name: definition.id, stateCount: Object.keys(definition.states).length,
        stepCount: Object.values(definition.states).reduce((count, state) => count + state.steps.length, 0),
        savedAt, source, digest,
        ...(run.langxSource === undefined ? {} : { langxSource: run.langxSource }),
      };
      registry.entries.unshift(entry);
      return { item: publicItem(entry), duplicate: false };
    });
  }

  async function dispatch(action: unknown, raw: unknown, signal?: AbortSignal) {
    const input = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
    if (action === 'example') return { source: langxWorkflowExample, sourceLanguage: 'langx' as const };
    if (action === 'preview' || action === 'create' || action === 'update' || action === 'bindRole' || action === 'createRole') {
      const sessionId = typeof input.sessionId === 'string' ? input.sessionId : '';
      if (sessionId) assertMainSession(sessionId);
      signal?.throwIfAborted();
      if (action === 'createRole') {
        if (!input.config || typeof input.config !== 'object') throw new Error('请提供角色配置');
        return roleCatalog.create(input.config as RoleDraft, sessionId, signal ?? new AbortController().signal);
      }
      if (action === 'preview') {
        const source = workflowSource(input.source, input.sourceLanguage);
        const roles = await roleCatalog.list();
        signal?.throwIfAborted();
        return {
          ...source,
          roleReferences: roleReferences(source.source, source.sourceLanguage!, source.definition, roles),
        } satisfies WorkflowEditorPreview;
      }
      if (action === 'bindRole') {
        const { source, sourceLanguage, reference, roleId } = input;
        if (typeof source !== 'string' || typeof reference !== 'string' || typeof roleId !== 'string') throw new Error('请选择 DSL 角色和已保存角色');
        const roles = await roleCatalog.list();
        if (!roles.some(({ id }) => id === roleId)) throw new Error('所选角色已不存在');
        signal?.throwIfAborted();
        return sourceLanguage === 'langx' ? updateLangxAgent(source, reference, roleId)
          : sourceLanguage === 'yaml' ? updateYamlAgent(source, reference, roleId)
            : (() => { throw new Error('请选择 LangX 或 YAML 源码'); })();
      }
      const source = workflowSource(input.source, input.sourceLanguage);
      const roles = await roleCatalog.list();
      const refs = roleReferences(source.source, source.sourceLanguage!, source.definition, roles);
      const missing = [...new Set(refs.filter(role => role.missing).map(({ roleId }) => roleId))];
      if (missing.length) throw new Error(`请先把缺失角色映射到已保存角色：${missing.join('、')}`);
      const digest = createHash('sha256').update(source.sourceLanguage === 'langx'
        ? JSON.stringify([source.yaml, source.source]) : source.yaml).digest('hex');
      signal?.throwIfAborted();
      return mutate(async registry => {
        const parentSessionId = typeof input.sessionId === 'string' ? input.sessionId : '';
        if (parentSessionId) assertMainSession(parentSessionId);
        if (action === 'update') {
          if (typeof input.id !== 'string' || !/^[\da-f-]{36}$/i.test(input.id)) throw new Error('工作流资料库项目无效');
          const entry = registry.entries.find(({ id }) => id === input.id);
          if (!entry) throw new Error('找不到要修改的工作流');
          if (typeof input.expectedDigest !== 'string' || input.expectedDigest !== entry.digest) throw new Error('工作流已在其他窗口更新，请重新载入后再修改');
          const conflict = registry.entries.find(candidate => candidate.id !== entry.id && candidate.name === source.definition.id);
          if (conflict) throw new Error(`工作流 ID ${source.definition.id} 已存在`);
          entry.name = source.definition.id;
          entry.stateCount = Object.keys(source.definition.states).length;
          entry.stepCount = Object.values(source.definition.states).reduce((count, state) => count + state.steps.length, 0);
          entry.savedAt = new Date().toISOString();
          entry.source = source.yaml;
          entry.langxSource = source.sourceLanguage === 'langx' ? source.source : undefined;
          entry.digest = digest;
          return { item: publicItem(entry), duplicate: false };
        }
        const conflict = registry.entries.find(entry => entry.name === source.definition.id);
        if (conflict) throw new Error(`工作流 ID ${source.definition.id} 已存在`);
        const entry: StoredEntry = {
          id: randomUUID(), name: source.definition.id,
          stateCount: Object.keys(source.definition.states).length,
          stepCount: Object.values(source.definition.states).reduce((count, state) => count + state.steps.length, 0),
          savedAt: new Date().toISOString(), source: source.yaml,
          ...(source.sourceLanguage === 'langx' ? { langxSource: source.source } : {}), digest,
        };
        registry.entries.unshift(entry);
        return { item: publicItem(entry), duplicate: false };
      });
    }
    if (action === 'save') {
      const { id, parentSessionId } = (raw ?? {}) as { id?: unknown; parentSessionId?: unknown };
      if (typeof id !== 'string' || typeof parentSessionId !== 'string') throw new Error('请提供运行版本和主会话');
      signal?.throwIfAborted();
      assertMainSession(parentSessionId);
      const result = await saveFromRun(id, parentSessionId);
      signal?.throwIfAborted();
      return result;
    }
    if (action === 'stage') {
      const { id, sessionId } = (raw ?? {}) as { id?: unknown; sessionId?: unknown };
      if (typeof id !== 'string' || typeof sessionId !== 'string') throw new Error('请选择工作流版本及主会话');
      assertMainSession(sessionId);
      await getSaved(id);
      signal?.throwIfAborted();
      assertMainSession(sessionId);
      const attached = staged.get(sessionId) ?? new Set<string>();
      attached.add(id);
      staged.set(sessionId, attached);
      return { id };
    }
    if (action === 'get') {
      const { id } = (raw ?? {}) as { id?: unknown };
      return getSaved(typeof id === 'string' ? id : '');
    }
    if (action !== 'list') throw new Error('未知的工作流资料库操作');
    const { entries } = await read();
    return entries.map(publicItem);
  }

  async function getStaged(sessionId: string, id: string) {
    assertMainSession(sessionId);
    if (!staged.get(sessionId)?.has(id)) throw new Error('请先在「工作流」资料库把该版本带入当前对话');
    return getSaved(id);
  }

  return { dispatch, getStaged };
}
