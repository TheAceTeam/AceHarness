import { randomUUID } from 'node:crypto';
import { workflowTools } from '../../shared/workflow-mode.js';
import type { WorkflowEvent, WorkflowRun } from '../../shared/workflow-types.js';
import type { NativeExecutionContext } from '../native-agent.js';

export type WorkflowProgressNotice = {
  id: string;
  role: 'user';
  source: { kind: 'aceflow-workflow-progress'; form: 'notice'; summary: string };
  content: { type: 'text'; text: string }[];
};

const milestones = new Set<WorkflowEvent['type']>([
  'wave.finished', 'approval.requested', 'run.interrupted', 'run.finished', 'run.retried',
]);

export function createWorkflowReporter(agents: NativeExecutionContext['agents']) {
  const pending = new Map<string, {
    sessionId: string; workflowId: string; events: WorkflowEvent[]; timer: ReturnType<typeof setTimeout>;
  }>();

  const running = new Map<string, ReturnType<typeof setInterval>>();
  let disposed = false;
  type ReportRun = Pick<WorkflowRun, 'id' | 'definition' | 'sessionId' | 'status'>;

  function queue(run: ReportRun, changes: WorkflowEvent[]) {
    const existing = pending.get(run.id);
    if (existing) {
      existing.events.push(...changes);
      return;
    }
    const timer = setTimeout(() => {
      const update = pending.get(run.id);
      pending.delete(run.id);
      if (!update) return;
      const parent = agents.get(update.sessionId);
      if (!parent?.followup || parent.session?.header.origin === 'subagent') return;
      const reached = update.events.map(({ type, stateId, wave, status }) => ({ type, stateId, wave, status }));
      try {
        parent.followup({
          id: randomUUID(), role: 'user',
          source: { kind: 'aceflow-workflow-progress', form: 'notice', summary: `ACEHarness · ${update.workflowId}` },
          content: [{ type: 'text', text: [
            'ACEHARNESS_PROGRESS is an automatic notice from the workflow engine.',
            `Read ${workflowTools.status} with runId "${run.id}" and proactively report the confirmed progress in the user's language.`,
            'Briefly state what finished, what is running or blocked, and any decision needed. For a terminal run, summarize the verified outcome and any gaps. Only report this existing run. If the user asked a question, answer it as well.',
            JSON.stringify(reached),
          ].join('\n') }],
        });
      } catch (error) {
        console.warn('ACEHarness could not queue a workflow progress report', error);
      }
    }, 750);
    pending.set(run.id, { sessionId: run.sessionId, workflowId: run.definition.id, events: changes, timer });
  }

  return {
    record(run: ReportRun, events: WorkflowEvent[]) {
      if (disposed) return;
      const changes = events.filter(event => milestones.has(event.type));
      if (changes.length) queue(run, changes);
      if (run.status !== 'running' || changes.length) {
        clearInterval(running.get(run.id));
        running.delete(run.id);
      }
      if (run.status === 'running' && !running.has(run.id)) {
        const target = { id: run.id, definition: run.definition, sessionId: run.sessionId, status: run.status };
        running.set(run.id, setInterval(() => queue(target, []), 90_000));
      }
    },
    dispose() {
      disposed = true;
      for (const { timer } of pending.values()) clearTimeout(timer);
      for (const timer of running.values()) clearInterval(timer);
      pending.clear();
      running.clear();
    },
  };
}
