export const BASE_TYPES = new Set([
  "Context",
  "Requirement",
  "Constraint",
  "Criteria",
  "Claim",
  "Decision",
  "Design",
  "Example",
  "TestCase",
  "Evidence",
  "Check",
  "Result",
  "Trace",
  "Diagnostic",
  "Reason",
  "Prompt",
  "Instruction",
  "Agent",
  "Skill",
  "Input",
  "Output",
  "Artifact",
  "Task",
  "Policy",
  "State",
  "Region",
  "Effect",
  "Handler",
]);

export const TERMINALS = new Set(["Accept", "Reject", "Skip", "Cancel", "Block"]);

export const CONSTRUCTORS = new Set([
  "Ok",
  "Fail",
  "Warn",
  "Unknown",
  "SupportedBy",
  "ContradictedBy",
  "CoveredBy",
  "CheckedBy",
  "Uses",
  "Consumes",
  "Produces",
  "DependsOn",
  "GeneratedBy",
  "Verifies",
  "Revises",
  "In",
  "On",
  "RetryWith",
  "ReviseWith",
  "WaitFor",
  "BlockedBy",
  "RecoverWith",
  "Error",
  "CompileError",
  "ToolError",
  "ModelError",
  "HumanDecision",
  "Performs",
  "Handles",
  "HandledBy",
  "ResumeWith",
  "Raises",
  "Intercepts",
  "EscalatesTo",
]);

export const RELATION_CONSTRUCTORS = new Set([
  "Ok",
  "Fail",
  "Warn",
  "Unknown",
  "SupportedBy",
  "ContradictedBy",
  "CoveredBy",
  "CheckedBy",
  "Uses",
  "Consumes",
  "Produces",
  "DependsOn",
  "GeneratedBy",
  "Verifies",
  "Revises",
  "In",
  "RetryWith",
  "ReviseWith",
  "WaitFor",
  "BlockedBy",
  "RecoverWith",
  "Performs",
  "Handles",
  "HandledBy",
  "ResumeWith",
  "Raises",
  "Intercepts",
  "EscalatesTo",
]);

export type TypeClass =
  | "Any"
  | "Reason"
  | "ProofValue"
  | "EvidenceLike"
  | "Check"
  | "Prompt"
  | "Usable"
  | "Consumable"
  | "Producible"
  | "TaskTarget"
  | "Region"
  | "Effect"
  | "Handler"
  | "Decision"
  | "Waitable"
  | "ErrorLike";

export interface ConstructorSignature {
  minArgs: number;
  maxArgs: number;
  args: TypeClass[];
}

export const CONSTRUCTOR_SIGNATURES = new Map<string, ConstructorSignature>([
  ["Ok", { minArgs: 1, maxArgs: 1, args: ["ProofValue"] }],
  ["Fail", { minArgs: 1, maxArgs: 2, args: ["ProofValue", "Reason"] }],
  ["Warn", { minArgs: 1, maxArgs: 1, args: ["ProofValue"] }],
  ["Unknown", { minArgs: 1, maxArgs: 1, args: ["ProofValue"] }],
  ["SupportedBy", { minArgs: 1, maxArgs: 1, args: ["EvidenceLike"] }],
  ["ContradictedBy", { minArgs: 1, maxArgs: 1, args: ["EvidenceLike"] }],
  ["CoveredBy", { minArgs: 1, maxArgs: 1, args: ["Any"] }],
  ["CheckedBy", { minArgs: 1, maxArgs: 1, args: ["Check"] }],
  ["Uses", { minArgs: 1, maxArgs: 1, args: ["Usable"] }],
  ["Consumes", { minArgs: 1, maxArgs: 1, args: ["Consumable"] }],
  ["Produces", { minArgs: 1, maxArgs: 1, args: ["Producible"] }],
  ["DependsOn", { minArgs: 1, maxArgs: 1, args: ["Any"] }],
  ["GeneratedBy", { minArgs: 1, maxArgs: 1, args: ["TaskTarget"] }],
  ["Verifies", { minArgs: 1, maxArgs: 1, args: ["Consumable"] }],
  ["Revises", { minArgs: 1, maxArgs: 1, args: ["Consumable"] }],
  ["In", { minArgs: 1, maxArgs: 1, args: ["Region"] }],
  ["On", { minArgs: 2, maxArgs: 2, args: ["Any", "TaskTarget"] }],
  ["RetryWith", { minArgs: 1, maxArgs: 1, args: ["TaskTarget"] }],
  ["ReviseWith", { minArgs: 1, maxArgs: 1, args: ["TaskTarget"] }],
  ["WaitFor", { minArgs: 1, maxArgs: 1, args: ["Waitable"] }],
  ["BlockedBy", { minArgs: 1, maxArgs: 1, args: ["Reason"] }],
  ["RecoverWith", { minArgs: 1, maxArgs: 1, args: ["TaskTarget"] }],
  ["Error", { minArgs: 1, maxArgs: 1, args: ["Reason"] }],
  ["CompileError", { minArgs: 1, maxArgs: 1, args: ["Reason"] }],
  ["ToolError", { minArgs: 1, maxArgs: 1, args: ["Reason"] }],
  ["ModelError", { minArgs: 1, maxArgs: 1, args: ["Reason"] }],
  ["HumanDecision", { minArgs: 1, maxArgs: 1, args: ["Decision"] }],
  ["Performs", { minArgs: 1, maxArgs: 1, args: ["Effect"] }],
  ["Handles", { minArgs: 1, maxArgs: 1, args: ["Effect"] }],
  ["HandledBy", { minArgs: 1, maxArgs: 1, args: ["Handler"] }],
  ["ResumeWith", { minArgs: 1, maxArgs: 1, args: ["Consumable"] }],
  ["Raises", { minArgs: 1, maxArgs: 1, args: ["ErrorLike"] }],
  ["Intercepts", { minArgs: 1, maxArgs: 1, args: ["Effect"] }],
  ["EscalatesTo", { minArgs: 1, maxArgs: 1, args: ["TaskTarget"] }],
]);

export const TYPE_CLASS_MEMBERS = new Map<TypeClass, string[]>([
  ["Any", []],
  ["Reason", ["Reason"]],
  ["ProofValue", ["Evidence", "Result", "Trace", "Diagnostic", "Artifact", "Output", "Claim", "Requirement", "Criteria"]],
  ["EvidenceLike", ["Evidence", "Result", "Trace", "Diagnostic", "Artifact"]],
  ["Check", ["Check", "Task"]],
  ["Prompt", ["Prompt"]],
  ["Usable", ["Prompt", "Agent", "Skill", "Artifact", "Policy", "Handler", "Instruction"]],
  ["Consumable", ["Context", "Requirement", "Constraint", "Criteria", "Claim", "Decision", "Design", "Example", "TestCase", "Evidence", "Result", "Trace", "Diagnostic", "Input", "Output", "Artifact", "Prompt", "Instruction", "Policy"]],
  ["Producible", ["Evidence", "Result", "Trace", "Diagnostic", "Output", "Artifact", "Claim", "Decision", "Design"]],
  ["TaskTarget", ["Task", "Check"]],
  ["Region", ["Region"]],
  ["Effect", ["Effect"]],
  ["Handler", ["Handler"]],
  ["Decision", ["Decision"]],
  ["Waitable", ["Input", "Effect", "Handler", "Task", "Check", "Policy"]],
  ["ErrorLike", ["Effect", "Reason", "Diagnostic"]],
]);
