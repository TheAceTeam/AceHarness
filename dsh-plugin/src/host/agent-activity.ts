import { activityExcerpt, type AgentActivity, type AgentActivityUpdate } from '../shared/agent-activity.js';
import type { NativeAgent } from './native-agent.js';

type StreamFrame = { type: 'start' | 'end' } | {
  type: 'chunk'; time: number; chunk: {
    type: string; index?: number; text?: string;
    block?: { type: string; text?: string; name?: string };
  };
};

export interface AgentActivityContext {
  on(event: 'agent/assistant-stream', handler: (input: { agent: NativeAgent; frame: StreamFrame }) => void): unknown;
  on(event: 'tools/result', handler: (exec: { agent?: NativeAgent; name: string }, result: { isError: boolean }) => void): unknown;
}

export function createAgentActivity(ctx: AgentActivityContext) {
  const active = new Map<string, { text: string; index?: number }>();
  const latest = new Map<string, AgentActivity>();
  const dirty = new Set<string>();
  const listeners = new Set<(updates: AgentActivityUpdate[]) => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  function record(id: string, update: AgentActivity) {
    latest.delete(id);
    latest.set(id, update);
    while (latest.size > 500) {
      const oldest = latest.keys().next().value!;
      latest.delete(oldest);
      dirty.delete(oldest);
    }
    dirty.add(id);
    timer ??= setTimeout(() => {
      timer = undefined;
      const updates: AgentActivityUpdate[] = [...dirty].map(key => [key, latest.get(key)!]);
      dirty.clear();
      for (const listener of listeners) listener(updates);
    }, 300);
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
      if (text) record(agent.id, { kind: 'output', at: time, text });
    } else if (chunk.type === 'block-end' && chunk.block?.type === 'tool-call' && chunk.block.name) {
      record(agent.id, { kind: 'tool', at: time, name: chunk.block.name, status: 'running' });
    }
  });
  ctx.on('tools/result', ({ agent, name }, { isError }) => {
    if (agent && active.has(agent.id)) {
      record(agent.id, { kind: 'tool', at: Date.now(), name, status: isError ? 'failed' : 'succeeded' });
    }
  });
  return {
    track(id: string) {
      active.set(id, { text: '' });
      return () => { active.delete(id); };
    },
    snapshot(): AgentActivityUpdate[] { return [...latest]; },
    subscribe(listener: (updates: AgentActivityUpdate[]) => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    dispose() {
      clearTimeout(timer);
      listeners.clear();
      active.clear();
      latest.clear();
      dirty.clear();
    },
  };
}
