// @vitest-environment jsdom
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import LightweightWorkflowDesignPanel, {
  hasLightweightWorkflowTopology,
} from '@/components/LightweightWorkflowDesignPanel';
import type { StateMachineState } from '@/lib/core/schemas';
import { LIGHTWEIGHT_TASKLIST_SKILL } from '@/lib/workflow/lightweight';

const apiMocks = vi.hoisted(() => ({
  getConfig: vi.fn(),
}));

vi.mock('@/lib/core/api', () => ({
  configApi: apiMocks,
}));

vi.mock('@/components/ui/combobox', () => ({
  MultiCombobox: () => null,
  SingleCombobox: ({ value, onValueChange, options = [] }: any) => (
    <select
      aria-label="执行 Agent"
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
    >
      <option value="">请选择</option>
      {options.map((option: any) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  ),
}));

function createStates(): StateMachineState[] {
  return [{
    name: '执行',
    isInitial: true,
    isFinal: true,
    transitions: [],
    steps: [{
      type: 'agent' as const,
      name: '执行任务',
      agent: 'developer',
      task: '完成任务清单中的工作。',
      skills: [LIGHTWEIGHT_TASKLIST_SKILL, 'review-skill'],
      specTaskBinding: { taskIds: ['T1.1'], requirementIds: [], artifactKeys: [] },
    }],
  }];
}

describe('LightweightWorkflowDesignPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('keeps the fixed topology and required skill out of the editable surface', () => {
    const states = createStates();
    const onStatesChange = vi.fn();
    render(
      <LightweightWorkflowDesignPanel
        states={states}
        onStatesChange={onStatesChange}
        availableAgents={[{ name: 'developer', description: '实现任务' }]}
        metadata={{
          workflowName: '任务清单工作流',
          workspace: 'C:/workspace/demo',
        }}
      />,
    );

    expect(screen.getByText('轻量工作流设计')).toBeInTheDocument();
    expect(screen.queryByText('任务清单目录（只读）')).not.toBeInTheDocument();
    expect(screen.queryByText('docs/tasklists/tasklist-flow')).not.toBeInTheDocument();
    expect(screen.queryByText(LIGHTWEIGHT_TASKLIST_SKILL)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('步骤 Skills')).not.toBeInTheDocument();
    expect(screen.queryByText('状态转移规则')).not.toBeInTheDocument();
    expect(screen.queryByText('添加状态')).not.toBeInTheDocument();
    expect(hasLightweightWorkflowTopology(states)).toBe(true);
  });

  test('configures a required startup parameter from the start node', () => {
    const onTaskInputFieldsChange = vi.fn();
    render(
      <LightweightWorkflowDesignPanel
        states={createStates()}
        availableAgents={[{ name: 'developer' }]}
        onTaskInputFieldsChange={onTaskInputFieldsChange}
      />,
    );

    fireEvent.click(screen.getByText('开始', { exact: true }));
    expect(screen.getByText('没有启动参数')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '添加参数' }));
    fireEvent.change(screen.getByLabelText('显示名称'), { target: { value: 'Issue 链接' } });
    fireEvent.change(screen.getByLabelText('参数键'), { target: { value: 'issueUrl' } });
    fireEvent.click(screen.getByRole('switch', { name: '必填' }));
    fireEvent.click(screen.getByRole('button', { name: '应用' }));
    expect(onTaskInputFieldsChange).toHaveBeenCalledWith([
      { id: 'issueUrl', label: 'Issue 链接', type: 'text', required: true },
    ]);
  });

  test('uses the shared canvas entry and keeps the system Supervisor out of executable nodes', () => {
    render(
      <LightweightWorkflowDesignPanel
        states={createStates()}
        onStatesChange={vi.fn()}
        availableAgents={[
          { name: 'default-supervisor', roleType: 'supervisor', catalogVisibility: 'system' },
          { name: 'developer', description: '实现任务' },
        ]}
      />,
    );

    expect(screen.getByRole('region', { name: '轻量工作流画布' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Agent' })).toBeInTheDocument();
    expect(screen.queryByText('default-supervisor')).not.toBeInTheDocument();
  });

  test('exposes branch, join and review controls through the shared canvas', () => {
    render(
      <LightweightWorkflowDesignPanel
        states={createStates()}
        onStatesChange={vi.fn()}
        availableAgents={[{ name: 'developer' }]}
      />,
    );

    expect(screen.getByRole('button', { name: '并发分支' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '汇合' })).toBeInTheDocument();
    fireEvent.click(screen.getByText('执行任务'));
    expect(screen.getByText(/Supervisor 审查/)).toBeInTheDocument();
  });
});
