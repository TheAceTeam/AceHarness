export const workflowPresetId = 'aceflow-workflow';
export const workflowPresetName = 'Workflow mode';
export const workflowPresetDescription = 'Design work as a state machine and delegate execution to workflow agents.';
export const opcPresetId = 'aceflow-opc';
export const opcPresetName = 'OPC mode';
export const opcPresetDescription = 'Assign work to specialized agents and track their tasks in the sidebar.';
export const taskToolName = 'aceflow_tasks';

export const workflowTools = {
  choices: 'aceflow_workflow_choices',
  role: 'aceflow_create_role',
  draft: 'aceflow_workflow_draft',
  status: 'aceflow_workflow_status',
  blockers: 'aceflow_workflow_blockers',
} as const;
