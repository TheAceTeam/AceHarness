import { describe, expect, it } from 'vitest';
import {
  compileCanvasDocument,
  compileLegacyWorkflow,
  validateCompiledStateMachine,
} from '@/lib/workflow/canvas-compiler';
import { LIGHTWEIGHT_TASKLIST_SKILL, LIGHTWEIGHT_WORKFLOW_PROFILE } from '@/lib/workflow/lightweight';

function branchDocument() {
  return {
    schemaVersion: 1 as const,
    executionProfile: 'state-machine-canonical' as const,
    nodes: [
      { id: 'start', kind: 'start' as const, title: '开始', position: { x: 0, y: 0 } },
      { id: 'branch', kind: 'branch' as const, title: '并发', position: { x: 120, y: 0 }, branch: { outputNames: ['a', 'b'], concurrent: true as const } },
      { id: 'a', kind: 'agent' as const, title: 'A', position: { x: 280, y: -80 }, description: 'A task', agent: { name: 'a', skills: ['format'], mcpServers: ['repo-tools'] } },
      { id: 'b', kind: 'agent' as const, title: 'B', position: { x: 280, y: 80 }, description: 'B task', agent: { name: 'b' } },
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

describe('canvas compiler boundary', () => {
  it('compiles a branch and join into a canonical state-machine snapshot', () => {
    const result = compileCanvasDocument(branchDocument(), { now: '2026-11-29T00:00:00.000Z' });
    expect(result.ok).toBe(true);
    expect(result.diagnostics).toEqual([]);
    expect(result.config?.workflow.mode).toBe('state-machine');
    expect(result.config?.workflow.states).toHaveLength(1);
    expect(result.config?.workflow.states[0].steps.map((step) => step.name)).toEqual(['A', 'B']);
    expect(result.snapshot?.config.workflow.states[0].steps.map(({ skills, mcpServers }) => ({ skills, mcpServers }))).toEqual([
      { skills: ['format'], mcpServers: ['repo-tools'] }, { skills: [], mcpServers: undefined },
    ]);
    expect(result.config?.workflow.states[0].steps.every((step) => step.parallelGroup === 'canvas-parallel:branch')).toBe(true);
    expect(result.snapshot?.nodeMappings).toEqual(expect.arrayContaining([
      { canvasNodeId: 'a', stateId: 'canvas-main', stepId: 'a' },
      { canvasNodeId: 'b', stateId: 'canvas-main', stepId: 'b' },
    ]));
    expect(result.snapshot && Object.isFrozen(result.snapshot)).toBe(true);
    expect(result.snapshot && Object.isFrozen(result.snapshot.config)).toBe(true);
  });

  it('returns node and edge diagnostics without producing a snapshot', () => {
    const invalid = branchDocument();
    invalid.edges[0] = { id: 'bad', source: 'missing', target: 'branch' };
    const result = compileCanvasDocument(invalid);
    expect(result.ok).toBe(false);
    expect(result.snapshot).toBeUndefined();
    expect(result.diagnostics.some((item) => item.edgeId === 'bad')).toBe(true);
  });

  it('compiles legacy lightweight through the destructive migration adapter', () => {
    const result = compileLegacyWorkflow({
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
    expect(result.ok).toBe(true);
    expect(result.config?.workflow.states[0].steps[0].agent).toBe('builder');
    expect(result.snapshot?.sourceHash).toMatch(/^[0-9a-f]+$/);
  });

  it('round-trips subworkflow pinning and input/output mappings through the compiler', () => {
    const document = {
      schemaVersion: 1 as const,
      executionProfile: 'state-machine-canonical' as const,
      nodes: [
        { id: 'start', kind: 'start' as const, title: '开始', position: { x: 0, y: 0 } },
        {
          id: 'child', kind: 'subworkflow' as const, title: '运行子工作流', position: { x: 160, y: 0 },
          subworkflow: {
            workflowRef: 'child.yaml', workflowMode: 'lightweight' as const, version: 'v2',
            snapshotPolicy: 'pin-version' as const, inputMapping: { request: 'context.requirements' },
            outputMapping: { result: 'context.childResult' }, onFailure: 'continue' as const,
          },
        },
        { id: 'end', kind: 'end' as const, title: '完成', position: { x: 320, y: 0 } },
      ],
      edges: [
        { id: 'e1', source: 'start', target: 'child' },
        { id: 'e2', source: 'child', target: 'end' },
      ],
    };
    const result = compileCanvasDocument(document);
    expect(result.ok).toBe(true);
    const step = result.config?.workflow.states[0]?.steps[0];
    expect(step).toMatchObject({
      type: 'subworkflow', workflow: 'child.yaml',
      inputMapping: { request: 'context.requirements' },
      outputMapping: { result: 'context.childResult' }, onFailure: 'continue',
      subworkflow: {
        workflowMode: 'lightweight', version: 'v2', snapshotPolicy: 'pin-version',
        inputMapping: { request: 'context.requirements' }, outputMapping: { result: 'context.childResult' }, onFailure: 'continue',
      },
    });
    expect(validateCompiledStateMachine(result.config!)).toEqual([]);
  });

  it('preserves the canonical canvas marker when recompiling a lightweight canvas config', () => {
    const first = compileCanvasDocument(branchDocument(), { lightweight: true });
    expect(first.ok).toBe(true);
    const second = compileLegacyWorkflow(first.config!);
    expect(second.ok).toBe(true);
    expect(second.config?.workflow.lightweight).toEqual({ editor: 'canvas', version: 1 });
    expect(second.config?.workflow.supervisor?.enabled).toBe(true);
  });
});
