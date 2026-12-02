import { describe, expect, test } from 'vitest';
import { compareSkillWorkflowSource, skillToWorkflowDraft } from '@/lib/workflow/skill-to-workflow';

const header = (workflow: string, body = '按流程完成任务。') => `---\nname: demo-process\ndescription: 用于测试的流程 Skill\nworkflow:\n${workflow}\n---\n${body}`;

describe('skill to workflow draft conversion', () => {
  test('creates a canonical, traceable draft without executing it', () => {
    const draft = skillToWorkflowDraft({
      skillName: 'demo-process',
      sourcePath: 'skills/demo/SKILL.md',
      content: header('  title: Demo\n  agent: planner\n  steps:\n    - id: inspect\n      title: 检查\n      task: 检查输入\n    - id: deliver\n      title: 交付\n      task: 输出结果\n'),
    });

    expect(draft.draft).toBe(true);
    expect(draft.executable).toBe(false);
    expect(draft.requiresConfirmation).toBe(true);
    expect(draft.diagnostics.some((item) => item.severity === 'error')).toBe(false);
    expect(draft.document?.executionProfile).toBe('state-machine-canonical');
    expect(draft.document?.nodes.map((node) => node.id)).toEqual(['start', 'inspect', 'deliver', 'end']);
    expect(draft.document?.nodes[1].executionData?.source).toMatchObject({
      skillName: 'demo-process',
      sourcePath: 'skills/demo/SKILL.md',
      protocolVersion: '1',
    });
    expect(draft.document?.nodes[1].agent?.skills).toContain('aceharness-tasklist');
    expect(draft.source.contentHash).toMatch(/^[a-f0-9]{64}$/);
  });

  test('models declared branches as concurrent fan-out and join', () => {
    const draft = skillToWorkflowDraft({
      skillName: 'parallel-process',
      content: header('  branches:\n    - id: research\n      steps:\n        - id: search\n          title: 搜索\n    - id: review\n      steps:\n        - id: check\n          title: 审核\n'),
    });

    expect(draft.document?.nodes.find((node) => node.kind === 'branch')?.branch?.concurrent).toBe(true);
    expect(draft.document?.nodes.find((node) => node.kind === 'join')?.join?.policy).toBe('all');
    const joinId = draft.document?.nodes.find((node) => node.kind === 'join')?.id;
    expect(draft.document?.edges.filter((edge) => edge.target === joinId)).toHaveLength(2);
    expect(draft.diagnostics.some((item) => item.severity === 'error')).toBe(false);
  });

  test('diagnoses knowledge skills and unsupported cycles', () => {
    const knowledge = skillToWorkflowDraft({
      skillName: 'knowledge',
      content: '---\nname: knowledge\ndescription: 只是知识说明\n---\n解释领域知识。',
    });
    expect(knowledge.document).toBeUndefined();
    expect(knowledge.diagnostics.map((item) => item.code)).toContain('skill-not-process');

    const cycle = skillToWorkflowDraft({
      skillName: 'cycle',
      content: header('  steps:\n    - title: 循环检查\n', '循环检查直到通过。'),
    });
    expect(cycle.diagnostics.map((item) => item.code)).toContain('unsupported-cycle');
  });

  test('returns a locatable diagnostic for malformed frontmatter', () => {
    const draft = skillToWorkflowDraft({ skillName: 'broken', content: 'name: broken\n无 frontmatter' });
    expect(draft.document).toBeUndefined();
    expect(draft.diagnostics[0]).toMatchObject({ severity: 'error', code: 'invalid-frontmatter' });
    expect(draft.executable).toBe(false);
  });

  test('reports source changes without mutating or executing the draft', () => {
    const draft = skillToWorkflowDraft({ skillName: 'source-check', content: header('  steps:\n    - title: 一步\n') });
    expect(compareSkillWorkflowSource(draft.source, header('  steps:\n    - title: 一步\n'))).toMatchObject({ status: 'unchanged' });
    expect(compareSkillWorkflowSource(draft.source, header('  steps:\n    - title: 两步\n'))).toMatchObject({ status: 'changed' });
  });

  test('keeps malformed branch declarations as diagnostics instead of throwing', () => {
    const draft = skillToWorkflowDraft({
      skillName: 'bad-branch',
      content: header('  branches:\n    - id: only\n      steps:\n        - title: 仅一条\n'),
    });
    expect(draft.document).toBeUndefined();
    expect(draft.diagnostics.map((item) => item.code)).toContain('branch-count');
  });
});
