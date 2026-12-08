import {
  BASE_TYPES,
  CONSTRUCTOR_SIGNATURES,
  CONSTRUCTORS,
  RELATION_CONSTRUCTORS,
  TERMINALS,
  TYPE_CLASS_MEMBERS,
  type TypeClass,
} from "./prelude.js";
import { relationSchema } from "./relations.js";
import { extractNameRefs, flattenIntersection, hasType } from "./ast.js";
import { formatTypeExpr } from "./format.js";
import type {
  DerivedRelation,
  FsmDiagnostic,
  FsmSymbol,
  FsmTransition,
  TypeConstraint,
  TypeExpr,
  TypedBlock,
} from "../core/types.js";

export interface TypeSolution {
  symbols: FsmSymbol[];
  typeIndex: Map<string, Set<string>>;
  relations: DerivedRelation[];
  transitions: FsmTransition[];
}

export function solveTypes(blocks: TypedBlock[], diagnostics: FsmDiagnostic[]): TypeSolution {
  const constraints = blocks.flatMap((block) => block.constraints);
  const symbols = buildSymbols(blocks, diagnostics);
  const typeIndex = new Map(symbols.map((symbol) => [symbol.id, new Set(symbol.types)]));

  validateConstraints(constraints, typeIndex, diagnostics);

  return {
    symbols,
    typeIndex,
    relations: deriveRelations(constraints),
    transitions: deriveTransitions(constraints, diagnostics),
  };
}

function buildSymbols(blocks: TypedBlock[], diagnostics: FsmDiagnostic[]): FsmSymbol[] {
  const seen = new Set<string>();
  const symbols: FsmSymbol[] = [];

  for (const block of blocks) {
    if (seen.has(block.id)) {
      diagnostics.push({ level: "error", message: `Duplicate symbol ${block.id}.`, line: block.span.startLine });
      continue;
    }
    seen.add(block.id);
    symbols.push({
      id: block.id,
      name: block.id,
      types: Array.from(baseTypesOf(block.constraints.map((item) => item.expr))),
      upper: Array.from(baseTypesOf(block.constraints.map((item) => item.expr)))[0],
      nodeKind: block.nodeKind,
      blockKind: block.blockKind,
      markdown: block.markdown,
      content: block.markdown,
      span: block.span,
      source: {
        kind: block.blockKind,
        startLine: block.span.startLine,
        endLine: block.span.endLine,
      },
    });
  }

  return symbols;
}

function baseTypesOf(exprs: TypeExpr[]): Set<string> {
  const types = new Set<string>();
  for (const expr of exprs.flatMap(flattenIntersection)) {
    if (expr.kind === "name" && BASE_TYPES.has(expr.name)) {
      types.add(expr.name);
    }
  }
  return types;
}

function validateConstraints(
  constraints: TypeConstraint[],
  typeIndex: Map<string, Set<string>>,
  diagnostics: FsmDiagnostic[],
): void {
  for (const constraint of constraints) {
    validateTypeExpr(constraint.expr, constraint.line, typeIndex, diagnostics, "constraint");
    for (const expr of flattenIntersection(constraint.expr)) {
      validateConstraintSubject(constraint.symbol, constraint.line, typeIndex, diagnostics);
      validateConstructorSemantics(expr, constraint.line, typeIndex, diagnostics);
    }
  }
}

function validateTypeExpr(
  expr: TypeExpr,
  line: number,
  typeIndex: Map<string, Set<string>>,
  diagnostics: FsmDiagnostic[],
  position: "constraint" | "argument",
): void {
  if (expr.kind === "name") {
    if (position === "constraint" && !BASE_TYPES.has(expr.name) && !TERMINALS.has(expr.name)) {
      diagnostics.push({ level: "error", message: `Unknown base type ${expr.name}.`, line });
    }
    if (position === "argument" && !typeIndex.has(expr.name) && !TERMINALS.has(expr.name)) {
      diagnostics.push({ level: "error", message: `Unknown symbol reference ${expr.name}.`, line });
    }
    return;
  }

  if (expr.kind === "apply") {
    if (!CONSTRUCTORS.has(expr.name)) {
      diagnostics.push({ level: "error", message: `Unknown type constructor ${expr.name}.`, line });
    }
    for (const arg of expr.args) {
      validateTypeExpr(arg, line, typeIndex, diagnostics, "argument");
    }
    return;
  }

  for (const item of expr.items) {
    validateTypeExpr(item, line, typeIndex, diagnostics, position);
  }
}

function validateConstructorSemantics(
  expr: TypeExpr,
  line: number,
  typeIndex: Map<string, Set<string>>,
  diagnostics: FsmDiagnostic[],
): void {
  if (expr.kind === "name") {
    return;
  }

  if (expr.kind === "intersection" || expr.kind === "union") {
    for (const item of expr.items) {
      validateConstructorSemantics(item, line, typeIndex, diagnostics);
    }
    return;
  }

  validateConstructorSignature(expr, line, typeIndex, diagnostics);

  if (expr.name === "On") {
    validateTransition(expr, line, typeIndex, diagnostics);
  }

  for (const arg of expr.args) {
    validateConstructorSemantics(arg, line, typeIndex, diagnostics);
  }
}

function validateConstructorSignature(
  expr: Extract<TypeExpr, { kind: "apply" }>,
  line: number,
  typeIndex: Map<string, Set<string>>,
  diagnostics: FsmDiagnostic[],
): void {
  const signature = CONSTRUCTOR_SIGNATURES.get(expr.name);
  if (!signature) {
    return;
  }

  if (expr.args.length < signature.minArgs || expr.args.length > signature.maxArgs) {
    diagnostics.push({
      level: "error",
      message: `${expr.name} expects ${formatArity(signature.minArgs, signature.maxArgs)} argument(s), got ${expr.args.length}.`,
      line,
    });
    return;
  }

  expr.args.forEach((arg, index) => {
    const expected = signature.args[Math.min(index, signature.args.length - 1)] ?? "Any";
    requireTypeClass(expr.name, arg, expected, line, typeIndex, diagnostics);
  });
}

function validateConstraintSubject(
  symbol: string,
  line: number,
  typeIndex: Map<string, Set<string>>,
  diagnostics: FsmDiagnostic[],
): void {
  if (!typeIndex.has(symbol)) {
    diagnostics.push({ level: "error", message: `Constraint declares unknown symbol ${symbol}.`, line });
  }
}

function validateTransition(
  expr: Extract<TypeExpr, { kind: "apply" }>,
  line: number,
  typeIndex: Map<string, Set<string>>,
  diagnostics: FsmDiagnostic[],
): void {
  if (expr.args.length !== 2) {
    diagnostics.push({ level: "error", message: "On<C, T> requires exactly two arguments.", line });
    return;
  }
  for (const target of extractNameRefs(expr.args[1]!)) {
    if (!TERMINALS.has(target) && !hasType(typeIndex, target, "Task") && !hasType(typeIndex, target, "Check")) {
      diagnostics.push({ level: "error", message: `On target ${target} must be Task, Check, or terminal.`, line });
    }
  }
}

function requireTypeClass(
  constructorName: string,
  expr: TypeExpr,
  expected: TypeClass,
  line: number,
  typeIndex: Map<string, Set<string>>,
  diagnostics: FsmDiagnostic[],
): void {
  if (expected === "Any") {
    return;
  }

  for (const ref of extractNameRefs(expr)) {
    if (TERMINALS.has(ref) && expected === "TaskTarget") {
      continue;
    }
    const allowed = TYPE_CLASS_MEMBERS.get(expected) ?? [];
    if (!allowed.some((type) => hasType(typeIndex, ref, type))) {
      diagnostics.push({
        level: "error",
        message: `${constructorName}<...> argument ${ref} must be ${formatTypeClass(expected, allowed)}.`,
        line,
      });
    }
  }
}

function formatArity(minArgs: number, maxArgs: number): string {
  return minArgs === maxArgs ? String(minArgs) : `${minArgs}-${maxArgs}`;
}

function formatTypeClass(typeClass: TypeClass, allowed: string[]): string {
  if (typeClass === "TaskTarget") {
    return "Task, Check, or terminal";
  }
  return allowed.join(", ");
}

function deriveRelations(constraints: TypeConstraint[]): DerivedRelation[] {
  const relations: DerivedRelation[] = [];
  for (const constraint of constraints) {
    for (const expr of flattenIntersection(constraint.expr)) {
      if (expr.kind !== "apply" || !RELATION_CONSTRUCTORS.has(expr.name)) {
        continue;
      }
      const first = expr.args[0];
      const second = expr.args[1];
      const constraintTarget = first?.kind === "name" ? first.name : undefined;
      const schema = relationSchema(expr.name);
      const semanticEndpoints = semanticRelationEndpoints(constraint.symbol, constraintTarget, schema.direction);
      relations.push({
        source: semanticEndpoints.source,
        relation: expr.name,
        semantic: schema.semantic,
        role: schema.role,
        target: semanticEndpoints.target,
        targetType: semanticEndpoints.target,
        reason: second?.kind === "name" ? second.name : undefined,
        constraintSource: constraint.symbol,
        constraintTarget,
        args: expr.args,
      });
    }
  }
  return relations;
}

function semanticRelationEndpoints(
  subject: string,
  firstArg: string | undefined,
  direction: "subject-to-arg" | "arg-to-subject",
): { source: string; target?: string } {
  if (!firstArg) {
    return { source: subject };
  }

  if (direction === "arg-to-subject") {
    return { source: firstArg, target: subject };
  }
  return { source: subject, target: firstArg };
}

function deriveTransitions(constraints: TypeConstraint[], diagnostics: FsmDiagnostic[]): FsmTransition[] {
  const transitions: FsmTransition[] = [];
  for (const constraint of constraints) {
    for (const expr of flattenIntersection(constraint.expr)) {
      if (expr.kind !== "apply" || expr.name !== "On") {
        continue;
      }
      const target = expr.args[1];
      if (!target || target.kind !== "name") {
        diagnostics.push({ level: "error", message: "On<C, T> target must be a state symbol.", line: constraint.line });
        continue;
      }
      transitions.push({ from: constraint.symbol, on: expr.args[0]!, condition: formatTypeExpr(expr.args[0]!), to: target.name });
    }
  }
  return transitions;
}
