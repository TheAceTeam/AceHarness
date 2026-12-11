import { Button } from '@deepseek-ai/dsh-client-ui-primitives';
import { ArrowUpRight, CircleAlert, LockKeyhole } from 'lucide-react';
import type { TaskBlocker } from '../../shared/tasklist-types.js';
import { useCopy } from '../locale.js';

export type ExecutionIssue = Pick<TaskBlocker, 'id' | 'summary' | 'taskId' | 'stateId' | 'stepId'> & { createdAt?: string };
export type TaskLocation = Pick<TaskBlocker, 'taskId' | 'stateId' | 'stepId'>;

function RecordTime({ at, locale }: { at?: string; locale: string }) {
  if (!at) return null;
  const time = new Date(at);
  if (Number.isNaN(time.valueOf())) return null;
  return <time dateTime={at}>{time.toLocaleString(locale)}</time>;
}

export function TasklistRecords({ designLocks = [], blockers = [], issues = [], locate }: {
  designLocks?: readonly string[];
  blockers?: readonly TaskBlocker[];
  issues?: readonly ExecutionIssue[];
  locate(record: TaskLocation): { label: string; open(): void } | undefined;
}) {
  const { t, locale } = useCopy();
  const open = blockers.filter(blocker => blocker.status === 'open');
  const resolved = blockers.filter(blocker => blocker.status === 'resolved');
  const recordedIssues = new Set(blockers.map(record => JSON.stringify([record.taskId, record.stateId, record.stepId, record.summary])));
  const executionIssues = issues.filter(issue => !recordedIssues.has(JSON.stringify([issue.taskId, issue.stateId, issue.stepId, issue.summary])));

  const renderRecord = (record: TaskBlocker | ExecutionIssue) => {
    const status = 'status' in record ? record.status : 'execution';
    const location = locate(record);
    return <li key={record.id} className="af-tasklist-record" data-status={status}>
      <div className="af-tasklist-record-meta">
        <strong>{t(status === 'open' ? 'tasklist.open' : status === 'resolved' ? 'tasklist.resolved' : 'tasklist.executionIssue')}</strong>
        <RecordTime at={record.createdAt} locale={locale} />
      </div>
      <p>{record.summary}</p>
      {'status' in record && record.status === 'resolved' && <div className="af-tasklist-resolution">
        {record.resolution && <p>{record.resolution}</p>}
        <RecordTime at={record.resolvedAt} locale={locale} />
      </div>}
      {location && <Button className="af-tasklist-link" variant="toolbar" size="sm" onClick={location.open}
        icon={<ArrowUpRight size={13} aria-hidden />}>{location.label}</Button>}
    </li>;
  };

  return <div className="af-tasklist-records">
    <section className="af-tasklist-panel" aria-label={t('tasklist.designLocks')}>
      <header><LockKeyhole size={15} aria-hidden /><h2>{t('tasklist.designLocks')}</h2></header>
      {designLocks.length > 0 ? <ul className="af-tasklist-locks">{designLocks.map((lock, index) =>
        <li key={index}>{lock}</li>)}</ul> : <p className="af-tasklist-empty">{t('tasklist.noDesignLocks')}</p>}
    </section>
    <section className="af-tasklist-panel" aria-label={t('tasklist.blockers')}>
      <header><CircleAlert size={15} aria-hidden /><h2>{t('tasklist.blockers')}</h2></header>
      {open.length > 0 || executionIssues.length > 0
        ? <ul className="af-tasklist-issues">{[...open, ...executionIssues].map(renderRecord)}</ul>
        : <p className="af-tasklist-empty">{t('tasklist.noOpenBlockers')}</p>}
      {resolved.length > 0 && <details className="af-tasklist-resolved">
        <summary>{t('tasklist.resolvedHistory', { p0: resolved.length })}</summary>
        <ul className="af-tasklist-issues">{resolved.map(renderRecord)}</ul>
      </details>}
    </section>
  </div>;
}
