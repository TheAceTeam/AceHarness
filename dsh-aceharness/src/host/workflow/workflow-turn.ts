import { randomUUID } from 'node:crypto';
import { workflowTools } from '../../shared/workflow-mode.js';
import type { NativeAgent } from '../native-agent.js';

type Reminder = {
  id: string;
  role: 'user';
  source: { kind: 'aceflow-workflow'; form: 'instructions' };
  content: { type: 'text'; text: string }[];
};

export interface WorkflowTurnContext {
  on(event: 'agent/inbox/claimed', handler: (input: {
    agent: NativeAgent; turn: number; message: { source: { kind: string } };
  }) => void): unknown;
  on(event: 'tools/result', handler: (input: { agent?: NativeAgent; name: string },
    result: { isError: boolean; value?: unknown; concludesTurn?: boolean }) => void): unknown;
  on(event: 'agent/turn-stopping', handler: (input: {
    agent: NativeAgent & { inject?(message: Reminder): void }; turn: number; signal: AbortSignal;
  }) => void): unknown;
}

export function registerWorkflowTurnReminder(ctx: WorkflowTurnContext, isWorkflow: (agent?: NativeAgent) => boolean) {
  const turns = new WeakMap<NativeAgent, { turn: number; satisfied: boolean; awaitingRevision?: boolean }>();
  ctx.on('agent/inbox/claimed', ({ agent, turn, message }) => {
    const progress = message.source.kind === 'aceflow-workflow-progress';
    if ((!progress && message.source.kind !== 'user') || !isWorkflow(agent)) return;
    if (turns.get(agent)?.turn !== turn) turns.set(agent, { turn, satisfied: false });
  });
  ctx.on('tools/result', ({ agent, name }, result) => {
    const state = agent && turns.get(agent);
    if (!state || result.isError) return;
    if (name === workflowTools.draft) {
      const value = result.value;
      state.awaitingRevision = typeof value === 'object' && value !== null && 'feedback' in value && typeof value.feedback === 'string';
      state.satisfied = !state.awaitingRevision;
    } else if (name === 'ask_user_question' ||
      (!state.awaitingRevision && (name === workflowTools.status || name === workflowTools.blockers || result.concludesTurn))) {
      state.satisfied = true;
    }
  });
  ctx.on('agent/turn-stopping', ({ agent, turn, signal }) => {
    const state = turns.get(agent);
    if (signal.aborted || state?.turn !== turn || state.satisfied || !isWorkflow(agent)) return;
    turns.delete(agent);
    agent.inject?.({
      id: randomUUID(), role: 'user', source: { kind: 'aceflow-workflow', form: 'instructions' },
      content: [{ type: 'text', text: state.awaitingRevision
        ? `The user supplied revision feedback in the workflow draft tool result. Apply it to the previous draft and present the revision via ${workflowTools.draft} for confirmation. Ask a focused question if a required input is missing.`
        : `Recheck workflow mode before finishing. For actionable work, submit a validated workflow for review via ${workflowTools.draft}. For progress, read ${workflowTools.status}. If a required input is missing, ask the user. For greetings or other messages with no task, answer normally. Report a blocker if you cannot prepare the workflow, and claim only verified execution.` }],
    });
  });
}
