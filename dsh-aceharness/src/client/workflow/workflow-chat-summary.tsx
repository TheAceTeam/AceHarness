import { localized, translate, type CopyKey } from '../locale.js';
import { useEffect, useId, useState, useSyncExternalStore } from 'react';
import type { ComponentType } from 'react';
import { Button, IconUsersOutlineRegular, StateDot } from '@deepseek-ai/dsh-client-ui-primitives';
import { ArrowUpRight, ChevronRight, CircleAlert, GitBranch } from 'lucide-react';
import { RoleAvatar } from '../roles/role-avatar.js';
import type { WorkflowChatSummary } from '../../shared/workflow-types.js';
import css from './workflow-chat-summary.css';

interface TranscriptProps {
  parentSessionId: string;
  callId: string;
}

interface ToolResult {
  readonly kind: 'tool-result';
  readonly name: string;
  readonly callId: string;
  readonly content: readonly { type: string; text?: string }[];
  readonly meta?: unknown;
  readonly isError: boolean;
}

type ToolBlock = ToolResult | { readonly phase: 'preparing' | 'start' };
type ToolViewProps = { inspect?: () => void } & (
  { phase: 'preparing' | 'start' } | { phase: 'result'; block: ToolResult }
);

interface TurnTailProps {
  sessionId: string;
  turn: { turn: number };
  useChat<T>(select: (snapshot: { nodes: { turnDataSource(turn: number, kind: 'tool-call'): ToolSource } }) => T): T;
}

interface ToolSource {
  getSnapshot(): readonly { readonly root: ToolBlock }[];
  subscribe(listener: () => void): () => void;
}

interface SummaryContext {
  effect(setup: () => () => void): unknown;
  slots: {
    inject(name: string, register: () => unknown): unknown;
    register<Props>(slot: Record<string, unknown>, component: ComponentType<Props>): unknown;
  };
}

type SummaryActions = {
  openBoard(parentSessionId: string, runId: string): void;
  openChild(parentSessionId: string, childSessionId: string): void;
};

const runLabels: Record<WorkflowChatSummary['status'], CopyKey> = {
  running: 'status.running', waiting_approval: 'status.pendingApproval', succeeded: 'status.succeeded', failed: 'status.failed',
  interrupted: 'status.interrupted', cancelling: 'status.cancelling', cancelled: 'status.cancelled',
};
const workerLabels: Record<WorkflowChatSummary['workers'][number]['status'], CopyKey> = {
  running: 'status.running', succeeded: 'status.succeeded', failed: 'status.failed', interrupted: 'status.interrupted', cancelled: 'status.cancelled',
};
const liveStatuses = new Set<WorkflowChatSummary['status']>(['running', 'waiting_approval', 'cancelling']);
const draftToolName = 'aceflow_workflow_draft';

function resultText(result: ToolResult) {
  return result.content.map((content) => content.type === 'text' ? content.text ?? '' : '').filter(Boolean).join('\n');
}

function resultRunId(result: ToolResult) {
  if (result.isError || (result.name !== draftToolName && result.name !== '')) return;
  const meta = result.meta as { aceflow?: unknown; runId?: unknown } | null | undefined;
  if (meta?.aceflow === 'workflow-run' && typeof meta.runId === 'string') return meta.runId;
  if (result.name === draftToolName) {
    return /^工作流 [a-z0-9-]+ 已启动。运行 ID：([0-9a-f-]{36})$/i.exec(resultText(result))?.[1];
  }
}

async function readSummary(parentSessionId: string, runId: string, callId: string, signal: AbortSignal): Promise<WorkflowChatSummary> {
  const response = await fetch('/aceflow/workflows', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'chatSummary', input: { parentSessionId, id: runId, callId } }), signal,
  });
  if (!response.ok) throw new Error(translate('chat.agentsError'));
  return response.json();
}

function SummaryCard({ parentSessionId, callId, runId, actions }: TranscriptProps & {
  runId: string;
  actions: SummaryActions;
}) {
  const panelId = useId();
  const [expanded, setExpanded] = useState(false);
  const [summary, setSummary] = useState<WorkflowChatSummary>();
  const [unavailable, setUnavailable] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const value = await readSummary(parentSessionId, runId, callId, controller.signal);
        if (controller.signal.aborted) return;
        setSummary(value);
        setUnavailable(false);
        if (liveStatuses.has(value.status)) timer = setTimeout(poll, 1500);
        else if (value.status === 'interrupted') timer = setTimeout(poll, 6000);
      } catch {
        if (controller.signal.aborted) return;
        setUnavailable(true);
        timer = setTimeout(poll, 6000);
      }
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [parentSessionId, runId, callId, reload]);

  const workers = summary?.workers ?? [];
  const running = workers.filter(({ status }) => status === 'running').length;
  const completed = workers.filter(({ status }) => status === 'succeeded').length;
  const failed = workers.filter(({ status }) => status === 'failed').length;
  const label = summary ? translate('chat.agentCount', { p0: workers.length }) : translate('chat.agents');

  return <section className="af-chat-agents" aria-label={summary ? translate('chat.namedAgents', { p0: summary.name }) : translate('chat.workflowAgents')}>
    <div className="af-chat-agents-head">
      <Button type="button" variant="ghost" size="sm" className="af-chat-agents-toggle" aria-label={label}
        aria-expanded={expanded} aria-controls={panelId} onClick={() => setExpanded((value) => !value)}>
        <IconUsersOutlineRegular size={16} />
        <span className="af-chat-agents-label">{label}</span>
        <span className="af-chat-agents-counts">
          {running > 0 && <span data-status="running"><StateDot state="ongoing" />{running} {translate('status.running')}</span>}
          {completed > 0 && <span data-status="succeeded">{completed} {translate('common.done')}</span>}
          {failed > 0 && <span data-status="failed">{failed} {translate('status.failed')}</span>}
          {summary && summary.status !== 'succeeded' && (summary.status !== 'running' || running === 0) &&
            <span data-status={summary.status}>{summary.status === 'failed' ? translate('chat.workflowFailed') : translate(runLabels[summary.status])}</span>}
        </span>
        <ChevronRight className="af-chat-agents-chevron" size={14} aria-hidden />
      </Button>
      <Button type="button" variant="toolbar" className="af-chat-agents-board" size="sm" title={translate('chat.openBoard')}
        aria-label={translate('chat.openBoard')} icon={<GitBranch size={15} />} onClick={() => actions.openBoard(parentSessionId, runId)} />
    </div>
    <div className="af-chat-agents-panel" id={panelId} hidden={!expanded}>
      {visibleMessage()}
      {workers.length > 0 && <ul className="af-chat-agents-workers">
        {workers.map((worker) => {
          const name = worker.role?.name ?? (worker.agent === 'dsh' ? translate('roles.defaultDsh') : worker.agent);
          const task = [worker.state, worker.step, worker.attempt > 1 && translate('common.attempt', { p0: worker.attempt })].filter(Boolean).join(' / ');
          const route = worker.route && [worker.route.provider, worker.route.model, worker.route.reasoningEffort].filter(Boolean).join(' · ');
          const row = <>
            <RoleAvatar id={worker.role?.avatar} />
            <span className="af-chat-worker-description">
              <span className="af-chat-worker-name">{name}</span>
              <span title={task}>{task}</span>
              {route && <span title={route}>{route}</span>}
            </span>
            <span className="af-chat-worker-status" data-status={worker.status}>{translate(workerLabels[worker.status])}</span>
            {worker.sessionId && <ArrowUpRight size={14} aria-hidden />}
          </>;
          const childSessionId = worker.sessionId;
          return <li key={worker.id}>{childSessionId
            ? <Button type="button" variant="ghost" size="sm" className="af-chat-worker"
              aria-label={translate('chat.openChild', { p0: name, p1: task })}
              onClick={() => actions.openChild(parentSessionId, childSessionId)}>{row}</Button>
            : <div className="af-chat-worker">{row}</div>}</li>;
        })}
      </ul>}
    </div>
  </section>;

  function visibleMessage() {
    if (unavailable) return <div className="af-chat-agents-message">
      <CircleAlert size={14} />{translate('chat.agentsError')}
      <Button type="button" variant="toolbar" size="sm" onClick={() => setReload((value) => value + 1)}>{translate('common.retry')}</Button>
    </div>;
    if (!summary) return <p className="af-chat-agents-message">{translate('chat.loadingAgents')}</p>;
    if (!workers.length) return <p className="af-chat-agents-message">{translate('chat.noAgents')} {translate(runLabels[summary.status])}</p>;
  }
}

export function registerWorkflowChatSummary(ctx: SummaryContext, actions: SummaryActions) {
  ctx.effect(() => {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
    return () => style.remove();
  });
  function WorkflowToolView(props: ToolViewProps) {
    if (props.phase !== 'result') return <div className="af-chat-draft"><StateDot state="ongoing" />{translate('chat.preparingWorkflow')}</div>;
    const { block } = props;
    return <div className="af-chat-draft" data-error={block.isError}>
      {block.isError ? <CircleAlert size={14} /> : <GitBranch size={14} />}
      <span>{resultRunId(block) ? translate('chat.workflowStarted') : resultText(block) || translate('chat.draftFinished')}</span>
      {props.inspect && block.isError && <Button type="button" variant="toolbar" size="sm" onClick={props.inspect}>{translate('common.details')}</Button>}
    </div>;
  }
  function WorkflowTurnSummary({ sessionId, turn, useChat }: TurnTailProps) {
    const source = useChat(({ nodes }) => nodes.turnDataSource(turn.turn, 'tool-call'));
    const calls = useSyncExternalStore(source.subscribe, source.getSnapshot);
    const runs = new Map<string, string>();
    for (const { root } of calls) {
      if (!('kind' in root)) continue;
      const runId = resultRunId(root);
      if (runId && !runs.has(runId)) runs.set(runId, root.callId);
    }
    if (!runs.size) return null;
    return Array.from(runs, ([runId, callId]) =>
      <SummaryCard key={runId} parentSessionId={sessionId} callId={callId} runId={runId} actions={actions} />);
  }
  ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
    name: 'tool.call.toolview', key: draftToolName,
  }, localized(WorkflowToolView)));
  ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
    name: 'conversation.chat.turnTail', id: 'aceflow-workflow-child-agents',
  }, localized(WorkflowTurnSummary)));
}
