import { emitFsm } from "./fsm/emitter.js";
import { validateGraphIntegrity } from "./fsm/integrity.js";
import { parseFrontmatter, parseTypedBlocks } from "./markdown/bind.js";
import { solveTypes } from "./type/solver.js";
import type { FsmDiagnostic, LangxFsm } from "./core/types.js";

export { parseTypedBlocks } from "./markdown/bind.js";
export { parseTypeConstraint, parseTypeExpression } from "./type/parser.js";
export type {
  AnnotatableBlockKind,
  DerivedRelation,
  EffectHandlerBlock,
  ExecutionBlock,
  FsmDiagnostic,
  FsmSymbol,
  FsmTransition,
  LangxFsm,
  MarkdownNodeKind,
  TypeConstraint,
  TypeExpr,
  TypedBlock,
} from "./core/types.js";

export function compileLangxFsm(source: string, options: { filename?: string } = {}): LangxFsm {
  const diagnostics: FsmDiagnostic[] = [];
  const metadata = {
    ...parseFrontmatter(source, diagnostics),
    filename: options.filename,
  };
  const blocks = parseTypedBlocks(source, diagnostics);
  const constraints = blocks.flatMap((block) => block.constraints);
  const solution = solveTypes(blocks, diagnostics);

  const fsm = emitFsm(metadata, blocks, constraints, solution, diagnostics);
  validateGraphIntegrity(fsm, diagnostics);
  return fsm;
}
