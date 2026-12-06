export type AgentActivity =
  | { kind: 'output'; at: number; text: string }
  | { kind: 'tool'; at: number; name: string; status: 'running' | 'succeeded' | 'failed' };

export type AgentActivityUpdate = [sessionId: string, activity: AgentActivity];

export function activityExcerpt(text: string) {
  return text.trim().replace(/\s+/gu, ' ').slice(0, 240);
}
