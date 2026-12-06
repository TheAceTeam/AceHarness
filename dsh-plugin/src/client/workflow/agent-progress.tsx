import { useEffect, useRef } from 'react';
import { Check, ChevronRight, CircleAlert, Clock3, LoaderCircle, ShieldCheck } from 'lucide-react';
import { translate } from '../locale.js';
import { workflowAgentLabels } from './workflow-status-copy.js';
import type { OpcTaskStatus } from '../../shared/opc-types.js';
import type { WorkflowAgentSummary } from '../../shared/workflow-types.js';
import css from './agent-progress.css';

export function installAgentProgressStyles() {
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
  return () => style.remove();
}

type TaskStatus = OpcTaskStatus | WorkflowAgentSummary['status'];
const symbols = {
  running: LoaderCircle, pending: Clock3, review: ShieldCheck, succeeded: Check, failed: CircleAlert,
  interrupted: CircleAlert, cancelled: ChevronRight,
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
  const title = translate(status === 'review' ? 'tasks.review' : workflowAgentLabels[status]);
  return <span ref={ref} className="af-task-signal" data-status={status} aria-label={label ? undefined : title}>
    <span className="af-task-emblem"><Icon size={12} aria-hidden /></span>{label ? title : null}
  </span>;
}

export function TaskProgress({ states, label }: { states: readonly TaskStatus[]; label: string }) {
  return <div className="af-task-progress" role="img" aria-label={label}>
    {states.map((status, index) => <i key={index} data-status={status} />)}
  </div>;
}
