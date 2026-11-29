import { describe, expect, it } from 'vitest';
import {
  buildRunBoardMarkdownPrompt,
  validateRunBoardMarkdown,
} from '@/lib/workflow/markdown-run-board';

describe('prompt-generated Markdown run board contract', () => {
  it('builds a stable prompt with branch, join and Supervisor requirements', () => {
    const prompt = buildRunBoardMarkdownPrompt({
      runId: 'run-1',
      workflowTitle: '发布流程',
      workflowStatus: 'running',
      requirements: '完成发布验收',
      nodes: [
        { id: 'agent-a', title: '实现', kind: 'agent', status: 'completed', score: 72, reviewDecision: 'complete' },
        { id: 'branch-1', title: '并发分支', kind: 'branch', status: 'running', branchId: 'a' },
        { id: 'join-1', title: '汇合', kind: 'join', status: 'waiting', joinPolicy: 'all' },
      ],
    });
    expect(prompt).toContain('只输出完整 Markdown');
    expect(prompt).toContain('低于 60 分才进入 iterate');
    expect(prompt).toContain('## 并发分支与汇合');
    expect(prompt).toContain('aceharness:node id="agent-a"');
  });

  it('accepts the required Markdown layout and detects duplicate nodes and invalid scores', () => {
    const valid = [
      '# 发布流程',
      '<!-- aceharness:run id="run-1" -->',
      '## 运行摘要',
      '## 节点状态',
      '<!-- aceharness:node id="agent-a" -->',
      '## 并发分支与汇合',
      '## 任务与证据',
      '## Supervisor 评审',
      '| Node | Score | Decision | Iteration | Reason |',
      '| agent-a | 72 | complete | 1 | 证据充分 |',
      '## 子运行与产物',
    ].join('\n');
    expect(validateRunBoardMarkdown(valid)).toMatchObject({ ok: true });

    const invalid = `${valid}\n<!-- aceharness:node id="agent-a" -->\n| agent-a | 120 | iterate | 2 | 缺陷 |`;
    expect(validateRunBoardMarkdown(invalid)).toMatchObject({
      ok: false,
      duplicateNodeIds: ['agent-a'],
      invalidScores: ['agent-a'],
    });
  });
});
