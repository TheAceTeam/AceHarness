import type { TypeExpr } from "../core/types.js";

export function formatTypeExpr(expr: TypeExpr): string {
  if (expr.kind === "name") {
    return expr.name;
  }

  if (expr.kind === "apply") {
    return `${expr.name}<${expr.args.map(formatTypeExpr).join(", ")}>`;
  }

  if (expr.kind === "intersection") {
    return expr.items.map(formatTypeExpr).join(" & ");
  }

  return expr.items.map(formatTypeExpr).join(" | ");
}
