import { useSyncExternalStore } from 'react';
import { Braces, MessageSquareText } from 'lucide-react';
import { useCopy } from '../locale.js';
import { activityExcerpt } from '../../shared/agent-activity.js';
import type { WorkflowLiveStore } from './workflow-live.js';

const toolLabels = {
  running: 'activity.toolCall', succeeded: 'activity.toolDone', failed: 'activity.toolError',
} as const;

export function AgentLatestActivity({ live, sessionId, output, running }: {
  live: WorkflowLiveStore; sessionId?: string; output?: string; running?: boolean;
}) {
  const { t, locale } = useCopy();
  const activity = useSyncExternalStore(live.subscribeActivity, () => live.agentActivity(sessionId));
  const summary = activity?.kind === 'tool' ? activity.name
    : activity?.text ? activityExcerpt(activity.text) : (output ? activityExcerpt(output) : undefined);
  if (!summary && !running) return null;
  const label = activity?.kind === 'tool' ? t(toolLabels[activity.status])
    : summary ? t('activity.output') : t('activity.waiting');
  const Icon = activity?.kind === 'tool' ? Braces : MessageSquareText;
  const time = activity && new Date(activity.at);
  return <span className="af-agent-latest" data-active={running} title={summary}>
    <span className="af-agent-latest-meta"><Icon size={12} aria-hidden />{label}
      {time && <time dateTime={time.toISOString()}>{time.toLocaleTimeString(locale)}</time>}</span>
    {summary && <span className="af-agent-latest-text">{summary}</span>}
  </span>;
}
