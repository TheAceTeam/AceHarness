import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { OpcBoardSnapshot, OpcTask } from '../../shared/opc-types.js';
import { activityExcerpt } from '../../shared/agent-activity.js';
import { defaultRoleAvatar, type Role } from '../../shared/types.js';
import { resolveNativeWorkspace, type NativeAgent, type NativeChildRunner, type NativeExecutionContext } from '../native-agent.js';
import { readDesignLocks, readWorkflowRoute } from '../workflow/workflow-dsl.js';
import { readTasklistDeliverables, recordBlocker, resolveBlocker } from '../tasklist.js';

type Action = Record<string, unknown>;
const taskId = /^[a-z][a-z0-9-]{0,63}$/u;
type BoardListener = (sessionId: string, board: OpcBoardSnapshot, firstBatch: boolean) => void;

function required(value: unknown, name: string, max = 8000) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`Provide a valid ${name}.`);
  return value.trim();
}

export function createOpcService(ctx: NativeExecutionContext, directory: string, dependencies: {
  getRole(id: string): Promise<Role>;
  validateRoute(route: ReturnType<typeof readWorkflowRoute>): Promise<void>;
  trackActivity(id: string): () => void;
  runChild: NativeChildRunner;
}) {
  const queues = new Map<string, Promise<unknown>>();
  const dispatching = new Set<string>();
  const live = new Set<string>();
  const listeners = new Set<BoardListener>();
  const lifetime = new AbortController();
  const executions = new Set<Promise<unknown>>();
  const boardTasks = (tasks: OpcTask[]) => tasks.map(({ output, ...task }) => ({
    ...task, roleAvatar: task.roleAvatar ?? defaultRoleAvatar(task.roleId),
    ...(output ? { resultPreview: activityExcerpt(output) } : {}),
  }));
  function file(sessionId: string) {
    if (!/^[a-zA-Z0-9_-]{1,120}$/u.test(sessionId)) throw new Error('Invalid task session.');
    return join(directory, sessionId + '.json');
  }
  async function read(sessionId: string): Promise<OpcBoardSnapshot> {
    try {
      const stored = JSON.parse(await readFile(file(sessionId), 'utf8')) as OpcTask[] | OpcBoardSnapshot;
      const board = Array.isArray(stored) ? { tasks: stored, designLocks: [], blockers: [] } : stored;
      board.tasks = board.tasks.map(task => task.status === 'running' && !live.has(sessionId + '/' + task.id)
        ? { ...task, status: 'interrupted' } : task);
      return board;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { tasks: [], designLocks: [], blockers: [] };
      throw error;
    }
  }
  function change<T>(sessionId: string, fn: (board: OpcBoardSnapshot) => T): Promise<T> {
    const job = (queues.get(sessionId) ?? Promise.resolve()).catch(() => {}).then(async () => {
      const board = await read(sessionId);
      const wasEmpty = board.tasks.length === 0;
      const outcome = fn(board);
      await mkdir(directory, { recursive: true });
      const path = file(sessionId);
      const tmp = path + '.' + randomUUID();
      try {
        await writeFile(tmp, JSON.stringify(board), { mode: 0o600 });
        await rename(tmp, path);
      } finally { await rm(tmp, { force: true }); }
      const firstBatch = wasEmpty && board.tasks.length > 0;
      const snapshot = { ...board, tasks: boardTasks(board.tasks) };
      for (const listener of listeners) listener(sessionId, snapshot, firstBatch);
      return outcome;
    });
    queues.set(sessionId, job);
    void job.finally(() => { if (queues.get(sessionId) === job) queues.delete(sessionId); }).catch(() => {});
    return job;
  }
  function find(tasks: OpcTask[], id: string) {
    const task = tasks.find(task => task.id === id);
    if (!task) throw new Error(`Unknown task ${id}.`);
    return task;
  }
  async function execute(agent: NativeAgent, args: Action, signal: AbortSignal) {
    const sessionId = agent.id;
    signal.throwIfAborted();
    if (args.action === 'list') return (await read(sessionId)).tasks;
    if (args.action === 'board') return read(sessionId);
    if (args.action === 'record_blocker') {
      const summary = required(args.summary, 'blocker summary');
      const id = args.taskId === undefined ? undefined : required(args.taskId, 'task ID', 64);
      return change(sessionId, ({ tasks, blockers }) => {
        signal.throwIfAborted();
        if (id) find(tasks, id);
        return recordBlocker(blockers, summary, { taskId: id });
      });
    }
    if (args.action === 'resolve_blocker') {
      const id = required(args.blockerId, 'blocker ID', 120);
      const resolution = required(args.resolution, 'blocker resolution');
      return change(sessionId, ({ blockers }) => {
        signal.throwIfAborted();
        return resolveBlocker(blockers, id, resolution);
      });
    }
    if (args.action === 'plan') {
      const designLocks = args.designLocks === undefined ? undefined : readDesignLocks(args.designLocks, 'designLocks');
      const entries = args.tasks === undefined ? [] : args.tasks;
      if (!Array.isArray(entries) || entries.length > 30 || (!entries.length && !designLocks)) {
        throw new Error('Provide planned tasks (up to 30 per call) or confirmed design locks.');
      }
      if (entries.length) {
        const producers = new Set(entries.map(item => required(item?.id, 'task ID', 64)));
        readTasklistDeliverables(args.deliverables, producers);
      }
      const additions = await Promise.all(entries.map(async (item: Action): Promise<OpcTask> => {
        const id = required(item?.id, 'task ID', 64);
        if (!taskId.test(id)) throw new Error('Task IDs use lowercase letters, numbers and hyphens.');
        const role = await dependencies.getRole(required(item.roleId, 'saved role ID', 120));
        const dependsOn = item.dependsOn ?? [];
        if (!Array.isArray(dependsOn) || dependsOn.some(id => typeof id !== 'string' || !taskId.test(id))) throw new Error('Invalid task dependencies.');
        return { id, title: required(item.title, 'title', 180), roleId: role.id, roleName: role.name, roleAvatar: role.avatar,
          scope: required(item.scope, 'task scope'), acceptance: required(item.acceptance, 'acceptance criteria'),
          deliverable: required(item.deliverable, 'expected deliverable', 2000),
          dependsOn: [...new Set<string>(dependsOn)], status: 'pending' };
      }));
      return change(sessionId, board => {
        signal.throwIfAborted();
        const { tasks } = board;
        const byId = new Map(tasks.map(task => [task.id, task]));
        for (const task of additions) {
          if (byId.has(task.id)) throw new Error(`Task ${task.id} already exists.`);
          byId.set(task.id, task);
        }
        const visited = new Set<string>();
        const checking = new Set<string>();
        function verify(id: string) {
          if (visited.has(id)) return;
          const task = byId.get(id);
          if (!task || checking.has(id)) throw new Error(`Missing or cyclic dependency ${id}.`);
          checking.add(id);
          for (const dependency of task.dependsOn) verify(dependency);
          checking.delete(id);
          visited.add(id);
        }
        for (const task of additions) verify(task.id);
        tasks.push(...additions);
        if (designLocks) board.designLocks = designLocks;
        return additions;
      });
    }
    const id = required(args.taskId, 'task ID', 64);
    if (args.action === 'review') {
      const evidence = required(args.evidence, 'review evidence');
      if (typeof args.passed !== 'boolean') throw new Error('Specify whether validation passed.');
      return change(sessionId, ({ tasks }) => {
        signal.throwIfAborted();
        const task = find(tasks, id);
        if (task.status !== 'review') throw new Error('Only work awaiting review can be accepted or returned.');
        task.status = args.passed ? 'succeeded' : 'failed';
        task.evidence = evidence;
        task.reviewedAt = new Date().toISOString();
        return task;
      });
    }
    if (args.action !== 'dispatch') throw new Error('Unknown task action.');
    const route = args.route === undefined ? agent.model?.current() : readWorkflowRoute(args.route, 'route');
    if (!route) throw new Error('Select an available DSH model.');
    const key = sessionId + '/' + id;
    if (dispatching.has(key)) throw new Error(`Task ${id} is already running.`);
    dispatching.add(key);
    try {
      const current = find((await read(sessionId)).tasks, id);
      const [role, cwd] = await Promise.all([
        dependencies.getRole(current.roleId), resolveNativeWorkspace(ctx, sessionId, signal), dependencies.validateRoute(route),
      ]);
      const { task, inputs, previousAttempt, designLocks } = await change(sessionId, ({ tasks, designLocks }) => {
        signal.throwIfAborted();
        const task = find(tasks, id);
        if (!['pending', 'failed', 'interrupted'].includes(task.status)) throw new Error(`Task ${id} cannot be dispatched in its current state.`);
        const inputs = task.dependsOn.map(dependency => find(tasks, dependency));
        if (inputs.some(input => input.status !== 'succeeded')) throw new Error(`Accept the dependencies of ${id} before dispatching it.`);
        const previousAttempt = { output: task.output, evidence: task.evidence, error: task.error };
        if (task.sessionId) {
          (task.previousAttempts ??= []).push({
            sessionId: task.sessionId, roleName: task.roleName,
            roleAvatar: task.roleAvatar ?? defaultRoleAvatar(task.roleId),
            status: task.status, route: task.route, finishedAt: task.finishedAt,
            evidence: task.evidence, error: task.error,
          });
        }
        live.add(key);
        Object.assign(task, { status: 'running', roleName: role.name, roleAvatar: role.avatar,
          route, startedAt: new Date().toISOString(), finishedAt: undefined, reviewedAt: undefined,
          sessionId: undefined, output: undefined, evidence: undefined, error: undefined });
        return { task, inputs, previousAttempt, designLocks };
      });
      const childId = randomUUID();
      const untrack = dependencies.trackActivity(childId);
      try {
        const result = await dependencies.runChild({
          provider: 'spawn', childId, parent: agent, cwd, signal, delivery: 'caller',
          label: `${role.name} · ${task.title}`, agentPreset: 'standard', agentOptions: route,
          prompt: [{ type: 'text', text: [
            `Role: ${role.name}`, role.systemPrompt,
            `Task: ${task.title}\nScope: ${task.scope}\nAcceptance: ${task.acceptance}`,
            task.deliverable && `Deliverable: ${task.deliverable}`,
            designLocks.length && `Confirmed design locks:\n${JSON.stringify(designLocks)}`,
            inputs.length && `Accepted dependencies:\n${JSON.stringify(inputs.map(({ id, output, evidence }) => ({ id, output, evidence })))}`,
            (previousAttempt.evidence || previousAttempt.error) && `Previous attempt to address:\n${JSON.stringify(previousAttempt)}`,
            'Carry out only the assigned scope. Return the deliverables, validation evidence, and blockers to the coordinator.',
          ].filter(Boolean).join('\n\n') }],
        }, child => change(sessionId, ({ tasks }) => { find(tasks, id).sessionId = child; }), role.skills);
        return await change(sessionId, ({ tasks }) => Object.assign(find(tasks, id), {
          status: 'review', output: result.output.slice(0, 10000), finishedAt: new Date().toISOString(),
        }));
      } catch (cause) {
        const error = cause instanceof Error ? cause.message : String(cause);
        return await change(sessionId, ({ tasks }) => Object.assign(find(tasks, id), {
          status: signal.aborted ? 'interrupted' : 'failed', error, finishedAt: new Date().toISOString(),
        }));
      } finally {
        untrack();
      }
    } finally {
      live.delete(key);
      dispatching.delete(key);
    }
  }

  return {
    execute(agent: NativeAgent, args: Action, signal: AbortSignal) {
      const job = execute(agent, args, AbortSignal.any([signal, lifetime.signal]));
      executions.add(job);
      void job.finally(() => { executions.delete(job); }).catch(() => {});
      return job;
    },
    subscribe(listener: BoardListener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async recentBoards() {
      const names = await readdir(directory).catch((error) => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
        throw error;
      });
      const entries = await Promise.all(names.filter(name => /^[a-zA-Z0-9_-]{1,120}\.json$/u.test(name))
        .map(async name => ({ sessionId: name.slice(0, -5), time: (await stat(join(directory, name))).mtimeMs })));
      entries.sort((a, b) => b.time - a.time);
      const boards = await Promise.allSettled(entries.slice(0, 50).map(async ({ sessionId }) => {
        const board = await read(sessionId);
        return { sessionId, ...board, tasks: boardTasks(board.tasks) };
      }));
      return boards.flatMap(board => board.status === 'fulfilled' ? [board.value] : []);
    },
    async dispose() {
      lifetime.abort();
      await Promise.allSettled(executions);
      listeners.clear();
    },
    async dispatch(action: unknown, input: unknown) {
      if ((action !== 'tasks' && action !== 'board') || typeof input !== 'object' || input === null || !('sessionId' in input)) throw new Error('Unknown task request.');
      const board = await read(required(input.sessionId, 'session ID', 120));
      const tasks = boardTasks(board.tasks);
      return action === 'tasks' ? tasks : { ...board, tasks };
    },
  };
}
