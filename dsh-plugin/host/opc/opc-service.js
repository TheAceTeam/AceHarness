import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { activityExcerpt } from "../../shared/agent-activity.js";
import { defaultRoleAvatar } from "../../shared/types.js";
import { resolveNativeWorkspace } from "../native-agent.js";
import { readDesignLocks, readWorkflowRoute } from "../workflow/workflow-dsl.js";
import { readTasklistDeliverables, recordBlocker, resolveBlocker } from "../tasklist.js";
const taskId = /^[a-z][a-z0-9-]{0,63}$/u;
function required(value, name, max = 8e3) {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error(`Provide a valid ${name}.`);
  return value.trim();
}
function createOpcService(ctx, directory, dependencies) {
  const queues = /* @__PURE__ */ new Map();
  const dispatching = /* @__PURE__ */ new Set();
  const live = /* @__PURE__ */ new Set();
  const listeners = /* @__PURE__ */ new Set();
  const lifetime = new AbortController();
  const executions = /* @__PURE__ */ new Set();
  const boardTasks = (tasks) => tasks.map(({ output, ...task }) => ({
    ...task,
    roleAvatar: task.roleAvatar ?? defaultRoleAvatar(task.roleId),
    ...output ? { resultPreview: activityExcerpt(output) } : {}
  }));
  function file(sessionId) {
    if (!/^[a-zA-Z0-9_-]{1,120}$/u.test(sessionId)) throw new Error("Invalid task session.");
    return join(directory, sessionId + ".json");
  }
  async function read(sessionId) {
    try {
      const stored = JSON.parse(await readFile(file(sessionId), "utf8"));
      const board = Array.isArray(stored) ? { tasks: stored, designLocks: [], blockers: [] } : stored;
      board.tasks = board.tasks.map((task) => task.status === "running" && !live.has(sessionId + "/" + task.id) ? { ...task, status: "interrupted" } : task);
      return board;
    } catch (error) {
      if (error.code === "ENOENT") return { tasks: [], designLocks: [], blockers: [] };
      throw error;
    }
  }
  function change(sessionId, fn) {
    const job = (queues.get(sessionId) ?? Promise.resolve()).catch(() => {
    }).then(async () => {
      const board = await read(sessionId);
      const wasEmpty = board.tasks.length === 0;
      const outcome = fn(board);
      await mkdir(directory, { recursive: true });
      const path = file(sessionId);
      const tmp = path + "." + randomUUID();
      try {
        await writeFile(tmp, JSON.stringify(board), { mode: 384 });
        await rename(tmp, path);
      } finally {
        await rm(tmp, { force: true });
      }
      const firstBatch = wasEmpty && board.tasks.length > 0;
      const snapshot = { ...board, tasks: boardTasks(board.tasks) };
      for (const listener of listeners) listener(sessionId, snapshot, firstBatch);
      return outcome;
    });
    queues.set(sessionId, job);
    void job.finally(() => {
      if (queues.get(sessionId) === job) queues.delete(sessionId);
    }).catch(() => {
    });
    return job;
  }
  function find(tasks, id) {
    const task = tasks.find((task2) => task2.id === id);
    if (!task) throw new Error(`Unknown task ${id}.`);
    return task;
  }
  async function execute(agent, args, signal) {
    const sessionId = agent.id;
    signal.throwIfAborted();
    if (args.action === "list") return (await read(sessionId)).tasks;
    if (args.action === "board") return read(sessionId);
    if (args.action === "record_blocker") {
      const summary = required(args.summary, "blocker summary");
      const id2 = args.taskId === void 0 ? void 0 : required(args.taskId, "task ID", 64);
      return change(sessionId, ({ tasks, blockers }) => {
        signal.throwIfAborted();
        if (id2) find(tasks, id2);
        return recordBlocker(blockers, summary, { taskId: id2 });
      });
    }
    if (args.action === "resolve_blocker") {
      const id2 = required(args.blockerId, "blocker ID", 120);
      const resolution = required(args.resolution, "blocker resolution");
      return change(sessionId, ({ blockers }) => {
        signal.throwIfAborted();
        return resolveBlocker(blockers, id2, resolution);
      });
    }
    if (args.action === "plan") {
      const designLocks = args.designLocks === void 0 ? void 0 : readDesignLocks(args.designLocks, "designLocks");
      const entries = args.tasks === void 0 ? [] : args.tasks;
      if (!Array.isArray(entries) || entries.length > 30 || !entries.length && !designLocks) {
        throw new Error("Provide planned tasks (up to 30 per call) or confirmed design locks.");
      }
      if (entries.length) {
        const producers = new Set(entries.map((item) => required(item?.id, "task ID", 64)));
        readTasklistDeliverables(args.deliverables, producers);
      }
      const additions = await Promise.all(entries.map(async (item) => {
        const id2 = required(item?.id, "task ID", 64);
        if (!taskId.test(id2)) throw new Error("Task IDs use lowercase letters, numbers and hyphens.");
        const role = await dependencies.getRole(required(item.roleId, "saved role ID", 120));
        const dependsOn = item.dependsOn ?? [];
        if (!Array.isArray(dependsOn) || dependsOn.some((id3) => typeof id3 !== "string" || !taskId.test(id3))) throw new Error("Invalid task dependencies.");
        return {
          id: id2,
          title: required(item.title, "title", 180),
          roleId: role.id,
          roleName: role.name,
          roleAvatar: role.avatar,
          scope: required(item.scope, "task scope"),
          acceptance: required(item.acceptance, "acceptance criteria"),
          deliverable: required(item.deliverable, "expected deliverable", 2e3),
          dependsOn: [...new Set(dependsOn)],
          status: "pending"
        };
      }));
      return change(sessionId, (board) => {
        signal.throwIfAborted();
        const { tasks } = board;
        const byId = new Map(tasks.map((task) => [task.id, task]));
        for (const task of additions) {
          if (byId.has(task.id)) throw new Error(`Task ${task.id} already exists.`);
          byId.set(task.id, task);
        }
        const visited = /* @__PURE__ */ new Set();
        const checking = /* @__PURE__ */ new Set();
        function verify(id2) {
          if (visited.has(id2)) return;
          const task = byId.get(id2);
          if (!task || checking.has(id2)) throw new Error(`Missing or cyclic dependency ${id2}.`);
          checking.add(id2);
          for (const dependency of task.dependsOn) verify(dependency);
          checking.delete(id2);
          visited.add(id2);
        }
        for (const task of additions) verify(task.id);
        tasks.push(...additions);
        if (designLocks) board.designLocks = designLocks;
        return additions;
      });
    }
    const id = required(args.taskId, "task ID", 64);
    if (args.action === "review") {
      const evidence = required(args.evidence, "review evidence");
      if (typeof args.passed !== "boolean") throw new Error("Specify whether validation passed.");
      return change(sessionId, ({ tasks }) => {
        signal.throwIfAborted();
        const task = find(tasks, id);
        if (task.status !== "review") throw new Error("Only work awaiting review can be accepted or returned.");
        task.status = args.passed ? "succeeded" : "failed";
        task.evidence = evidence;
        task.reviewedAt = (/* @__PURE__ */ new Date()).toISOString();
        return task;
      });
    }
    if (args.action !== "dispatch") throw new Error("Unknown task action.");
    const route = args.route === void 0 ? agent.model?.current() : readWorkflowRoute(args.route, "route");
    if (!route) throw new Error("Select an available DSH model.");
    const key = sessionId + "/" + id;
    if (dispatching.has(key)) throw new Error(`Task ${id} is already running.`);
    dispatching.add(key);
    try {
      const current = find((await read(sessionId)).tasks, id);
      const [role, cwd] = await Promise.all([
        dependencies.getRole(current.roleId),
        resolveNativeWorkspace(ctx, sessionId, signal),
        dependencies.validateRoute(route)
      ]);
      const { task, inputs, previousAttempt, designLocks } = await change(sessionId, ({ tasks, designLocks: designLocks2 }) => {
        signal.throwIfAborted();
        const task2 = find(tasks, id);
        if (!["pending", "failed", "interrupted"].includes(task2.status)) throw new Error(`Task ${id} cannot be dispatched in its current state.`);
        const inputs2 = task2.dependsOn.map((dependency) => find(tasks, dependency));
        if (inputs2.some((input) => input.status !== "succeeded")) throw new Error(`Accept the dependencies of ${id} before dispatching it.`);
        const previousAttempt2 = { output: task2.output, evidence: task2.evidence, error: task2.error };
        if (task2.sessionId) {
          (task2.previousAttempts ??= []).push({
            sessionId: task2.sessionId,
            roleName: task2.roleName,
            roleAvatar: task2.roleAvatar ?? defaultRoleAvatar(task2.roleId),
            status: task2.status,
            route: task2.route,
            finishedAt: task2.finishedAt,
            evidence: task2.evidence,
            error: task2.error
          });
        }
        live.add(key);
        Object.assign(task2, {
          status: "running",
          roleName: role.name,
          roleAvatar: role.avatar,
          route,
          startedAt: (/* @__PURE__ */ new Date()).toISOString(),
          finishedAt: void 0,
          reviewedAt: void 0,
          sessionId: void 0,
          output: void 0,
          evidence: void 0,
          error: void 0
        });
        return { task: task2, inputs: inputs2, previousAttempt: previousAttempt2, designLocks: designLocks2 };
      });
      const childId = randomUUID();
      const untrack = dependencies.trackActivity(childId);
      try {
        const result = await dependencies.runChild({
          provider: "spawn",
          childId,
          parent: agent,
          cwd,
          signal,
          delivery: "caller",
          label: `${role.name} \xB7 ${task.title}`,
          agentPreset: "standard",
          agentOptions: route,
          prompt: [{ type: "text", text: [
            `Role: ${role.name}`,
            role.systemPrompt,
            `Task: ${task.title}
Scope: ${task.scope}
Acceptance: ${task.acceptance}`,
            task.deliverable && `Deliverable: ${task.deliverable}`,
            designLocks.length && `Confirmed design locks:
${JSON.stringify(designLocks)}`,
            inputs.length && `Accepted dependencies:
${JSON.stringify(inputs.map(({ id: id2, output, evidence }) => ({ id: id2, output, evidence })))}`,
            (previousAttempt.evidence || previousAttempt.error) && `Previous attempt to address:
${JSON.stringify(previousAttempt)}`,
            "Carry out only the assigned scope. Return the deliverables, validation evidence, and blockers to the coordinator."
          ].filter(Boolean).join("\n\n") }]
        }, (child) => change(sessionId, ({ tasks }) => {
          find(tasks, id).sessionId = child;
        }), role.skills);
        return await change(sessionId, ({ tasks }) => Object.assign(find(tasks, id), {
          status: "review",
          output: result.output.slice(0, 1e4),
          finishedAt: (/* @__PURE__ */ new Date()).toISOString()
        }));
      } catch (cause) {
        const error = cause instanceof Error ? cause.message : String(cause);
        return await change(sessionId, ({ tasks }) => Object.assign(find(tasks, id), {
          status: signal.aborted ? "interrupted" : "failed",
          error,
          finishedAt: (/* @__PURE__ */ new Date()).toISOString()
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
    execute(agent, args, signal) {
      const job = execute(agent, args, AbortSignal.any([signal, lifetime.signal]));
      executions.add(job);
      void job.finally(() => {
        executions.delete(job);
      }).catch(() => {
      });
      return job;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async recentBoards() {
      const names = await readdir(directory).catch((error) => {
        if (error.code === "ENOENT") return [];
        throw error;
      });
      const entries = await Promise.all(names.filter((name) => /^[a-zA-Z0-9_-]{1,120}\.json$/u.test(name)).map(async (name) => ({ sessionId: name.slice(0, -5), time: (await stat(join(directory, name))).mtimeMs })));
      entries.sort((a, b) => b.time - a.time);
      const boards = await Promise.allSettled(entries.slice(0, 50).map(async ({ sessionId }) => {
        const board = await read(sessionId);
        return { sessionId, ...board, tasks: boardTasks(board.tasks) };
      }));
      return boards.flatMap((board) => board.status === "fulfilled" ? [board.value] : []);
    },
    async dispose() {
      lifetime.abort();
      await Promise.allSettled(executions);
      listeners.clear();
    },
    async dispatch(action, input) {
      if (action !== "tasks" && action !== "board" || typeof input !== "object" || input === null || !("sessionId" in input)) throw new Error("Unknown task request.");
      const board = await read(required(input.sessionId, "session ID", 120));
      const tasks = boardTasks(board.tasks);
      return action === "tasks" ? tasks : { ...board, tasks };
    }
  };
}
export {
  createOpcService
};
