export type FsmDiagnosticLevel = "error" | "warning";

export interface FsmDiagnostic {
  level: FsmDiagnosticLevel;
  message: string;
  line?: number;
}

export type TypeExpr =
  | { kind: "name"; name: string }
  | { kind: "apply"; name: string; args: TypeExpr[] }
  | { kind: "intersection"; items: TypeExpr[] }
  | { kind: "union"; items: TypeExpr[] };

export interface TypeConstraint {
  symbol: string;
  subject: string;
  op: "<:";
  expr: TypeExpr;
  type: TypeExpr;
  raw: string;
  line: number;
}

export type MarkdownNodeKind =
  | "root"
  | "yaml"
  | "heading"
  | "paragraph"
  | "blockquote"
  | "list"
  | "listItem"
  | "code"
  | "html"
  | "thematicBreak"
  | "definition"
  | "footnoteDefinition"
  | "table"
  | "tableRow"
  | "tableCell"
  | "text"
  | "emphasis"
  | "strong"
  | "delete"
  | "inlineCode"
  | "break"
  | "link"
  | "image"
  | "linkReference"
  | "imageReference"
  | "footnoteReference"
  | "unknown";

export type AnnotatableBlockKind =
  | "heading"
  | "paragraph"
  | "blockquote"
  | "list"
  | "listItem"
  | "code"
  | "html"
  | "thematicBreak"
  | "definition"
  | "footnoteDefinition"
  | "table";

export interface TypedBlock {
  id: string;
  constraints: TypeConstraint[];
  markdown: string;
  nodeKind: MarkdownNodeKind;
  blockKind: AnnotatableBlockKind;
  span: { startLine: number; endLine: number };
}

export interface FsmSymbol {
  id: string;
  name: string;
  types: string[];
  upper?: string;
  nodeKind: MarkdownNodeKind;
  blockKind: AnnotatableBlockKind;
  markdown: string;
  content: string;
  span: { startLine: number; endLine: number };
  source: {
    kind: AnnotatableBlockKind;
    startLine: number;
    endLine: number;
  };
  generated?: boolean;
}

export interface DerivedRelation {
  source: string;
  relation: string;
  semantic: string;
  role: string;
  target?: string;
  targetType?: string;
  reason?: string;
  constraintSource: string;
  constraintTarget?: string;
  args: TypeExpr[];
}

export interface ExecutionBlock {
  id: string;
  kind: "Task" | "Check" | "Prompt" | "Artifact";
  subgraph?: string;
  prompt?: string;
  promptMarkdown?: string;
  promptBundle: PromptBundle;
  agents: string[];
  agentMarkdown: Record<string, string>;
  skills: string[];
  skillMarkdown: Record<string, string>;
  consumes: string[];
  inputs: string[];
  transitiveConsumes: string[];
  consumeMarkdown: Record<string, string>;
  context: PromptContext;
  produces: string[];
  outputs: string[];
  produceMarkdown: Record<string, string>;
  effects: string[];
  handledEffects: string[];
  raisedEffects: string[];
  raisedReasons: string[];
  raisedDiagnostics: string[];
  effectMarkdown: Record<string, string>;
  handlers: string[];
  transitions: FsmTransition[];
  markdown: string;
}

export interface PromptBundle {
  text: string;
  sections: Array<{
    kind: "contract" | "state" | "prompt" | "stateMarkdown" | "agent" | "skill" | "input" | "output" | "effect" | "transition";
    id?: string;
    title: string;
    markdown: string;
  }>;
}

export interface PromptContext {
  targets: string[];
  constraints: string[];
  evidence: string[];
  instructions: string[];
  references: string[];
  retained: Array<{ id: string; reason: "direct" | "related-constraint" | "proof" | "dependency"; distance: number }>;
}

export interface EffectHandlerBlock {
  id: string;
  handles: string[];
  handleMarkdown: Record<string, string>;
  agents: string[];
  agentMarkdown: Record<string, string>;
  skills: string[];
  skillMarkdown: Record<string, string>;
  resumeWith: string[];
  resumeMarkdown: Record<string, string>;
  markdown: string;
}

export interface SubgraphBlock {
  id: string;
  consumes: string[];
  produces: string[];
  states: string[];
  entry: string[];
  joins: string[];
  exits: string[];
  internalTransitions: FsmTransition[];
  dataDependencies: Array<{ from: string; to: string; evidence: string }>;
  markdown: string;
}

export interface FsmTransition {
  from: string;
  on: TypeExpr;
  condition: string;
  to: string;
}

export interface LangxFsm {
  format: "langx.fsm";
  version: 1;
  metadata: Record<string, unknown>;
  symbols: FsmSymbol[];
  constraints: TypeConstraint[];
  derivedRelations: DerivedRelation[];
  executionBlocks: ExecutionBlock[];
  effectHandlers: EffectHandlerBlock[];
  subgraphs: SubgraphBlock[];
  fsm: {
    lifecycleStates: string[];
    states: Array<{ id: string; kind: "Task" | "Check" | "Prompt" | "Artifact" | "terminal"; subgraph?: string }>;
    initial?: string;
    terminals: string[];
    transitions: FsmTransition[];
    eventContract: {
      requiredFields: string[];
      optionalFields: string[];
    };
  };
  diagnostics: FsmDiagnostic[];
}

export interface MdastNode {
  type: string;
  value?: string;
  depth?: number;
  children?: MdastNode[];
  position?: {
    start: { line: number; offset?: number };
    end: { line: number; offset?: number };
  };
}
