import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Check, ChevronRight, CircleAlert, Clock3, LoaderCircle, ShieldCheck } from 'lucide-react';
import { translate } from '../locale.js';
import { workflowAgentLabels, workflowRunLabels } from './workflow-status-copy.js';
import type { OpcTaskStatus } from '../../shared/opc-types.js';
import type { WorkflowAgentSummary } from '../../shared/workflow-types.js';
import type { WorkflowLiveStore } from './workflow-live.js';
import css from './agent-progress.css';

export function installAgentProgressStyles() {
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
  return () => style.remove();
}

type TaskStatus = OpcTaskStatus | WorkflowAgentSummary['status'] | 'waiting_approval' | 'cancelling';
const symbols = {
  running: LoaderCircle, pending: Clock3, review: ShieldCheck, succeeded: Check, failed: CircleAlert,
  interrupted: CircleAlert, cancelled: ChevronRight, waiting_approval: ShieldCheck, cancelling: LoaderCircle,
};

export function TaskSignal({ status, label = true }: { status: TaskStatus; label?: boolean }) {
  const previous = useRef(status);
  const ref = useRef<HTMLSpanElement>(null);
  const Icon = symbols[status];
  useEffect(() => {
    if (previous.current === status) return;
    previous.current = status;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const animation = ref.current?.animate([
      { clipPath: 'inset(0 90% 0 0)', opacity: .35, filter: 'brightness(1.6)' },
      { clipPath: 'inset(0)', opacity: 1, filter: 'brightness(1.2)', offset: .7 },
      { clipPath: 'inset(0)', opacity: 1, filter: 'brightness(1)' },
    ], { duration: 440, easing: 'cubic-bezier(.2,.8,.2,1)' });
    return () => animation?.cancel();
  }, [status]);
  const title = translate(status === 'review' ? 'tasks.review' : status === 'waiting_approval' || status === 'cancelling'
    ? workflowRunLabels[status] : workflowAgentLabels[status]);
  return <span ref={ref} className="af-task-signal" data-status={status} aria-label={label ? undefined : title}>
    <span className="af-task-emblem"><Icon size={12} aria-hidden /></span>{label ? title : null}
  </span>;
}

export function TaskProgress({ states, label }: { states: readonly TaskStatus[]; label: string }) {
  const indeterminate = states.length === 1 && states[0] === 'running';
  return <span className="af-task-progress" role={indeterminate ? 'progressbar' : 'img'} aria-label={label}>
    {states.map((status, index) => <i key={index} data-status={status} />)}
  </span>;
}

export function AgentChecklistProgress({ live, sessionId, status, label }: {
  live: WorkflowLiveStore; sessionId?: string; status: TaskStatus; label: string;
}) {
  const checklist = useSyncExternalStore(live.subscribeActivity, () =>
    status === 'running' ? live.agentActivity(sessionId)?.checklist : undefined);
  if (!checklist?.total) return <TaskProgress states={[status]} label={label} />;
  const { completed, total } = checklist;
  const progressLabel = translate('dashboard.taskProgress', { p0: completed, p1: total });
  return <span className="af-agent-checklist">
    <progress value={completed} max={total} aria-label={progressLabel} />
    <span aria-hidden="true">{completed}/{total}</span>
  </span>;
}
