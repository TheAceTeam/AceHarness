import { Lexer, createToken } from "chevrotain";

export const Whitespace = createToken({
  name: "Whitespace",
  pattern: /[ \t\n\r]+/,
  group: Lexer.SKIPPED,
});

export const Subtype = createToken({ name: "Subtype", pattern: /<:/ });
export const LAngle = createToken({ name: "LAngle", pattern: /</ });
export const RAngle = createToken({ name: "RAngle", pattern: />/ });
export const Comma = createToken({ name: "Comma", pattern: /,/ });
export const Amp = createToken({ name: "Amp", pattern: /&/ });
export const Pipe = createToken({ name: "Pipe", pattern: /\|/ });
export const LParen = createToken({ name: "LParen", pattern: /\(/ });
export const RParen = createToken({ name: "RParen", pattern: /\)/ });

export const Identifier = createToken({
  name: "Identifier",
  pattern: /[A-Za-z_][A-Za-z0-9_.-]*/,
});

export const typeTokens = [
  Whitespace,
  Subtype,
  LAngle,
  RAngle,
  Comma,
  Amp,
  Pipe,
  LParen,
  RParen,
  Identifier,
];

export const typeLexer = new Lexer(typeTokens);
