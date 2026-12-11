export type RelationRole =
  | "proof"
  | "support"
  | "coverage"
  | "check"
  | "use"
  | "consume"
  | "produce"
  | "depend"
  | "generate"
  | "verify"
  | "revise"
  | "membership"
  | "retry"
  | "reviseWith"
  | "wait"
  | "blocked"
  | "recover"
  | "perform"
  | "handle"
  | "handledBy"
  | "resume"
  | "raise"
  | "intercept"
  | "escalate";

export type RelationDirection = "subject-to-arg" | "arg-to-subject";

export interface RelationSchema {
  semantic: string;
  role: RelationRole;
  direction: RelationDirection;
}

export const RELATION_SCHEMAS = new Map<string, RelationSchema>([
  ["Ok", { semantic: "proves", role: "proof", direction: "arg-to-subject" }],
  ["Fail", { semantic: "disproves", role: "proof", direction: "arg-to-subject" }],
  ["Warn", { semantic: "warns", role: "proof", direction: "arg-to-subject" }],
  ["Unknown", { semantic: "leaves-unknown", role: "proof", direction: "arg-to-subject" }],
  ["SupportedBy", { semantic: "supports", role: "support", direction: "arg-to-subject" }],
  ["ContradictedBy", { semantic: "contradicts", role: "support", direction: "arg-to-subject" }],
  ["CoveredBy", { semantic: "covers", role: "coverage", direction: "arg-to-subject" }],
  ["CheckedBy", { semantic: "checks", role: "check", direction: "arg-to-subject" }],
  ["Uses", { semantic: "uses", role: "use", direction: "subject-to-arg" }],
  ["Consumes", { semantic: "input-of", role: "consume", direction: "arg-to-subject" }],
  ["Produces", { semantic: "produces", role: "produce", direction: "subject-to-arg" }],
  ["DependsOn", { semantic: "depends-on", role: "depend", direction: "subject-to-arg" }],
  ["GeneratedBy", { semantic: "generates", role: "generate", direction: "arg-to-subject" }],
  ["Verifies", { semantic: "verifies", role: "verify", direction: "subject-to-arg" }],
  ["Revises", { semantic: "revises", role: "revise", direction: "subject-to-arg" }],
  ["In", { semantic: "belongs-to-region", role: "membership", direction: "subject-to-arg" }],
  ["RetryWith", { semantic: "retries-with", role: "retry", direction: "subject-to-arg" }],
  ["ReviseWith", { semantic: "revises-with", role: "reviseWith", direction: "subject-to-arg" }],
  ["WaitFor", { semantic: "waits-for", role: "wait", direction: "subject-to-arg" }],
  ["BlockedBy", { semantic: "blocked-by", role: "blocked", direction: "subject-to-arg" }],
  ["RecoverWith", { semantic: "recovers-with", role: "recover", direction: "subject-to-arg" }],
  ["Performs", { semantic: "may-raise-effect", role: "perform", direction: "subject-to-arg" }],
  ["Handles", { semantic: "handles-effect", role: "handle", direction: "subject-to-arg" }],
  ["HandledBy", { semantic: "interprets", role: "handledBy", direction: "arg-to-subject" }],
  ["ResumeWith", { semantic: "resumes-with", role: "resume", direction: "subject-to-arg" }],
  ["Raises", { semantic: "raises", role: "raise", direction: "subject-to-arg" }],
  ["Intercepts", { semantic: "intercepts", role: "intercept", direction: "subject-to-arg" }],
  ["EscalatesTo", { semantic: "escalates-to", role: "escalate", direction: "subject-to-arg" }],
]);

export function relationSchema(name: string): RelationSchema {
  return RELATION_SCHEMAS.get(name) ?? {
    semantic: name,
    role: "support",
    direction: "subject-to-arg",
  };
}
