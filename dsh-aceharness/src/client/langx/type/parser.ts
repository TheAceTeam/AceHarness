import { EmbeddedActionsParser, EOF, type IToken } from "chevrotain";
import type { TypeConstraint, TypeExpr } from "../core/types.js";
import {
  Amp,
  Comma,
  Identifier,
  LAngle,
  LParen,
  Pipe,
  RAngle,
  RParen,
  Subtype,
  typeLexer,
  typeTokens,
} from "./tokens.js";

interface ConstraintParts {
  symbol: string;
  expr: TypeExpr;
}

class TypeGrammar extends EmbeddedActionsParser {
  constructor() {
    super(typeTokens);
    this.performSelfAnalysis();
  }

  public constraintDocument = this.RULE("constraintDocument", (): ConstraintParts => {
    const constraint = this.SUBRULE(this.constraint);
    this.CONSUME(EOF);
    return constraint;
  });

  public expressionDocument = this.RULE("expressionDocument", (): TypeExpr => {
    const expr = this.SUBRULE(this.expression);
    this.CONSUME(EOF);
    return expr;
  });

  private constraint = this.RULE("constraint", (): ConstraintParts => {
    const symbol = this.CONSUME(Identifier).image;
    this.CONSUME(Subtype);
    const expr = this.SUBRULE(this.expression);
    return { symbol, expr };
  });

  private expression = this.RULE("expression", (): TypeExpr => {
    return this.SUBRULE(this.union);
  });

  private union = this.RULE("union", (): TypeExpr => {
    const items = [this.SUBRULE(this.intersection)];
    this.MANY(() => {
      this.CONSUME(Pipe);
      items.push(this.SUBRULE2(this.intersection));
    });
    return items.length === 1 ? items[0]! : { kind: "union", items };
  });

  private intersection = this.RULE("intersection", (): TypeExpr => {
    const items = [this.SUBRULE(this.primary)];
    this.MANY(() => {
      this.CONSUME(Amp);
      items.push(this.SUBRULE2(this.primary));
    });
    return items.length === 1 ? items[0]! : { kind: "intersection", items };
  });

  private primary = this.RULE("primary", (): TypeExpr => {
    return this.OR([
      {
        ALT: () => {
          this.CONSUME(LParen);
          const expr = this.SUBRULE(this.expression);
          this.CONSUME(RParen);
          return expr;
        },
      },
      {
        ALT: () => {
          const name = this.CONSUME(Identifier).image;
          return this.OPTION({
            GATE: () => this.LA(1).tokenType === LAngle,
            DEF: () => {
              this.CONSUME(LAngle);
              const args: TypeExpr[] = [];
              this.OPTION1({
                GATE: () => this.LA(1).tokenType !== RAngle,
                DEF: () => {
                  args.push(this.SUBRULE2(this.expression));
                  this.MANY(() => {
                    this.CONSUME(Comma);
                    args.push(this.SUBRULE3(this.expression));
                  });
                },
              });
              this.CONSUME(RAngle);
              return { kind: "apply", name, args } as TypeExpr;
            },
          }) ?? ({ kind: "name", name } as TypeExpr);
        },
      },
    ]);
  });
}

const parser = new TypeGrammar();

export function parseTypeConstraint(input: string, line = 1): TypeConstraint {
  const result = parseWithRule(input, () => parser.constraintDocument());
  return {
    symbol: result.symbol,
    subject: result.symbol,
    op: "<:",
    expr: result.expr,
    type: result.expr,
    raw: input,
    line,
  };
}

export function parseTypeExpression(input: string): TypeExpr {
  return parseWithRule(input, () => parser.expressionDocument());
}

function parseWithRule<T>(input: string, rule: () => T): T {
  const lexResult = typeLexer.tokenize(input);
  if (lexResult.errors.length > 0) {
    throw new Error(lexResult.errors.map((error) => error.message).join("; "));
  }

  parser.input = lexResult.tokens;
  const ast = rule();
  if (parser.errors.length > 0) {
    throw new Error(formatParseErrors(parser.errors));
  }

  return ast;
}

function formatParseErrors(errors: Array<{ message: string; token?: IToken }>): string {
  return errors
    .map((error) => {
      const image = error.token?.image;
      return image ? `${error.message} near ${image}` : error.message;
    })
    .join("; ");
}
