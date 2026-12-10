const workflowPresetId = "aceflow-workflow";
const workflowPresetName = "Workflow mode";
const workflowPresetDescription = "Design work as a state machine and delegate execution to workflow agents.";
const opcPresetId = "aceflow-opc";
const opcPresetName = "OPC mode";
const opcPresetDescription = "Assign work to specialized agents and track their tasks in the sidebar.";
const taskToolName = "aceflow_tasks";
const workflowTools = {
  choices: "aceflow_workflow_choices",
  role: "aceflow_create_role",
  draft: "aceflow_workflow_draft",
  status: "aceflow_workflow_status",
  blockers: "aceflow_workflow_blockers"
};
export {
  opcPresetDescription,
  opcPresetId,
  opcPresetName,
  taskToolName,
  workflowPresetDescription,
  workflowPresetId,
  workflowPresetName,
  workflowTools
};
