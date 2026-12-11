import type { TypeExpr } from "../core/types.js";

export function flattenIntersection(expr: TypeExpr): TypeExpr[] {
  return expr.kind === "intersection" ? expr.items.flatMap(flattenIntersection) : [expr];
}

export function extractNameRefs(expr: TypeExpr): string[] {
  if (expr.kind === "name") {
    return [expr.name];
  }
  if (expr.kind === "apply") {
    return expr.args.flatMap(extractNameRefs);
  }
  return expr.items.flatMap(extractNameRefs);
}

export function hasType(typeIndex: Map<string, Set<string>>, symbol: string, type: string): boolean {
  return typeIndex.get(symbol)?.has(type) ?? false;
}
