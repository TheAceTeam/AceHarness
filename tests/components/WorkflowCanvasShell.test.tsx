// @vitest-environment jsdom

import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import WorkflowCanvasShell from '@/components/workflow/WorkflowCanvasShell';
import type { WorkflowCanvasDocument } from '@/lib/workflow/canvas-contract';

const documentFixture: WorkflowCanvasDocument = {
  schemaVersion: 1,
  executionProfile: 'state-machine-canonical',
  nodes: [
    { id: 'start', kind: 'start', title: '开始', position: { x: 0, y: 0 } },
    { id: 'branch', kind: 'branch', title: '并发分支', position: { x: 220, y: 0 }, branch: { outputNames: ['A', 'B'], concurrent: true } },
    { id: 'agent', kind: 'agent', title: '审查 Agent', position: { x: 460, y: -80 }, agent: { name: 'reviewer', skills: [], review: { reviewEnabled: true } } },
    { id: 'join', kind: 'join', title: '汇合', position: { x: 700, y: 0 }, join: { policy: 'all' } },
    { id: 'end', kind: 'end', title: '完成', position: { x: 920, y: 0 } },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'branch' },
    { id: 'e2', source: 'branch', target: 'agent' },
    { id: 'e3', source: 'agent', target: 'join' },
    { id: 'e4', source: 'branch', target: 'join' },
    { id: 'e5', source: 'join', target: 'end' },
  ],
};

describe('WorkflowCanvasShell', () => {
  it('renders the shared canvas, branch/join cards and agent review state', () => {
    render(<WorkflowCanvasShell document={documentFixture} mode="lightweight" onChange={vi.fn()} />);
    expect(screen.getByRole('region', { name: '轻量工作流画布' })).toBeInTheDocument();
    expect(screen.getAllByText('并发分支').length).toBeGreaterThan(0);
    expect(screen.getByText('Join · all')).toBeInTheDocument();
    expect(screen.getByText('审查')).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: '组件库' })).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: '属性面板' })).toBeInTheDocument();
  });

  it('adds a node from the connection stack and validates the document', () => {
    const onChange = vi.fn();
    const onValidate = vi.fn();
    render(<WorkflowCanvasShell document={documentFixture} mode="state-machine" onChange={onChange} onValidate={onValidate} />);
    fireEvent.click(screen.getByRole('button', { name: /Agent$/ }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ nodes: expect.arrayContaining([expect.objectContaining({ kind: 'agent' })]) }));
    fireEvent.click(screen.getByRole('button', { name: /校验/ }));
    expect(onValidate).toHaveBeenCalledWith(expect.anything());
  });
});
