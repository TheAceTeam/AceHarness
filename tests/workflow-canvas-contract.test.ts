import { describe, expect, it } from 'vitest';
import {
  legacyLightweightToCanvas,
  stateMachineToCanvas,
  workflowCanvasDocumentSchema,
} from '@/lib/workflow/canvas-contract';
import { compileCanvasDocument } from '@/lib/workflow/canvas-compiler';
import { LIGHTWEIGHT_TASKLIST_SKILL, LIGHTWEIGHT_WORKFLOW_PROFILE } from '@/lib/workflow/lightweight';

function branchDocument() {
  return {
    schemaVersion: 1 as const,
    executionProfile: 'state-machine-canonical' as const,
    nodes: [
      { id: 'start', kind: 'start' as const, title: '开始', position: { x: 0, y: 0 } },
      { id: 'branch', kind: 'branch' as const, title: '并发', position: { x: 120, y: 0 }, branch: { outputNames: ['a', 'b'], concurrent: true as const } },
      { id: 'a', kind: 'agent' as const, title: 'A', position: { x: 280, y: -80 }, agent: { name: 'a', review: { reviewEnabled: true } } },
      { id: 'b', kind: 'script' as const, title: 'B', position: { x: 280, y: 80 }, script: { interpreter: 'shell', command: 'echo b' } },
      { id: 'join', kind: 'join' as const, title: '汇合', position: { x: 460, y: 0 }, join: { policy: 'all' as const } },
      { id: 'end', kind: 'end' as const, title: '完成', position: { x: 620, y: 0 } },
    ],
    edges: [
      { id: 'e1', source: 'start', target: 'branch' },
      { id: 'e2', source: 'branch', target: 'a' },
      { id: 'e3', source: 'branch', target: 'b' },
      { id: 'e4', source: 'a', target: 'join' },
      { id: 'e5', source: 'b', target: 'join' },
      { id: 'e6', source: 'join', target: 'end' },
    ],
  };
}

describe('workflow canvas contract', () => {
  it('accepts concurrent branch and join graphs with per-agent review', () => {
    const parsed = workflowCanvasDocumentSchema.parse(branchDocument());
    expect(parsed.nodes.find((node) => node.id === 'a')?.agent?.review).toMatchObject({
      reviewEnabled: true,
      scoreThreshold: 60,
      maxIterations: 3,
    });
  });

  it('rejects cycles and incomplete joins', () => {
    const graph = branchDocument();
    graph.edges.push({ id: 'cycle', source: 'join', target: 'branch' });
    expect(workflowCanvasDocumentSchema.safeParse(graph).success).toBe(false);

    const incomplete = branchDocument();
    incomplete.edges = incomplete.edges.filter((edge) => edge.target !== 'join' || edge.source !== 'b');
    expect(workflowCanvasDocumentSchema.safeParse(incomplete).success).toBe(false);
  });

  it('migrates the legacy one-agent lightweight config to start-agent-end', () => {
    const canvas = legacyLightweightToCanvas({
      workflow: {
        name: 'Legacy',
        mode: 'state-machine',
        profile: LIGHTWEIGHT_WORKFLOW_PROFILE,
        states: [{
          id: 'legacy-state',
          name: '执行',
          isInitial: true,
          isFinal: true,
          steps: [{ name: '执行任务', agent: 'builder', task: '完成任务', skills: [LIGHTWEIGHT_TASKLIST_SKILL] }],
          transitions: [],
        }],
        maxTransitions: 50,
      },
    } as any);
    expect(canvas.nodes.map((node) => node.kind)).toEqual(['start', 'agent', 'end']);
    expect(canvas.edges).toHaveLength(2);
  });

  it('maps legacy state-machine states and transitions without flattening steps', () => {
    const canvas = stateMachineToCanvas({
      workflow: {
        name: 'State machine',
        mode: 'state-machine',
        states: [
          { id: 's1', name: '实现', isInitial: true, isFinal: false, steps: [{ id: 'step-a', name: '开发', agent: 'builder', task: '实现' }], transitions: [{ to: '交付', condition: { verdict: 'pass' } }] },
          { id: 's2', name: '交付', isInitial: false, isFinal: true, steps: [], transitions: [] },
        ],
        maxTransitions: 50,
      },
    } as any);
    expect(canvas.nodes.find((node) => node.id === 's1')).toMatchObject({ kind: 'state', executionRef: { stateId: 's1' } });
    expect(canvas.groups?.[0]).toMatchObject({ kind: 'state', stateRef: 's1', nodeIds: ['step-a'] });
    expect(canvas.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: 'start', target: 's1' }),
      expect.objectContaining({ source: 's1', target: 's2' }),
      expect.objectContaining({ source: 's2', target: 'end' }),
    ]));
  });

  it('preserves state review, parallel groups, step concurrency and full transition conditions through compile', () => {
    const config = {
      workflow: {
        name: '保留字段',
        mode: 'state-machine',
        states: [
          {
            id: 's1',
            name: '并行实现',
            isInitial: true,
            isFinal: false,
            reviewPolicy: { mode: 'standard', source: 'user', locked: true, confidence: 'high', riskSignals: ['risk'], rationale: '保留' },
            parallelGroups: [{ id: 'g1', name: '实现组', joinPolicy: { mode: 'quorum', quorum: 1 } }],
            steps: [
              { id: 'a', name: 'A', agent: 'builder', task: 'A', parallelGroup: 'g1', concurrency: { groupId: 'g1', branchId: 'a', joinPolicy: { mode: 'quorum', quorum: 1 } } },
              { id: 'b', name: 'B', agent: 'reviewer', task: 'B', parallelGroup: 'g1', concurrency: { groupId: 'g1', branchId: 'b', joinPolicy: { mode: 'quorum', quorum: 1 } } },
            ],
            transitions: [{ to: '完成', condition: { verdict: 'pass', severities: ['major'], custom: 'evidence' }, priority: 7, label: '通过' }],
          },
          { id: 's2', name: '完成', isInitial: false, isFinal: true, steps: [], transitions: [] },
        ],
        maxTransitions: 50,
      },
    } as any;
    const document = stateMachineToCanvas(config);
    const compiled = compileCanvasDocument(document, { now: '2026-11-29T00:00:00.000Z' });
    expect(compiled.ok).toBe(true);
    const first = compiled.config?.workflow.states.find((state) => state.id === 's1');
    expect(first?.reviewPolicy).toEqual(config.workflow.states[0].reviewPolicy);
    expect(first?.parallelGroups).toEqual(config.workflow.states[0].parallelGroups);
    expect(first?.steps.map((step) => step.concurrency)).toEqual(config.workflow.states[0].steps.map((step: { concurrency?: unknown }) => step.concurrency));
    expect(first?.transitions[0]).toMatchObject(config.workflow.states[0].transitions[0]);
  });
});
