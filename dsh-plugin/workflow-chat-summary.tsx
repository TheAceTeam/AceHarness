import { useEffect, useId, useState, useSyncExternalStore } from 'react';
import type { ComponentType } from 'react';
import { Button, IconUsersOutlineRegular, StateDot } from '@deepseek-ai/dsh-client-ui-primitives';
import { ArrowUpRight, ChevronRight, CircleAlert, GitBranch } from 'lucide-react';
import { RoleAvatar } from './role-avatar.js';
import type { WorkflowChatSummary } from './workflow-host.js';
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

const runLabels: Record<WorkflowChatSummary['status'], string> = {
  running: '运行中', waiting_approval: '待审批', succeeded: '已完成', failed: '失败',
  interrupted: '已中断', cancelling: '正在停止', cancelled: '已取消',
};
const workerLabels: Record<WorkflowChatSummary['workers'][number]['status'], string> = {
  running: '运行中', succeeded: '已完成', failed: '失败', interrupted: '已中断', cancelled: '已取消',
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
  if (!response.ok) throw new Error('读取子 Agent 状态失败');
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
  const label = summary ? `${workers.length} 个子 Agent` : '子 Agent';

  return <section className="af-chat-agents" aria-label={summary ? `${summary.name} 子 Agent` : '工作流子 Agent'}>
    <div className="af-chat-agents-head">
      <Button type="button" variant="ghost" size="sm" className="af-chat-agents-toggle" aria-label={label}
        aria-expanded={expanded} aria-controls={panelId} onClick={() => setExpanded((value) => !value)}>
        <IconUsersOutlineRegular size={16} />
        <span className="af-chat-agents-label">{label}</span>
        <span className="af-chat-agents-counts">
          {running > 0 && <span data-status="running"><StateDot state="ongoing" />{running} 运行中</span>}
          {completed > 0 && <span data-status="succeeded">{completed} 完成</span>}
          {failed > 0 && <span data-status="failed">{failed} 失败</span>}
          {summary && summary.status !== 'succeeded' && (summary.status !== 'running' || running === 0) &&
            <span data-status={summary.status}>{summary.status === 'failed' ? '工作流失败' : runLabels[summary.status]}</span>}
        </span>
        <ChevronRight className="af-chat-agents-chevron" size={14} aria-hidden />
      </Button>
      <Button type="button" variant="toolbar" className="af-chat-agents-board" size="sm" title="打开工作流看板"
        aria-label="打开工作流看板" icon={<GitBranch size={15} />} onClick={() => actions.openBoard(parentSessionId, runId)} />
    </div>
    <div className="af-chat-agents-panel" id={panelId} hidden={!expanded}>
      {visibleMessage()}
      {workers.length > 0 && <ul className="af-chat-agents-workers">
        {workers.map((worker) => {
          const name = worker.role?.name ?? (worker.agent === 'dsh' ? 'DSH 默认 Agent' : worker.agent);
          const task = [worker.state, worker.step, worker.attempt > 1 && `第 ${worker.attempt} 次`].filter(Boolean).join(' / ');
          const route = worker.route && [worker.route.provider, worker.route.model, worker.route.reasoningEffort].filter(Boolean).join(' · ');
          const row = <>
            <RoleAvatar id={worker.role?.avatar} />
            <span className="af-chat-worker-description">
              <span className="af-chat-worker-name">{name}</span>
              <span title={task}>{task}</span>
              {route && <span title={route}>{route}</span>}
            </span>
            <span className="af-chat-worker-status" data-status={worker.status}>{workerLabels[worker.status]}</span>
            {worker.sessionId && <ArrowUpRight size={14} aria-hidden />}
          </>;
          const childSessionId = worker.sessionId;
          return <li key={worker.id}>{childSessionId
            ? <Button type="button" variant="ghost" size="sm" className="af-chat-worker"
              aria-label={`打开 ${name} 的子对话 · ${task}`}
              onClick={() => actions.openChild(parentSessionId, childSessionId)}>{row}</Button>
            : <div className="af-chat-worker">{row}</div>}</li>;
        })}
      </ul>}
    </div>
  </section>;

  function visibleMessage() {
    if (unavailable) return <div className="af-chat-agents-message">
      <CircleAlert size={14} />读取子 Agent 状态失败
      <Button type="button" variant="toolbar" size="sm" onClick={() => setReload((value) => value + 1)}>重试</Button>
    </div>;
    if (!summary) return <p className="af-chat-agents-message">正在读取子 Agent</p>;
    if (!workers.length) return <p className="af-chat-agents-message">尚未启动子 Agent · {runLabels[summary.status]}</p>;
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
    if (props.phase !== 'result') return <div className="af-chat-draft"><StateDot state="ongoing" />等待确认工作流</div>;
    const { block } = props;
    return <div className="af-chat-draft" data-error={block.isError}>
      {block.isError ? <CircleAlert size={14} /> : <GitBranch size={14} />}
      <span>{resultRunId(block) ? '已启动工作流' : resultText(block) || '工作流草稿已结束'}</span>
      {props.inspect && block.isError && <Button type="button" variant="toolbar" size="sm" onClick={props.inspect}>查看详情</Button>}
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
  }, WorkflowToolView));
  ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
    name: 'conversation.chat.turnTail', id: 'aceflow-workflow-child-agents',
  }, WorkflowTurnSummary));
}
