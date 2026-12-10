import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Button } from '@deepseek-ai/dsh-client-ui-primitives';
import { ArrowUpRight, ChevronRight, GitBranch, Layers3 } from 'lucide-react';
import graphCss from 'reactflow/dist/style.css';
import type { OpcTask } from '../../shared/opc-types.js';
import { effortName, translate, useCopy, type CopyKey } from '../locale.js';
import { RoleAvatar } from '../roles/role-avatar.js';
import { AgentChecklistProgress, TaskSignal } from '../workflow/agent-progress.js';
import { TasklistRecords } from '../workflow/tasklist-records.js';
import type { WorkflowLiveStore } from '../workflow/workflow-live.js';
import { OpcTaskGraph } from './opc-task-graph.js';
import css from './opc-board.css';
import tasklistCss from '../workflow/tasklist.css';

export function installOpcBoardStyles() {
  const style = document.createElement('style');
  style.textContent = `${graphCss}\n${css}\n${tasklistCss}`;
  document.head.append(style);
  return () => style.remove();
}

type TaskBoardView = ReturnType<typeof taskBoardView>;

function taskBoardView(tasks: OpcTask[]) {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const remaining = new Set(tasks);
  const scheduled = new Set<string>();
  const waves: OpcTask[][] = [];
  const downstream = new Map<string, OpcTask[]>();
  for (const task of tasks) {
    for (const id of task.dependsOn) {
      const next = downstream.get(id) ?? [];
      next.push(task);
      downstream.set(id, next);
    }
  }
  while (remaining.size) {
    const wave = [...remaining].filter(task => task.dependsOn.every(id => scheduled.has(id)));
    if (!wave.length) {
      waves.push([...remaining]);
      break;
    }
    waves.push(wave);
    for (const task of wave) {
      remaining.delete(task);
      scheduled.add(task.id);
    }
  }
  const gate = (task: OpcTask) => task.dependsOn.some(id => byId.get(id)?.status !== 'succeeded');
  return { byId, waves, downstream, gate };
}

function FlipNumber({ value, format, emphasize = false }: {
  value: number;
  format(value: number): string;
  emphasize?: boolean;
}) {
  const [change, setChange] = useState({ value, previous: value, revision: 0 });
  if (value !== change.value) {
    setChange({ value, previous: change.value, revision: change.revision + 1 });
  }
  const text = format(change.value);
  const previousText = format(change.previous);
  useEffect(() => {
    if (previousText === text) return;
    const timer = window.setTimeout(() => {
      setChange(current => current === change ? { ...current, previous: current.value } : current);
    }, 520 + 32 * Math.max(previousText.length, text.length));
    return () => window.clearTimeout(timer);
  }, [change, previousText, text]);

  const [, prefix = '', digits = '', suffix = ''] = /^(\P{Decimal_Number}*)(\p{Decimal_Number}+)(.*)$/u.exec(text) ?? [];
  const next = Array.from(digits);
  const previous = Array.from(previousText.match(/\p{Decimal_Number}+/u)?.[0] ?? '');
  const slots = Math.max(next.length, previous.length);
  let changed = 0;
  return <>
    <span className="af-opc-sr-only">{text}</span>
    <span className="af-opc-flip-number" aria-hidden="true"
      data-accepted={(emphasize && change.value > change.previous) || undefined}>
      {prefix}
      {Array.from({ length: slots }, (_, index) => {
        const offset = slots - index;
        const digit = next.at(-offset) ?? '';
        const before = previous.at(-offset) ?? '';
        const isChanged = digit !== before;
        const delay = isChanged ? `${changed++ * 32}ms` : undefined;
        return <span key={offset} className="af-opc-flip-digit" data-departing={!digit || undefined}>
          <span className="af-opc-flip-value">{digit}</span>
          {isChanged && <span className="af-opc-flip-stage" key={change.revision} style={{ animationDelay: delay }}>
            <span className="af-opc-flip-face af-opc-flip-old-top"><span>{before}</span></span>
            <span className="af-opc-flip-face af-opc-flip-old-bottom"><span>{before}</span></span>
            <span className="af-opc-flip-face af-opc-flip-new-bottom"><span>{digit}</span></span>
          </span>}
        </span>;
      })}
      {suffix}
    </span>
  </>;
}

function TaskMetrics({ tasks, view }: { tasks: OpcTask[]; view: TaskBoardView }) {
  const { locale } = useCopy();
  const format = useMemo(() => new Intl.NumberFormat(locale, { useGrouping: false }).format, [locale]);
  const metrics: { label: CopyKey; status: string; count: number }[] = [
    { label: 'tasks.ready', status: 'ready', count: tasks.filter(task => task.status === 'pending' && !view.gate(task)).length },
    { label: 'status.running', status: 'running', count: tasks.filter(task => task.status === 'running').length },
    { label: 'tasks.review', status: 'review', count: tasks.filter(task => task.status === 'review').length },
    { label: 'status.succeeded', status: 'succeeded', count: tasks.filter(task => task.status === 'succeeded').length },
    { label: 'tasks.blocked', status: 'blocked', count: tasks.filter(task => task.status === 'pending' && view.gate(task)).length },
    { label: 'tasks.attention', status: 'failed', count: tasks.filter(task => task.status === 'failed' || task.status === 'interrupted').length },
  ];
  return <dl className="af-task-metrics">
    {metrics.map(({ label, status, count }) => <div key={status} data-status={status}>
      <dd><FlipNumber value={count} format={format} emphasize={status === 'succeeded'} /></dd><dt>{translate(label)}</dt>
    </div>)}
  </dl>;
}

function TaskLinks({ tasks, select }: { tasks: OpcTask[]; select(id: string): void }) {
  return <dd className="af-opc-dependencies">{tasks.map(task => <button type="button" key={task.id} onClick={() => select(task.id)}>
    <TaskSignal status={task.status} label={false} /><span>{task.title}</span>
  </button>)}</dd>;
}

export function OpcProgress({ tasks }: { tasks: OpcTask[] }) {
  const { locale } = useCopy();
  const accepted = tasks.filter(task => task.status === 'succeeded').length;
  const fraction = tasks.length ? accepted / tasks.length : 0;
  const formatPercent = useMemo(() => {
    const format = new Intl.NumberFormat(locale, { style: 'percent' });
    return (value: number) => format.format(value === 1 ? 1 : Math.min(.99, value));
  }, [locale]);
  const [progress, setProgress] = useState({ accepted, fraction, from: fraction, pulse: false });
  if (accepted !== progress.accepted || fraction !== progress.fraction) {
    setProgress({
      accepted, fraction, from: Math.min(progress.fraction, fraction),
      pulse: accepted > progress.accepted && fraction > progress.fraction,
    });
  }
  const label = translate('tasks.progress', { p0: accepted, p1: tasks.length });

  return <div className="af-opc-progress" role="progressbar" aria-label={label}
    aria-valuenow={fraction * 100} aria-valuetext={formatPercent(fraction)}>
    <div className="af-opc-progress-heading"><span>{label}</span><strong><FlipNumber value={fraction} format={formatPercent} emphasize /></strong></div>
    <div className="af-opc-progress-track" aria-hidden="true">
      <div className="af-opc-progress-fill" style={{ width: `${fraction * 100}%` }} />
      {progress.pulse && <span key={accepted} className="af-opc-progress-pulse"
        style={{ insetInlineStart: `${progress.from * 100}%`, width: `${(fraction - progress.from) * 100}%` }}>
        <span />
      </span>}
    </div>
  </div>;
}

export function OpcTaskRows({ tasks, selected, select, open, view }: {
  tasks: OpcTask[];
  selected?: string;
  select?: (taskId: string) => void;
  open?: (childId: string) => void;
  view?: TaskBoardView;
}) {
  return <ul className="af-opc-task-list">
    {tasks.map(task => {
      const active = task.id === selected;
      const childId = task.sessionId;
      const blocked = task.status === 'pending' && view?.gate(task);
      const dependencies = task.dependsOn.map(id => view?.byId.get(id)?.title ?? id);
      const action = select ? () => select(task.id) : open && childId ? () => open(childId) : undefined;
      const content = <>
        <RoleAvatar id={task.roleAvatar} />
        <span className="af-opc-task-name"><strong>{task.title}</strong><small>{task.roleName}</small>
          {view && task.status === 'pending' && <small data-gate={blocked ? 'blocked' : 'ready'}>{translate(blocked ? 'tasks.blocked' : 'tasks.ready')}</small>}
          {view && dependencies.length > 0 && <small title={dependencies.join(' · ')}>
            {translate('workflow.dependencies')} · {dependencies.join(' · ')}
          </small>}
        </span>
        <TaskSignal status={task.status} label={false} />
        {action && (select ? <ChevronRight size={14} aria-hidden /> : <ArrowUpRight size={14} aria-hidden />)}
      </>;
      return <li key={task.id} data-status={task.status} data-selected={active}>
        {action ? <button type="button" className="af-opc-task-row" aria-pressed={select ? active : undefined} onClick={action}>{content}</button>
          : <span className="af-opc-task-row">{content}</span>}
      </li>;
    })}
  </ul>;
}

export function OpcBoard({ live, sessionId, openChild }: {
  live: WorkflowLiveStore;
  sessionId: string;
  openChild(id: string): void;
}) {
  const { tasks, designLocks, blockers } = useSyncExternalStore(live.subscribe, () => live.opcBoard(sessionId));
  const [selectedId, select] = useState<string>();
  const detailRef = useRef<HTMLElement>(null);
  const view = useMemo(() => taskBoardView(tasks), [tasks]);
  const { locale } = useCopy();
  const task = tasks.find(task => task.id === selectedId) ?? tasks.find(task => task.status === 'review' || task.status === 'running') ?? tasks[0];
  const prerequisites = task?.dependsOn.flatMap(id => view.byId.get(id) ?? []) ?? [];
  const downstream = task ? view.downstream.get(task.id) ?? [] : [];
  const reviewed = task?.reviewedAt ? new Date(task.reviewedAt) : undefined;
  const revealTask = useRef(false);
  const issues = tasks.flatMap(task => {
    const attempts = (task.previousAttempts ?? []).map(attempt => ({
      ...attempt, key: `attempt:${attempt.sessionId}`,
    }));
    return [...attempts, { ...task, key: `task:${task.id}` }].flatMap(attempt => {
      if (attempt.status !== 'failed' && attempt.status !== 'interrupted') return [];
      const summary = attempt.error || attempt.evidence || translate(attempt.status === 'failed' ? 'status.failed' : 'status.interrupted');
      return [{ id: attempt.key, taskId: task.id, summary, createdAt: attempt.finishedAt }];
    });
  });

  useEffect(() => { void live.loadBoard(sessionId); }, [live, sessionId]);

  function revealDetail() {
    const detail = detailRef.current;
    detail?.focus({ preventScroll: true });
    detail?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  useLayoutEffect(() => {
    if (!revealTask.current) return;
    revealTask.current = false;
    revealDetail();
  }, [selectedId]);

  function selectAndReveal(id: string) {
    if (id === task?.id) {
      select(id);
      revealDetail();
      return;
    }
    revealTask.current = true;
    select(id);
  }

  return <section className="af-opc-board" aria-label={translate('tasks.title')}>
    <header className="af-opc-heading">
      <span className="af-opc-heading-icon"><Layers3 size={21} aria-hidden /></span>
      <h1>{translate('tasks.title')}</h1>
      <OpcProgress tasks={tasks} />
      {tasks.length > 0 && <TaskMetrics tasks={tasks} view={view} />}
    </header>
    {tasks.length ? <div className="af-opc-board-body">
      <OpcTaskGraph waves={view.waves} selectedId={task?.id} select={selectAndReveal} />
      <TasklistRecords designLocks={designLocks} blockers={blockers} issues={issues} locate={({ taskId }) => {
        const linkedTask = taskId ? view.byId.get(taskId) : undefined;
        return linkedTask ? { label: linkedTask.title, open: () => selectAndReveal(linkedTask.id) } : undefined;
      }} />
      <section className="af-task-execution" aria-label={translate('tasks.execution')}>
        <h2>{translate('tasks.execution')}</h2>
        {view.waves.map((wave, index) => <section className="af-task-wave" key={index} data-active={wave.some(item => item.status === 'running')}>
          <header><GitBranch size={13} aria-hidden /><strong>{translate('tasks.wave', { p0: index + 1 })}</strong>
            {wave.length > 1 && <small>{translate('tasks.parallel', { p0: wave.length })}</small>}</header>
          <OpcTaskRows tasks={wave} view={view} selected={task?.id} select={select} />
        </section>)}
      </section>
      {task && <article ref={detailRef} key={task.id} tabIndex={-1} className="af-opc-detail" aria-label={task.title}>
        <header>
          <div className="af-opc-detail-role"><RoleAvatar id={task.roleAvatar} /><div>
            <p>{task.roleName}</p><h2>{task.title}</h2>
          </div></div>
          <TaskSignal status={task.status} />
          {task.status === 'running' && <AgentChecklistProgress live={live} sessionId={task.sessionId}
            status={task.status} label={translate('status.running')} />}
        </header>
        <dl>
          <div><dt>{translate('tasks.scope')}</dt><dd>{task.scope}</dd></div>
          <div><dt>{translate('tasks.acceptance')}</dt><dd>{task.acceptance}</dd></div>
          {task.deliverable && <div><dt>{translate('tasks.deliverable')}</dt><dd>{task.deliverable}</dd></div>}
          {task.route && <div><dt>{translate('tasks.route')}</dt><dd>{task.route.provider} / {task.route.model}
            {task.route.reasoningEffort && ` · ${effortName(task.route.reasoningEffort)}`}</dd></div>}
          {prerequisites.length > 0 && <div><dt>{translate('workflow.dependencies')}</dt>
            <TaskLinks tasks={prerequisites} select={selectAndReveal} /></div>}
          {downstream.length > 0 && <div><dt>{translate('tasks.unlocks')}</dt>
            <TaskLinks tasks={downstream} select={selectAndReveal} /></div>}
          {task.resultPreview && <div><dt>{translate('tasks.result')}</dt><dd>{task.resultPreview}</dd></div>}
          {task.evidence && <div><dt>{translate('tasks.evidence')}</dt><dd>{task.evidence}{reviewed && <time dateTime={task.reviewedAt}>{reviewed.toLocaleString(locale)}</time>}</dd></div>}
          {task.error && <div className="af-opc-error"><dt>{translate('status.failed')}</dt><dd>{task.error}</dd></div>}
        </dl>
        {!!task.previousAttempts?.length && <details className="af-task-history">
          <summary>{translate('tasks.history')} <span>{task.previousAttempts.length}</span></summary>
          <ul>{task.previousAttempts.map((attempt, index) => <li key={attempt.sessionId}>
            <RoleAvatar id={attempt.roleAvatar} />
            <div><strong>{translate('common.attempt', { p0: index + 1 })} · {attempt.roleName}</strong>
              {(attempt.evidence || attempt.error) && <p>{attempt.evidence || attempt.error}</p>}</div>
            {attempt.status && <TaskSignal status={attempt.status} />}
            <Button size="sm" variant="toolbar" icon={<ArrowUpRight size={13} />} onClick={() => openChild(attempt.sessionId)}>
              {translate('workflow.openSession')}
            </Button>
          </li>)}</ul>
        </details>}
        {task.sessionId && <Button variant="outline" size="sm" icon={<ArrowUpRight size={15} />}
          onClick={() => openChild(task.sessionId!)}>{translate('workflow.openSession')}</Button>}
      </article>}
    </div> : <p className="af-opc-empty">{translate('dashboard.noTasks')}</p>}
  </section>;
}
