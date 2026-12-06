// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, test } from 'vitest';

import StateMachineDiagram from '@/components/StateMachineDiagram';
import type { ReviewPolicy, StateMachineState, WorkflowStep } from '@/lib/core/schemas';

function policy(mode: ReviewPolicy['mode']): ReviewPolicy {
  return {
    mode,
    source: mode === 'adversarial' ? 'ai' : 'user',
    locked: mode === 'standard',
    confidence: 'high',
    riskSignals: [],
    rationale: mode === 'adversarial' ? '需要独立挑战。' : '本次关闭对抗。',
  };
}

function step(input: Partial<WorkflowStep> & Pick<WorkflowStep, 'name'>): WorkflowStep {
  return {
    agent: 'reviewer',
    task: input.name,
    ...input,
  };
}

describe('StateMachineDiagram run semantics', () => {
  test('dims the approval node exactly when it has no visible transition', async () => {
    const state: StateMachineState = {
      name: '覆盖校验',
      description: '需要人工审查',
      isInitial: true,
      isFinal: false,
      requireHumanApproval: true,
      steps: [],
      transitions: [],
    };
    const diagram = (requiresApproval: boolean) => (
      <div style={{ width: 1200, height: 800 }}>
        <StateMachineDiagram states={[{ ...state, requireHumanApproval: requiresApproval }]} />
      </div>
    );
    const { container, rerender } = render(diagram(false));
    const approval = container.querySelector('[data-id="__human_approval__"]')!;
    await waitFor(() => expect(approval).toHaveStyle({ opacity: '0.5' }));

    rerender(diagram(true));
    await waitFor(() => expect(approval).not.toHaveStyle({ opacity: '0.5' }));

    fireEvent.click(screen.getByRole('button', { name: /隐藏未执行路径/ }));
    await waitFor(() => expect(approval).toHaveStyle({ opacity: '0.5' }));

    fireEvent.mouseEnter(approval);
    await waitFor(() => expect(approval).not.toHaveStyle({ opacity: '0.5' }));
    fireEvent.mouseLeave(approval);
    await waitFor(() => expect(approval).toHaveStyle({ opacity: '0.5' }));
  });

  test('colors same-named steps by their own state and execution status', async () => {
    const states: StateMachineState[] = ['准备', '分析', '交付'].map((name, index) => ({
      name,
      isInitial: index === 0,
      isFinal: false,
      steps: [step({ name: '标准裁决收口' })],
      transitions: [],
    }));

    const { container } = render(
      <StateMachineDiagram states={states} currentState="分析"
        currentStep="分析-标准裁决收口" isRunning
        completedSteps={['准备-标准裁决收口']} />,
    );

    const pill = (stateName: string) => container
      .querySelector(`[data-id="${stateName}"] [aria-label="标准裁决收口：标准步骤"]`)
      ?.parentElement;
    await waitFor(() => expect(pill('准备')).toHaveClass('bg-green-100'));
    expect(pill('分析')).toHaveClass('bg-blue-500');
    expect(pill('交付')).toHaveClass('bg-gray-100');
  });

  test('keeps explicit approval states when the synthetic approval node is disabled', async () => {
    const states: StateMachineState[] = [
      {
        name: '确认方案',
        type: 'human-checkpoint',
        isInitial: true,
        isFinal: false,
        steps: [],
        transitions: [{ to: '完成', condition: {}, priority: 100, label: '批准' }],
      },
      {
        name: '完成',
        isInitial: false,
        isFinal: true,
        steps: [],
        transitions: [],
      },
    ];
    const { container } = render(
      <div style={{ width: 1200, height: 800 }}>
        <StateMachineDiagram states={states} includeSyntheticApproval={false} />
      </div>,
    );

    expect(await screen.findByText('确认方案')).toBeInTheDocument();
    expect(container.querySelector('[data-id="__human_approval__"]')).toBeNull();
    expect(screen.getByText('完成')).toBeInTheDocument();
  });

  test('renders the real run mode, adversarial roles, and isolated sessions instead of inferring from names', async () => {
    const states: StateMachineState[] = [
      {
        name: '按需状态',
        description: '本次实际采用对抗编排',
        isInitial: true,
        isFinal: false,
        reviewPolicy: policy('adversarial'),
        steps: [
          step({ name: '生成方案', role: 'defender', agentInstanceId: 'review-instance-defender' }),
          step({ name: '质疑方案', role: 'attacker', agentInstanceId: 'review-instance-attacker' }),
          step({ name: '裁决方案', role: 'judge', agentInstanceId: 'review-instance-judge' }),
        ],
        transitions: [],
      },
      {
        name: '关闭状态',
        description: '步骤名称保留但按标准模式运行',
        isInitial: false,
        isFinal: false,
        reviewPolicy: policy('standard'),
        steps: [
          step({ name: '质疑方案', provenance: { origin: 'user' } }),
          step({ name: '裁决方案', provenance: { origin: 'user', managedRole: 'standard-closer' } }),
        ],
        transitions: [],
      },
    ];

    render(<div style={{ width: 1200, height: 800 }}><StateMachineDiagram states={states} /></div>);

    expect(await screen.findByLabelText('按需状态：本次对抗')).toBeInTheDocument();
    expect(screen.getByLabelText('关闭状态：本次标准')).toBeInTheDocument();
    expect(screen.getByLabelText('生成方案：执行方')).toBeInTheDocument();
    expect(screen.getByLabelText('质疑方案：挑战方')).toBeInTheDocument();
    expect(screen.getByLabelText('裁决方案：裁决方')).toBeInTheDocument();
    expect(screen.getAllByText('独立')).toHaveLength(4); // 3 steps plus the legend
    expect(screen.getByLabelText('质疑方案：标准步骤')).toBeInTheDocument();
    expect(screen.getByLabelText('裁决方案：标准收口')).toBeInTheDocument();
  });
});
