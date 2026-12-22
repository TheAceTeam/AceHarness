export type AgentChecklist = { completed: number; total: number };

export type AgentActivity = { checklist?: AgentChecklist } & (
  | { kind: 'output'; at: number; text: string }
  | { kind: 'tool'; at: number; name: string; status: 'running' | 'succeeded' | 'failed' }
);

export type AgentActivityUpdate = [sessionId: string, activity: AgentActivity];

export interface AgentTimelineEvent {
  id: number;
  sessionId: string;
  at: number;
  kind: 'message' | 'tool-call' | 'tool-result';
  label: string;
  text?: string;
  status?: 'running' | 'succeeded' | 'failed';
}

const readableActivityKeys = ['evidence', 'summary', 'result', 'text', 'output', 'content', 'message', 'detail', 'description'];
const activityMetadataKeys = new Set(['type', 'kind', 'id', 'status', 'timestamp', 'at', 'tool', 'model', 'token', 'sequence']);

function extractActivityText(value: unknown, depth = 0): string | undefined {
  if (depth > 5) return;
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return;
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed !== 'string' && (Array.isArray(parsed) || (parsed && typeof parsed === 'object'))) {
        return extractActivityText(parsed, depth + 1);
      }
      if (typeof parsed === 'string') return extractActivityText(parsed, depth + 1);
    } catch { /* Keep ordinary text. */ }
    return text;
  }
  if (Array.isArray(value)) {
    return value.map(item => extractActivityText(item, depth + 1)).filter(Boolean).join(' ') || undefined;
  }
  if (!value || typeof value !== 'object') return;

  const record = value as Record<string, unknown>;
  for (const key of readableActivityKeys) {
    const text = extractActivityText(record[key], depth + 1);
    if (text) return text;
  }
  const values = Object.entries(record)
    .filter(([key]) => !activityMetadataKeys.has(key.toLowerCase()))
    .map(([, entry]) => extractActivityText(entry, depth + 1))
    .filter(Boolean);
  return values.length ? values.join(' ') : undefined;
}

export function activityExcerpt(text: string) {
  const readable = extractActivityText(text) ?? '';
  return readable.trim().replace(/\s+/gu, ' ').slice(0, 240);
}
