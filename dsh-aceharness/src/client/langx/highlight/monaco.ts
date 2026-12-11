import { BASE_TYPES, CONSTRUCTORS, TERMINALS } from "../type/prelude.js";

export const LANGX_LANGUAGE_ID = "langx";

export interface LangxToken {
  line: number;
  start: number;
  end: number;
  type: "type-marker" | "symbol" | "operator" | "base-type" | "constructor" | "terminal" | "markdown";
  text: string;
}

export const langxMonarchLanguage = {
  defaultToken: "markdown",
  tokenizer: {
    root: [
      [/<!--/, { token: "comment.type", next: "@typeMarker" }],
      [/.*$/, "markdown"],
    ],
    typeMarker: [
      [/-->/, { token: "comment.type", next: "@pop" }],
      [/<:/, "operator.type"],
      [/[<>,&|()]/, "delimiter.type"],
      [/[A-Za-z_][A-Za-z0-9_.-]*(?=\s*<)/, {
        cases: {
          "@constructors": "type.constructor",
          "@default": "identifier.type",
        },
      }],
      [/[A-Za-z_][A-Za-z0-9_.-]*/, {
        cases: {
          "@baseTypes": "type.base",
          "@terminals": "type.terminal",
          "@constructors": "type.constructor",
          "@default": "identifier.type",
        },
      }],
      [/\s+/, "white"],
      [/./, "comment.type"],
    ],
  },
  baseTypes: Array.from(BASE_TYPES),
  constructors: Array.from(CONSTRUCTORS),
  terminals: Array.from(TERMINALS),
};

export function tokenizeLangx(source: string): LangxToken[] {
  const tokens: LangxToken[] = [];
  const lines = source.split("\n");
  let inMarker = false;

  lines.forEach((line, index) => {
    let cursor = 0;
    while (cursor < line.length) {
      if (!inMarker) {
        const markerStart = line.indexOf("<!--", cursor);
        if (markerStart < 0) {
          if (cursor < line.length) {
            tokens.push({ line: index + 1, start: cursor, end: line.length, type: "markdown", text: line.slice(cursor) });
          }
          break;
        }
        if (markerStart > cursor) {
          tokens.push({ line: index + 1, start: cursor, end: markerStart, type: "markdown", text: line.slice(cursor, markerStart) });
        }
        tokens.push({ line: index + 1, start: markerStart, end: markerStart + 4, type: "type-marker", text: "<!--" });
        cursor = markerStart + 4;
        inMarker = true;
      }

      const markerEnd = line.indexOf("-->", cursor);
      const end = markerEnd < 0 ? line.length : markerEnd;
      tokenizeTypeMarkerContent(line.slice(cursor, end), index + 1, cursor, tokens);
      if (markerEnd < 0) {
        break;
      }
      tokens.push({ line: index + 1, start: markerEnd, end: markerEnd + 3, type: "type-marker", text: "-->" });
      cursor = markerEnd + 3;
      inMarker = false;
    }
  });

  return tokens;
}

function tokenizeTypeMarkerContent(content: string, line: number, offset: number, tokens: LangxToken[]): void {
  let cursor = 0;
  while (cursor < content.length) {
    const char = content[cursor]!;
    if (isWhitespace(char)) {
      cursor += 1;
      continue;
    }
    if (content.startsWith("<:", cursor)) {
      tokens.push({ line, start: offset + cursor, end: offset + cursor + 2, type: "operator", text: "<:" });
      cursor += 2;
      continue;
    }
    if ("<>,&|()".includes(char)) {
      tokens.push({ line, start: offset + cursor, end: offset + cursor + 1, type: "operator", text: char });
      cursor += 1;
      continue;
    }
    if (isIdentifierStart(char)) {
      const start = cursor;
      cursor += 1;
      while (cursor < content.length && isIdentifierContinue(content[cursor]!)) {
        cursor += 1;
      }
      const text = content.slice(start, cursor);
      tokens.push({ line, start: offset + start, end: offset + cursor, type: tokenTypeForIdentifier(text), text });
      continue;
    }
    cursor += 1;
  }
}

function tokenTypeForIdentifier(text: string): LangxToken["type"] {
  if (BASE_TYPES.has(text)) return "base-type";
  if (CONSTRUCTORS.has(text)) return "constructor";
  if (TERMINALS.has(text)) return "terminal";
  return "symbol";
}

function isWhitespace(char: string): boolean {
  return char === " " || char === "\t" || char === "\n" || char === "\r";
}

function isIdentifierStart(char: string): boolean {
  return char === "_" || isAsciiLetter(char);
}

function isIdentifierContinue(char: string): boolean {
  return char === "_" || char === "." || char === "-" || isAsciiLetter(char) || isAsciiDigit(char);
}

function isAsciiLetter(char: string): boolean {
  const code = char.charCodeAt(0);
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isAsciiDigit(char: string): boolean {
  const code = char.charCodeAt(0);
  return code >= 48 && code <= 57;
}
