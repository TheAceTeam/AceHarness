import { activityExcerpt, type AgentActivity, type AgentActivityUpdate, type AgentChecklist, type AgentTimelineEvent } from '../shared/agent-activity.js';
import type { NativeAgent } from './native-agent.js';

type StreamFrame = { type: 'start' | 'end' } | {
  type: 'chunk'; time: number; chunk: {
    type: string; index?: number; text?: string;
    block?: { type: string; text?: string; name?: string };
  };
};

export interface AgentActivityContext {
  on(event: 'agent/assistant-stream', handler: (input: { agent: NativeAgent; frame: StreamFrame }) => void): unknown;
  on(event: 'tools/result', handler: (exec: { agent?: NativeAgent; name: string }, result: { isError: boolean; value?: unknown }) => void): unknown;
}

function readChecklist(value: unknown): AgentChecklist | undefined {
  if (typeof value !== 'object' || value === null || !('counts' in value)) return;
  const counts = value.counts;
  if (typeof counts !== 'object' || counts === null) return;
  const { completed, pending, inProgress } = counts as Record<string, unknown>;
  const isCount = (count: unknown): count is number => typeof count === 'number' && Number.isSafeInteger(count) && count >= 0;
  if (!isCount(completed) || !isCount(pending) || !isCount(inProgress)) return;
  const total = completed + pending + inProgress;
  if (Number.isSafeInteger(total)) return { completed, total };
}

export function createAgentActivity(ctx: AgentActivityContext) {
  const active = new Map<string, { text: string; index?: number; checklist?: AgentChecklist }>();
  const latest = new Map<string, AgentActivity>();
  const dirty = new Set<string>();
  const listeners = new Set<(updates: AgentActivityUpdate[]) => void>();
  const timelineListeners = new Set<(events: AgentTimelineEvent[]) => void>();
  const timeline: AgentTimelineEvent[] = [];
  let timelineSequence = 0;
  let pendingTimeline: AgentTimelineEvent[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  function recordTimeline(sessionId: string, event: Omit<AgentTimelineEvent, 'id' | 'sessionId'>) {
    const entry = { ...event, id: ++timelineSequence, sessionId };
    timeline.push(entry);
    pendingTimeline.push(entry);
    if (timeline.length > 500) timeline.splice(0, timeline.length - 500);
    scheduleFlush();
  }
  function scheduleFlush() {
    timer ??= setTimeout(() => {
      timer = undefined;
      const updates: AgentActivityUpdate[] = [...dirty].map(key => [key, latest.get(key)!]);
      const events = pendingTimeline;
      dirty.clear();
      pendingTimeline = [];
      for (const listener of listeners) listener(updates);
      if (events.length) for (const listener of timelineListeners) listener(events);
    }, 300);
  }
  function record(id: string, update: AgentActivity) {
    const checklist = active.get(id)?.checklist;
    latest.delete(id);
    latest.set(id, checklist?.total ? { ...update, checklist } : update);
    while (latest.size > 500) {
      const oldest = latest.keys().next().value!;
      latest.delete(oldest);
      dirty.delete(oldest);
    }
    dirty.add(id);
    scheduleFlush();
  }
  ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    const state = active.get(agent.id);
    if (!state) return;
    if (frame.type !== 'chunk') {
      state.text = '';
      state.index = undefined;
      return;
    }
    const { chunk, time } = frame;
    if (chunk.type === 'text-delta') {
      if (state.index !== chunk.index) state.text = '';
      state.index = chunk.index;
      state.text = (state.text + (chunk.text ?? '')).slice(0, 480);
      const text = activityExcerpt(state.text);
      if (text) record(agent.id, { kind: 'output', at: time, text });
    } else if (chunk.type === 'block-end' && chunk.block?.type === 'text') {
      const text = activityExcerpt(chunk.block.text ?? '');
      if (text) {
        record(agent.id, { kind: 'output', at: time, text });
        recordTimeline(agent.id, { kind: 'message', at: time, label: 'assistant', text });
      }
    } else if (chunk.type === 'block-end' && chunk.block?.type === 'tool-call' && chunk.block.name) {
      record(agent.id, { kind: 'tool', at: time, name: chunk.block.name, status: 'running' });
      recordTimeline(agent.id, { kind: 'tool-call', at: time, label: chunk.block.name, status: 'running' });
    }
  });
  ctx.on('tools/result', ({ agent, name }, { isError, value }) => {
    const state = agent && active.get(agent.id);
    if (!agent || !state) return;
    if (name === 'todo_write' && !isError) {
      const checklist = readChecklist(value);
      if (checklist) state.checklist = checklist;
    }
    const time = Date.now();
    record(agent.id, { kind: 'tool', at: time, name, status: isError ? 'failed' : 'succeeded' });
    recordTimeline(agent.id, { kind: 'tool-result', at: time, label: name, status: isError ? 'failed' : 'succeeded' });
  });
  return {
    track(id: string) {
      active.set(id, { text: '' });
      return () => { active.delete(id); };
    },
    snapshot(): AgentActivityUpdate[] { return [...latest]; },
    timelineSnapshot(): AgentTimelineEvent[] { return [...timeline]; },
    subscribe(listener: (updates: AgentActivityUpdate[]) => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    subscribeTimeline(listener: (events: AgentTimelineEvent[]) => void) {
      timelineListeners.add(listener);
      return () => { timelineListeners.delete(listener); };
    },
    dispose() {
      clearTimeout(timer);
      listeners.clear();
      timelineListeners.clear();
      active.clear();
      latest.clear();
      dirty.clear();
      timeline.length = 0;
      pendingTimeline = [];
    },
  };
}
