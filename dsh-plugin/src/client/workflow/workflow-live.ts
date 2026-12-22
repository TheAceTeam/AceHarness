import type { AgentActivity, AgentActivityUpdate, AgentTimelineEvent } from '../../shared/agent-activity.js';
import type { WorkflowRunSummary, WorkflowSummarySnapshot, WorkflowSummaryUpdate } from '../../shared/workflow-types.js';
import type { OpcBoardSnapshot } from '../../shared/opc-types.js';

type ErrorKey = 'dashboard.invalidSnapshot' | 'dashboard.invalidUpdate' | 'dashboard.reconnecting';
const empty: WorkflowRunSummary[] = [];
const emptyBoard: OpcBoardSnapshot = { tasks: [], designLocks: [], blockers: [] };
type OpcBoard = OpcBoardSnapshot & { sessionId: string };
export type LiveAgentActivity = { sessionId: string; activity: AgentActivity };

function isTimelineEvent(value: unknown): value is AgentTimelineEvent {
  if (!value || typeof value !== 'object') return false;
  const event = value as Partial<AgentTimelineEvent>;
  return Number.isSafeInteger(event.id) && typeof event.sessionId === 'string'
    && typeof event.at === 'number' && typeof event.label === 'string'
    && (event.kind === 'message' || event.kind === 'tool-call' || event.kind === 'tool-result');
}

function readBoard(value: unknown): OpcBoardSnapshot | undefined {
  if (Array.isArray(value)) return { ...emptyBoard, tasks: value };
  if (!value || typeof value !== 'object' || !('tasks' in value) || !Array.isArray(value.tasks)) return;
  const { tasks } = value;
  const designLocks = 'designLocks' in value ? value.designLocks : emptyBoard.designLocks;
  const blockers = 'blockers' in value ? value.blockers : emptyBoard.blockers;
  if (!Array.isArray(designLocks) || !Array.isArray(blockers)) return;
  if (designLocks.some(lock => typeof lock !== 'string') || blockers.some(blocker => (
    typeof blocker?.id !== 'string' || typeof blocker.summary !== 'string' || typeof blocker.createdAt !== 'string'
    || (blocker.status !== 'open' && blocker.status !== 'resolved')
  ))) return;
  return { tasks, designLocks, blockers };
}

export function createWorkflowLiveStore() {
  let current: { runs: WorkflowRunSummary[]; errorKey?: ErrorKey } = { runs: empty };
  let byParent = new Map<string, WorkflowRunSummary[]>();
  let recentBoards: OpcBoard[] = [];
  let sequence = -1;
  let source: EventSource | undefined;
  const listeners = new Set<() => void>();
  const firstBatchListeners = new Set<(sessionId: string) => void>();
  const boards = new Map<string, OpcBoardSnapshot>();
  const activity = new Map<string, AgentActivity>();
  let activitySnapshot: LiveAgentActivity[] = [];
  let timelineSnapshot: AgentTimelineEvent[] = [];
  const activityListeners = new Set<() => void>();
  const pending = new Map<string, Promise<void>>();
  function publishBoard(id: string, board: OpcBoardSnapshot) {
    boards.set(id, board);
    recentBoards = recentBoards.filter(board => board.sessionId !== id);
    if (board.tasks.length) recentBoards = [{ sessionId: id, ...board }, ...recentBoards].slice(0, 50);
    for (const listener of listeners) listener();
  }

  async function loadBoard(id: string) {
    if (pending.has(id)) return;
    const previous = boards.get(id);
    const request = (async () => {
      const fetchBoard = (action: 'board' | 'tasks') => fetch('/aceflow/opc', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, input: { sessionId: id } }),
      });
      let response = await fetchBoard('board');
      // Earlier hosts serve the same tasks without the board-level metadata.
      if (response.status === 400) response = await fetchBoard('tasks');
      if (!response.ok) return;
      const board = readBoard(await response.json());
      if (board && boards.get(id) === previous) publishBoard(id, board);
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
        const frame: unknown = JSON.parse(event.data);
        if (!Array.isArray(frame)) return;
        const next: OpcBoard[] = [];
        for (const item of frame) {
          const board = readBoard(item);
          if (!board || typeof item?.sessionId !== 'string') return;
          next.push({ sessionId: item.sessionId, ...board });
        }
        recentBoards = next;
        for (const { sessionId, ...board } of next) boards.set(sessionId, board);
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
        activitySnapshot = [...activity].map(([sessionId, value]) => ({ sessionId, activity: value }));
        for (const listener of activityListeners) listener();
      } catch { /* Keep the last valid activity. */ }
    });
    stream.addEventListener('agent-timeline-snapshot', (event: MessageEvent<string>) => {
      if (stream !== source) return;
      try {
        const value: unknown = JSON.parse(event.data);
        if (!Array.isArray(value)) return;
        timelineSnapshot = value.filter((entry): entry is AgentTimelineEvent => isTimelineEvent(entry));
        for (const listener of activityListeners) listener();
      } catch { /* Keep the last valid timeline. */ }
    });
    stream.addEventListener('agent-timeline', (event: MessageEvent<string>) => {
      if (stream !== source) return;
      try {
        const value: unknown = JSON.parse(event.data);
        if (!Array.isArray(value)) return;
        const updates = value.filter((entry): entry is AgentTimelineEvent => isTimelineEvent(entry));
        if (!updates.length) return;
        const ids = new Set(timelineSnapshot.map(entry => entry.id));
        timelineSnapshot = [...timelineSnapshot, ...updates.filter(entry => !ids.has(entry.id))].slice(-500);
        for (const listener of activityListeners) listener();
      } catch { /* Keep the last valid timeline. */ }
    });
    stream.addEventListener('opc', (event: MessageEvent<string>) => {
      if (stream !== source) return;
      try {
        const frame = JSON.parse(event.data);
        const board = readBoard(frame);
        if (!board || typeof frame.sessionId !== 'string') return;
        const { sessionId, firstBatch } = frame;
        publishBoard(sessionId, board);
        if (board.tasks.length && firstBatch === true) {
          for (const listener of firstBatchListeners) listener(sessionId);
        }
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
    subscribeOpcFirstBatch(listener: (sessionId: string) => void) {
      firstBatchListeners.add(listener);
      return () => { firstBatchListeners.delete(listener); };
    },
    runsFor: (sessionId: string) => byParent.get(sessionId) ?? empty,
    opcTasks: (sessionId: string) => boards.get(sessionId)?.tasks ?? emptyBoard.tasks,
    opcBoard: (sessionId: string) => boards.get(sessionId) ?? emptyBoard,
    opcBoards: () => recentBoards,
    loadBoard,
    snapshot: () => current,
    agentActivity: (id?: string) => id ? activity.get(id) : undefined,
    agentActivities: () => activitySnapshot,
    agentTimeline: () => timelineSnapshot,
    subscribeActivity(listener: () => void) {
      activityListeners.add(listener);
      return () => { activityListeners.delete(listener); };
    },
  };
}

export type WorkflowLiveStore = ReturnType<typeof createWorkflowLiveStore>;
