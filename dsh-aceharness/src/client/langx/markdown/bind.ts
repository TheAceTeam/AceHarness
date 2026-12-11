import remarkFrontmatter from "remark-frontmatter";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import YAML from "yaml";
import { parseTypeConstraint } from "../type/parser.js";
import type {
  AnnotatableBlockKind,
  FsmDiagnostic,
  MarkdownNodeKind,
  MdastNode,
  TypeConstraint,
  TypedBlock,
} from "../core/types.js";

export function parseFrontmatter(source: string, diagnostics: FsmDiagnostic[]): Record<string, unknown> {
  const tree = parseMarkdownAst(source);
  const yamlNode = tree.children?.find((node) => node.type === "yaml");
  if (!yamlNode?.value) {
    return {};
  }

  try {
    const parsed = YAML.parse(yamlNode.value);
    return typeof parsed === "object" && parsed ? parsed as Record<string, unknown> : {};
  } catch (error) {
    diagnostics.push({
      level: "error",
      message: `Frontmatter YAML parse failed: ${error instanceof Error ? error.message : String(error)}`,
      line: 1,
    });
    return {};
  }
}

export function parseTypedBlocks(source: string, diagnostics: FsmDiagnostic[] = []): TypedBlock[] {
  const tree = parseMarkdownAst(source);
  const children = tree.children ?? [];
  const blocks: TypedBlock[] = [];
  let index = 0;

  while (index < children.length) {
    const marker = children[index];
    if (!marker || !isTypeMarkerNode(marker)) {
      index += 1;
      continue;
    }

    const markerStartLine = marker.position?.start.line ?? 1;
    const markerText = normalizeMarker(marker.value ?? "");
    const parsed = parseMarkerConstraints(markerText, markerStartLine, diagnostics);
    if (parsed.length === 0) {
      diagnostics.push({ level: "error", message: "Type marker contains no valid type constraint.", line: markerStartLine });
      index += 1;
      continue;
    }
    index += 1;

    while (index < children.length && isIgnorableBetweenMarkerAndBlock(children[index])) {
      index += 1;
    }

    const target = children[index];
    if (!target) {
      diagnostics.push({ level: "error", message: "Type marker has no Markdown block.", line: markerStartLine });
      break;
    }

    if (isTypeMarkerNode(target)) {
      diagnostics.push({
        level: "error",
        message: "Type marker has no Markdown block before the next type marker.",
        line: markerStartLine,
      });
      continue;
    }

    const blockNode = target.type === "list" && target.children?.[0] ? target.children[0] : target;
    if (!isAnnotatableBlock(blockNode)) {
      diagnostics.push({
        level: "error",
        message: `Type marker cannot bind to Markdown ${blockNode.type} node.`,
        line: markerStartLine,
      });
      index += 1;
      continue;
    }

    const sectionNodes = blockNode.type === "heading" ? headingSectionNodes(children, index, blockNode.depth ?? 6) : [blockNode];
    const block = blockFromAst(source, blockNode, sectionNodes);
    const ids = new Set(parsed.map((item) => item.symbol));
    if (ids.size > 1) {
      diagnostics.push({
        level: "error",
        message: `A single marker can only bind one symbol, got ${Array.from(ids).join(", ")}.`,
        line: markerStartLine,
      });
    }

    blocks.push({
      id: parsed[0]?.symbol ?? `anonymous_${markerStartLine}`,
      constraints: parsed,
      markdown: block.markdown,
      nodeKind: block.nodeKind,
      blockKind: block.kind,
      span: { startLine: block.startLine, endLine: block.endLine },
    });
    index += 1;
  }

  return blocks;
}

function parseMarkdownAst(source: string): MdastNode {
  return unified()
    .use(remarkParse)
    .use(remarkFrontmatter, ["yaml"])
    .use(remarkGfm)
    .parse(source) as MdastNode;
}

function isTypeMarkerNode(node: MdastNode): boolean {
  const value = node.value?.trim();
  if (node.type !== "html" || !value?.startsWith("<!--") || !value.endsWith("-->")) {
    return false;
  }
  const marker = normalizeMarker(value);
  return marker.length === 0 || marker.includes("<:");
}

function isIgnorableBetweenMarkerAndBlock(node: MdastNode | undefined): boolean {
  if (!node) {
    return false;
  }
  return node.type === "yaml" || (node.type === "html" && !isTypeMarkerNode(node));
}

function normalizeMarker(raw: string): string {
  let value = raw.trim();
  if (value.startsWith("<!--")) {
    value = value.slice(4);
  }
  if (value.endsWith("-->")) {
    value = value.slice(0, value.length - 3);
  }
  return value.trim();
}

function parseMarkerConstraints(text: string, line: number, diagnostics: FsmDiagnostic[]): TypeConstraint[] {
  const logicalLines: string[] = [];
  for (const rawLine of text.split("\n")) {
    const item = rawLine.trim();
    if (!item) {
      continue;
    }
    if (!item.includes("<:") && !(item.startsWith("&") || item.startsWith("|"))) {
      continue;
    }
    if ((item.startsWith("&") || item.startsWith("|")) && logicalLines.length > 0) {
      logicalLines[logicalLines.length - 1] = `${logicalLines[logicalLines.length - 1]} ${item}`;
    } else {
      logicalLines.push(item);
    }
  }

  return logicalLines.flatMap((raw) => {
    try {
      const constraint = parseTypeConstraint(raw, line);
      return [{
        ...constraint,
        subject: constraint.symbol,
        op: "<:" as const,
        type: constraint.expr,
      }];
    } catch (error) {
      diagnostics.push({
        level: "error",
        message: `Type marker parse failed: ${error instanceof Error ? error.message : String(error)}`,
        line,
      });
      return [];
    }
  });
}

function headingSectionNodes(siblings: MdastNode[], headingIndex: number, depth: number): MdastNode[] {
  const nodes: MdastNode[] = [];
  for (let cursor = headingIndex + 1; cursor < siblings.length; cursor += 1) {
    const sibling = siblings[cursor]!;
    if (isTypeMarkerNode(sibling)) {
      break;
    }
    if (sibling.type === "heading" && (sibling.depth ?? 6) <= depth) {
      break;
    }
    nodes.push(sibling);
  }
  return [siblings[headingIndex]!, ...nodes];
}

function blockFromAst(source: string, node: MdastNode, sectionNodes: MdastNode[] = [node]): {
  nodeKind: MarkdownNodeKind;
  kind: AnnotatableBlockKind;
  markdown: string;
  startLine: number;
  endLine: number;
} {
  const startOffset = node.position?.start.offset ?? 0;
  const lastNode = sectionNodes.at(-1) ?? node;
  const nodeKind = markdownNodeKind(node.type);
  const kind = annotatableBlockKind(nodeKind);

  return {
    nodeKind,
    kind,
    markdown: sectionNodes
      .filter((item) => !isTypeMarkerNode(item))
      .map((item) => {
        const itemStart = item.position?.start.offset ?? startOffset;
        const itemEnd = item.position?.end.offset ?? itemStart;
        return source.slice(itemStart, itemEnd);
      })
      .join("\n\n"),
    startLine: node.position?.start.line ?? 1,
    endLine: lastNode.position?.end.line ?? node.position?.end.line ?? 1,
  };
}

function isAnnotatableBlock(node: MdastNode): boolean {
  return ANNOTATABLE_BLOCKS.has(markdownNodeKind(node.type) as AnnotatableBlockKind);
}

function annotatableBlockKind(kind: MarkdownNodeKind): AnnotatableBlockKind {
  if (!ANNOTATABLE_BLOCKS.has(kind as AnnotatableBlockKind)) {
    throw new Error(`Markdown ${kind} node is not annotatable.`);
  }
  return kind as AnnotatableBlockKind;
}

function markdownNodeKind(type: string): MarkdownNodeKind {
  return KNOWN_MARKDOWN_NODE_KINDS.has(type as MarkdownNodeKind) ? type as MarkdownNodeKind : "unknown";
}

const ANNOTATABLE_BLOCKS = new Set<AnnotatableBlockKind>([
  "heading",
  "paragraph",
  "blockquote",
  "list",
  "listItem",
  "code",
  "html",
  "thematicBreak",
  "definition",
  "footnoteDefinition",
  "table",
]);

const KNOWN_MARKDOWN_NODE_KINDS = new Set<MarkdownNodeKind>([
  "root",
  "yaml",
  "heading",
  "paragraph",
  "blockquote",
  "list",
  "listItem",
  "code",
  "html",
  "thematicBreak",
  "definition",
  "footnoteDefinition",
  "table",
  "tableRow",
  "tableCell",
  "text",
  "emphasis",
  "strong",
  "delete",
  "inlineCode",
  "break",
  "link",
  "image",
  "linkReference",
  "imageReference",
  "footnoteReference",
]);
