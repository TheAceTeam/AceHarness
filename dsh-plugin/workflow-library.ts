import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { stringify } from 'yaml';
import { compileWorkflow } from './workflow-dsl.js';
import type { WorkflowDefinition } from './workflow-dsl.js';
import type { WorkflowEngine, WorkflowRun } from './workflow-engine.js';

export interface WorkflowLibraryItem {
  id: string;
  name: string;
  stateCount: number;
  stepCount: number;
  savedAt: string;
}

export interface WorkflowLibraryDetail extends WorkflowLibraryItem {
  definition: WorkflowDefinition;
  source: string;
}

interface StoredEntry extends WorkflowLibraryItem {
  source: string;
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

function serialize({ id, initial, maxTransitions, states }: WorkflowDefinition) {
  return stringify({
    version: 1, id, initial, limits: { maxTransitions },
    states: Object.fromEntries(Object.values(states).map((state) => {
      if (state.kind === 'final') return [state.id, { final: state.final }];
      if (state.kind === 'approval') return [state.id, { approval: state.approval, on: state.on }];
      const steps = state.steps.map(({ id, agent, task, dependsOn, output }) => ({
        id, agent, task, dependsOn, ...(output ? { output } : {}),
      }));
      return [state.id, { steps, on: state.on }];
    })),
  }, { lineWidth: 0, aliasDuplicateObjects: false });
}

function publicItem(entry: StoredEntry): WorkflowLibraryItem {
  return { id: entry.id, name: entry.name, stateCount: entry.stateCount, stepCount: entry.stepCount, savedAt: entry.savedAt };
}

function isMissingFile(error: unknown) {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

export function createWorkflowLibrary(
  engine: Pick<WorkflowEngine, 'get'>,
  assertMainSession: (id: string) => void,
  directory: string,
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
        || typeof entry.source !== 'string' || typeof entry.digest !== 'string')) {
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
    return { ...publicItem(entry), definition, source: entry.source };
  }

  async function saveFromRun(id: string, sessionId: string): Promise<{ item: WorkflowLibraryItem; duplicate: boolean }> {
    assertMainSession(sessionId);
    const run: WorkflowRun = await engine.get(id, sessionId);
    if (!run.visits.some(({ attempts }) => attempts.length > 0)) {
      throw new Error('工作流尚未执行任务，不能保存到工作流库');
    }
    const definition = definitionForReuse(run.definition);
    const source = serialize(definition);
    const digest = createHash('sha256').update(source).digest('hex');
    return mutate(async (registry) => {
      assertMainSession(sessionId);
      const duplicate = registry.entries.find((entry) => entry.digest === digest);
      if (duplicate) return { item: publicItem(duplicate), duplicate: true };
      const savedAt = new Date().toISOString();
      const entry: StoredEntry = {
        id: randomUUID(), name: definition.id, stateCount: Object.keys(definition.states).length,
        stepCount: Object.values(definition.states).reduce((count, state) => count + state.steps.length, 0),
        savedAt, source, digest,
      };
      registry.entries.unshift(entry);
      return { item: publicItem(entry), duplicate: false };
    });
  }

  async function dispatch(action: unknown, raw: unknown, signal?: AbortSignal) {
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
