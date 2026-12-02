import { describe, expect, it } from 'vitest';
import { compileCanvasDocument, compileLegacyWorkflow, validateCompiledStateMachine } from '@/lib/workflow/canvas-compiler';
import { skillToWorkflowDraft } from '@/lib/workflow/skill-to-workflow';
import { buildRunBoardMarkdownPrompt, validateRunBoardMarkdown } from '@/lib/workflow/markdown-run-board';

describe('lightweight workflow v2 integration contract', () => {
  it('carries a Skill branch draft through canonical compilation and run-board prompting', () => {
    const draft = skillToWorkflowDraft({
      skillName: 'release-process',
      sourcePath: 'skills/release/SKILL.md',
      content: [
        '---',
        'name: release-process',
        'description: 发布流程',
        'workflow:',
        '  title: 发布流程',
        '  branches:',
        '    - id: verify',
        '      steps:',
        '        - id: tests',
        '          title: 测试',
        '          task: 运行测试',
        '    - id: docs',
        '      steps:',
        '        - id: docs-check',
        '          title: 文档',
        '          task: 校验文档',
        '---',
        '先并发完成测试与文档校验，再汇合。',
      ].join('\n'),
    });

    expect(draft.draft).toBe(true);
    expect(draft.executable).toBe(false);
    expect(draft.document).toBeDefined();
    expect(draft.document?.nodes.some((node) => node.kind === 'branch')).toBe(true);
    expect(draft.document?.nodes.some((node) => node.kind === 'join')).toBe(true);

    const compiled = compileCanvasDocument(draft.document!, { now: '2026-11-29T00:00:00.000Z' });
    expect(compiled.ok).toBe(true);
    expect(compiled.snapshot?.sourceHash).toMatch(/^[0-9a-f]+$/);
    expect(compiled.config?.workflow.mode).toBe('state-machine');
    expect(compiled.config?.workflow.supervisor?.enabled).toBe(true);
    expect(validateCompiledStateMachine(compiled.config!)).toEqual([]);

    const prompt = buildRunBoardMarkdownPrompt({
      runId: 'run-release-1',
      workflowTitle: compiled.config!.workflow.name,
      workflowStatus: 'running',
      nodes: compiled.snapshot!.nodeMappings
        .filter((mapping) => mapping.stepId)
        .map((mapping) => ({
          id: mapping.canvasNodeId,
          title: mapping.stepId!,
          kind: 'agent' as const,
          status: 'completed' as const,
          score: 86,
          reviewDecision: 'complete' as const,
          evidence: ['测试与文档校验已完成'],
        })),
    });
    expect(prompt).toContain('aceharness:run id="run-release-1"');
    expect(prompt).toContain('低于 60 分才进入 iterate');
  });

  it('keeps legacy migration output executable and snapshot isolated', () => {
    const legacy = {
      workflow: {
        name: 'Legacy workflow',
        mode: 'state-machine' as const,
        states: [{
          id: 'main',
          name: '主流程',
          isInitial: true,
          isFinal: true,
          steps: [{ id: 'build', name: '构建', agent: 'builder', task: '构建项目', skills: [] }],
          transitions: [],
        }],
        maxTransitions: 50,
      },
      context: {},
    };

    const compiled = compileLegacyWorkflow(legacy, { now: '2026-11-29T00:00:00.000Z' });

    expect(compiled.ok).toBe(true);
    const snapshotName = compiled.snapshot!.config.workflow.name;
    compiled.config!.workflow.name = 'edited after compile';
    expect(compiled.snapshot!.config.workflow.name).toBe(snapshotName);
    expect(legacy.workflow.states[0].steps[0].name).toBe('构建');
  });
});
