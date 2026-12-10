const workflowRolePlaceholder = "ROLE_ID_FROM_CATALOG";
const langxWorkflowExample = `---
format: langx.fsm
version: 1
id: workspace-overview
initial: inventory
maxTransitions: 4
---

<!-- reader <: Agent -->
## Workspace reader

${workflowRolePlaceholder}

<!-- inventory <: Region -->
## Inspect the workspace

<!-- workspace-lock <: Constraint -->
## Read-only scope

Keep the working tree unchanged.

<!-- overview-criteria <: Criteria -->
## Verification criteria

Cite existing files for each reported entry point and command. Mark commands that were not run.

<!-- entrypoints <: Artifact -->
## Entry point inventory

List the application entry point and the main module boundaries.

<!-- commands <: Artifact -->
## Build and test command inventory

List build and test commands with their configuration sources.

<!-- overview <: Evidence -->
## Verified workspace overview

Combine both inventories and record gaps in the evidence.

<!-- inspect-entrypoints <: Task & In<inventory> & Uses<reader> & Produces<entrypoints> -->
## Find application entry points

Read the package entry and source directories.

### Scope

Read only application source and entry-point declarations.

### Acceptance

Each entry comes with an existing path and its purpose.

<!-- inspect-commands <: Task & In<inventory> & Uses<reader> & Produces<commands> -->
## Find project commands

Inspect package scripts and project automation configuration.

### Scope

Read only manifests and automation files.

### Acceptance

Every listed command cites the file that declares it.

<!-- verify-overview <: Check & In<inventory> & Uses<reader> & Consumes<entrypoints> & Consumes<commands> & Produces<overview> & Verifies<overview-criteria> & On<Ok<overview>, confirm> & On<Warn<overview>, confirm> & On<Fail<overview>, Reject> -->
## Verify and combine the findings

Compare both outputs with the workspace and report the actual evidence.

### Scope

Read only the referenced files and the two inventories.

<!-- confirm <: Decision & On<approved, Accept> & On<rejected, Reject> -->
## Confirm the workspace overview

Review the inventory, documented commands, and any gaps.
`;
const langxWorkflowGuide = [
  "Write a LangX Markdown document with YAML frontmatter carrying format: langx.fsm, version: 1, a lowercase kebab-case id, initial (the entry Region or Decision symbol), and a positive maxTransitions.",
  `Put each top-level symbol annotation immediately before a Markdown heading. Example annotation: <!-- inspect <: Task & In<phase> & Uses<reader> & Produces<report> -->. Use simple kebab-case symbols. Each Agent block body is exactly the saved role ID from the catalog. Replace ${workflowRolePlaceholder} in the example with the actual ID before submitting.`,
  "Use Region blocks for phases, Task or Check blocks for work, Artifact blocks for independently acceptable deliverables and Evidence for reports. Each task describes its work under its heading, uses a subheading named Scope for its work boundary and an Acceptance subheading for verifiable criteria. Cite declared Requirement or Criteria symbols using Verifies<symbol> to supply additional acceptance criteria. Confirmed decisions belong in Constraint blocks.",
  "Each task declares In<region>, Uses<agent> and its distinct output with Produces<symbol>. Attach supporting files and records to their natural deliverable. Use Consumes<symbol> to wait for an output or include a declared input or constraint. Use DependsOn<task> for a dependency without a named artifact. Independent tasks in a Region can run together. Outputs consumed across Regions need a phase that precedes the consumer on every path.",
  "End each Region with one Check that depends on the work it will verify and emits an evidence-based verdict. On<Ok<report>, target>, On<Warn<report>, target> and On<Fail<report>, target> route its verdict to Regions, Decisions, or the terminal targets Accept and Reject. The report is produced by the Check. A Decision has approval text and On<approved, target> plus On<rejected, target>. Other checks can run as ordinary tasks."
].join("\n\n");
export {
  langxWorkflowExample,
  langxWorkflowGuide,
  workflowRolePlaceholder
};
