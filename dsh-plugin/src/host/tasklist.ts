import type { TaskBlocker, TasklistDeliverable } from '../shared/tasklist-types.js';

export function readTasklistDeliverables(value: unknown, nodes: ReadonlySet<string>): TasklistDeliverable[] {
  if (!Array.isArray(value) || !value.length) {
    throw new Error('deliverables: List the independently accepted outcomes requested by the user, with one producer task per outcome.');
  }
  const producers = new Map<string, string>();
  const outcomes = new Set<string>();
  return value.map((entry: unknown, index) => {
    const path = `deliverables[${index}]`;
    if (typeof entry !== 'object' || entry === null || !('outcome' in entry) || !('producer' in entry) ||
      Object.keys(entry).some(key => key !== 'outcome' && key !== 'producer') ||
      typeof entry.outcome !== 'string' || !entry.outcome.trim() ||
      typeof entry.producer !== 'string' || !entry.producer.trim()) {
      throw new Error(`${path}: Provide an outcome and its producer task reference.`);
    }
    const outcome = entry.outcome.trim();
    const producer = entry.producer.trim();
    if (!nodes.has(producer)) throw new Error(`${path}: Producer ${producer} is not a task in this plan.`);
    const existing = producers.get(producer);
    if (existing !== undefined) {
      throw new Error(`${path}: ${producer} owns both “${existing}” and “${outcome}”. Give independent outcomes separate tasks and record their actual dependencies.`);
    }
    const normalized = outcome.replace(/\s+/gu, ' ').toLowerCase();
    if (outcomes.has(normalized)) throw new Error(`${path}: Assign “${outcome}” to one producer.`);
    producers.set(producer, outcome);
    outcomes.add(normalized);
    return { outcome, producer };
  });
}

export function recordBlocker(blockers: TaskBlocker[], summary: string, location: Pick<TaskBlocker, 'taskId' | 'stateId' | 'stepId'>) {
  const existing = blockers.find(blocker => blocker.status === 'open' && blocker.summary === summary &&
    blocker.taskId === location.taskId && blocker.stateId === location.stateId && blocker.stepId === location.stepId);
  if (existing) return existing;
  const blocker: TaskBlocker = { id: globalThis.crypto.randomUUID(), summary, status: 'open', createdAt: new Date().toISOString(), ...location };
  blockers.push(blocker);
  return blocker;
}

export function resolveBlocker(blockers: TaskBlocker[], id: string, resolution: string) {
  const blocker = blockers.find(item => item.id === id);
  if (!blocker) throw new Error('找不到这条阻塞记录');
  if (blocker.status === 'resolved') {
    if (blocker.resolution === resolution) return blocker;
    throw new Error('这条阻塞已记录解决结果');
  }
  blocker.status = 'resolved';
  blocker.resolution = resolution;
  blocker.resolvedAt = new Date().toISOString();
  return blocker;
}
