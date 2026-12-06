import type { AgentActivity, AgentActivityUpdate } from '../../shared/agent-activity.js';
import type { WorkflowRunSummary, WorkflowSummarySnapshot, WorkflowSummaryUpdate } from '../../shared/workflow-types.js';
import type { OpcTask } from '../../shared/opc-types.js';

type ErrorKey = 'dashboard.invalidSnapshot' | 'dashboard.invalidUpdate' | 'dashboard.reconnecting';
const empty: WorkflowRunSummary[] = [];
const emptyTasks: OpcTask[] = [];
type OpcBoard = { sessionId: string; tasks: OpcTask[] };

export function createWorkflowLiveStore() {
  let current: { runs: WorkflowRunSummary[]; errorKey?: ErrorKey } = { runs: empty };
  let byParent = new Map<string, WorkflowRunSummary[]>();
  let recentBoards: OpcBoard[] = [];
  let sequence = -1;
  let source: EventSource | undefined;
  const listeners = new Set<() => void>();
  const boards = new Map<string, OpcTask[]>();
  const activity = new Map<string, AgentActivity>();
  const activityListeners = new Set<() => void>();
  const pending = new Map<string, Promise<void>>();
  function publishBoard(id: string, tasks: OpcTask[]) {
    boards.set(id, tasks);
    recentBoards = recentBoards.filter(board => board.sessionId !== id);
    if (tasks.length) recentBoards = [{ sessionId: id, tasks }, ...recentBoards].slice(0, 50);
    for (const listener of listeners) listener();
  }

  async function loadBoard(id: string) {
    if (pending.has(id)) return;
    const previous = boards.get(id);
    const request = (async () => {
      const response = await fetch('/aceflow/opc', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'tasks', input: { sessionId: id } }),
      });
      if (!response.ok) return;
      const tasks: OpcTask[] = await response.json();
      if (Array.isArray(tasks) && boards.get(id) === previous) publishBoard(id, tasks);
    })();
    pending.set(id, request);
    try { await request; } catch { /* Retry on the next stream snapshot. */ }
    finally { pending.delete(id); }
  }

  function publish(runs = current.runs, errorKey?: ErrorKey) {
    if (runs === current.runs && errorKey === current.errorKey) return;
    if (runs !== current.runs) {
      const grouped = new Map<string, WorkflowRunSummary[]>();
      for (const run of runs) {
        const siblings = grouped.get(run.parentSessionId);
        if (siblings) siblings.push(run);
        else grouped.set(run.parentSessionId, [run]);
      }
      for (const [id, group] of grouped) {
        const previous = byParent.get(id);
        if (previous?.length === group.length && group.every((run, index) => previous[index] === run)) grouped.set(id, previous);
      }
      byParent = grouped;
    }
    current = { runs, errorKey };
    for (const listener of listeners) listener();
  }

  function connect() {
    source?.close();
    sequence = -1;
    const stream = new EventSource('/aceflow/workflows/events');
    source = stream;
    stream.addEventListener('snapshot', (event: MessageEvent<string>) => {
      if (stream !== source) return;
      try {
        const frame = JSON.parse(event.data) as WorkflowSummarySnapshot;
        if (!Number.isSafeInteger(frame.sequence) || !Array.isArray(frame.runs)) throw new Error();
        sequence = frame.sequence;
        publish(frame.runs);
        for (const id of boards.keys()) void loadBoard(id);
      } catch { publish(undefined, 'dashboard.invalidSnapshot'); }
    });
    stream.addEventListener('update', (event: MessageEvent<string>) => {
      if (stream !== source) return;
      try {
        const frame = JSON.parse(event.data) as WorkflowSummaryUpdate;
        if (!Number.isSafeInteger(frame.sequence) || typeof frame.runId !== 'string' ||
          !Number.isSafeInteger(frame.revision) || !('summary' in frame) ||
          (frame.summary !== null && (frame.summary?.id !== frame.runId || frame.summary?.revision !== frame.revision))) throw new Error();
        if (frame.sequence <= sequence) return;
        sequence = frame.sequence;
        const previous = current.runs.find(({ id }) => id === frame.runId);
        if (frame.summary && previous && previous.revision >= frame.revision) return;
        const next = current.runs.filter(({ id }) => id !== frame.runId);
        if (frame.summary) next.push(frame.summary);
        next.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        publish(next.slice(0, 50));
      } catch { publish(undefined, 'dashboard.invalidUpdate'); }
    });
    stream.addEventListener('opc-snapshot', (event: MessageEvent<string>) => {
      if (stream !== source) return;
      try {
        const frame: OpcBoard[] = JSON.parse(event.data);
        if (!Array.isArray(frame) || frame.some(board => typeof board?.sessionId !== 'string' || !Array.isArray(board.tasks))) return;
        recentBoards = frame;
        for (const { sessionId, tasks } of frame) boards.set(sessionId, tasks);
        for (const listener of listeners) listener();
      } catch { /* Keep the last valid snapshot. */ }
    });
    stream.addEventListener('error', () => {
      if (stream === source) publish(undefined, 'dashboard.reconnecting');
    });
    stream.addEventListener('agent-activity', (event: MessageEvent<string>) => {
      if (stream !== source) return;
      try {
        const updates = JSON.parse(event.data) as AgentActivityUpdate[];
        for (const [id, value] of updates) {
          activity.delete(id);
          activity.set(id, value);
        }
        while (activity.size > 500) activity.delete(activity.keys().next().value!);
        for (const listener of activityListeners) listener();
      } catch { /* Keep the last valid activity. */ }
    });
    stream.addEventListener('opc', (event: MessageEvent<string>) => {
      if (stream !== source) return;
      try {
        const { sessionId, tasks } = JSON.parse(event.data);
        if (typeof sessionId === 'string' && Array.isArray(tasks)) publishBoard(sessionId, tasks);
      } catch { /* Keep the last valid board. */ }
    });
  }

  return {
    connect() {
      connect();
      return () => { source?.close(); source = undefined; };
    },
    reconnect() { publish(); connect(); },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    runsFor: (sessionId: string) => byParent.get(sessionId) ?? empty,
    opcTasks: (sessionId: string) => boards.get(sessionId) ?? emptyTasks,
    opcBoards: () => recentBoards,
    loadBoard,
    snapshot: () => current,
    agentActivity: (id?: string) => id ? activity.get(id) : undefined,
    subscribeActivity(listener: () => void) {
      activityListeners.add(listener);
      return () => { activityListeners.delete(listener); };
    },
  };
}

export type WorkflowLiveStore = ReturnType<typeof createWorkflowLiveStore>;
