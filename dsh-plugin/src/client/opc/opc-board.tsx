import { useMemo, useState, useSyncExternalStore } from 'react';
import { Button } from '@deepseek-ai/dsh-client-ui-primitives';
import { ArrowUpRight, ChevronRight, GitBranch, Layers3 } from 'lucide-react';
import type { OpcTask } from '../../shared/opc-types.js';
import { effortName, translate, useCopy, type CopyKey } from '../locale.js';
import { RoleAvatar } from '../roles/role-avatar.js';
import { TaskProgress, TaskSignal } from '../workflow/agent-progress.js';
import type { WorkflowLiveStore } from '../workflow/workflow-live.js';
import css from './opc-board.css';

export function installOpcBoardStyles() {
  const style = document.createElement('style');
  style.textContent = css;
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

function TaskMetrics({ tasks, view }: { tasks: OpcTask[]; view: TaskBoardView }) {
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
      <dd>{count}</dd><dt>{translate(label)}</dt>
    </div>)}
  </dl>;
}

function TaskLinks({ tasks, select }: { tasks: OpcTask[]; select(id: string): void }) {
  return <dd className="af-opc-dependencies">{tasks.map(task => <button type="button" key={task.id} onClick={() => select(task.id)}>
    <TaskSignal status={task.status} label={false} /><span>{task.title}</span>
  </button>)}</dd>;
}

export function OpcProgress({ tasks }: { tasks: OpcTask[] }) {
  const label = translate('tasks.progress', { p0: tasks.filter(task => task.status === 'succeeded').length, p1: tasks.length });
  return <div className="af-opc-progress"><span>{label}</span>
    <TaskProgress states={tasks.map(task => task.status)} label={label} />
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
  const tasks = useSyncExternalStore(live.subscribe, () => live.opcTasks(sessionId));
  const [selectedId, select] = useState<string>();
  const view = useMemo(() => taskBoardView(tasks), [tasks]);
  const { locale } = useCopy();
  const task = tasks.find(task => task.id === selectedId) ?? tasks.find(task => task.status === 'review' || task.status === 'running') ?? tasks[0];
  const prerequisites = task?.dependsOn.flatMap(id => view.byId.get(id) ?? []) ?? [];
  const downstream = task ? view.downstream.get(task.id) ?? [] : [];
  const reviewed = task?.reviewedAt ? new Date(task.reviewedAt) : undefined;
  return <section className="af-opc-board" aria-label={translate('tasks.title')}>
    <header className="af-opc-heading">
      <span className="af-opc-heading-icon"><Layers3 size={21} aria-hidden /></span>
      <h1>{translate('tasks.title')}</h1>
      <OpcProgress tasks={tasks} />
      {tasks.length > 0 && <TaskMetrics tasks={tasks} view={view} />}
    </header>
    {tasks.length ? <div className="af-opc-board-body">
      <section className="af-task-execution" aria-label={translate('tasks.execution')}>
        <h2>{translate('tasks.execution')}</h2>
        {view.waves.map((wave, index) => <section className="af-task-wave" key={index} data-active={wave.some(item => item.status === 'running')}>
          <header><GitBranch size={13} aria-hidden /><strong>{translate('tasks.wave', { p0: index + 1 })}</strong>
            {wave.length > 1 && <small>{translate('tasks.parallel', { p0: wave.length })}</small>}</header>
          <OpcTaskRows tasks={wave} view={view} selected={task?.id} select={select} />
        </section>)}
      </section>
      {task && <article key={task.id} className="af-opc-detail" aria-label={task.title}>
        <header>
          <div className="af-opc-detail-role"><RoleAvatar id={task.roleAvatar} /><div>
            <p>{task.roleName}</p><h2>{task.title}</h2>
          </div></div>
          <TaskSignal status={task.status} />
        </header>
        <dl>
          <div><dt>{translate('tasks.scope')}</dt><dd>{task.scope}</dd></div>
          <div><dt>{translate('tasks.acceptance')}</dt><dd>{task.acceptance}</dd></div>
          {task.deliverable && <div><dt>{translate('tasks.deliverable')}</dt><dd>{task.deliverable}</dd></div>}
          {task.route && <div><dt>{translate('tasks.route')}</dt><dd>{task.route.provider} / {task.route.model}
            {task.route.reasoningEffort && ` · ${effortName(task.route.reasoningEffort)}`}</dd></div>}
          {prerequisites.length > 0 && <div><dt>{translate('workflow.dependencies')}</dt>
            <TaskLinks tasks={prerequisites} select={select} /></div>}
          {downstream.length > 0 && <div><dt>{translate('tasks.unlocks')}</dt>
            <TaskLinks tasks={downstream} select={select} /></div>}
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
