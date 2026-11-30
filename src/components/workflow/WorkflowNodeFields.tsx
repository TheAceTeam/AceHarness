'use client';

import { SingleCombobox, MultiCombobox, type ComboboxOption } from '@/components/ui/combobox';
import { Label } from '@/components/ui/label';
import { isWorkflowStepSelectableAgent } from '@/lib/agent/catalog';

export type WorkflowNodeAgent = Parameters<typeof isWorkflowStepSelectableAgent>[0] & {
  name: string;
  tags?: string[];
  description?: string;
};

export type WorkflowNodeResources = {
  availableSkills?: { name: string; description?: string }[];
  availableMcpServers?: { name: string; command?: string }[];
};

export function workflowAgentOptions(agents: WorkflowNodeAgent[], selected?: string): ComboboxOption[] {
  const options = agents.filter(isWorkflowStepSelectableAgent).map((agent) => ({
    value: agent.name,
    label: agent.name,
    keywords: agent.tags,
    description: agent.tags?.length ? agent.tags.join(' · ') : agent.description,
  }));
  if (selected && !options.some((option) => option.value === selected)) {
    options.unshift({ value: selected, label: selected, keywords: undefined, description: undefined });
  }
  return options;
}

export function WorkflowAgentField({ agents, value, onChange, disabled }: {
  agents: WorkflowNodeAgent[];
  value: string;
  onChange: (name: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label>执行 Agent</Label>
      <SingleCombobox ariaLabel="执行 Agent" placeholder="按名称或标签搜索" value={value}
        onValueChange={onChange} options={workflowAgentOptions(agents, value)} disabled={disabled} />
    </div>
  );
}

export function WorkflowNodeResourceFields({ availableSkills = [], availableMcpServers = [], skills, mcpServers, onSkillsChange, onMcpChange, disabled }: WorkflowNodeResources & {
  skills: string[];
  mcpServers: string[];
  onSkillsChange: (value: string[]) => void;
  onMcpChange: (value: string[]) => void;
  disabled?: boolean;
}) {
  return (
    <>
      <div className="min-w-0 space-y-1.5">
        <Label>节点 Skills</Label>
        <MultiCombobox value={skills} onValueChange={onSkillsChange} disabled={disabled} placeholder="选择 Skills"
          options={availableSkills.map(({ name, description }) => ({ value: name, label: name, description }))} />
      </div>
      <div className="min-w-0 space-y-1.5">
        <Label>节点 MCP</Label>
        <MultiCombobox value={mcpServers} onValueChange={onMcpChange} disabled={disabled} placeholder="选择 MCP"
          options={availableMcpServers.map(({ name, command }) => ({ value: name, label: name, description: command }))} />
      </div>
    </>
  );
}
