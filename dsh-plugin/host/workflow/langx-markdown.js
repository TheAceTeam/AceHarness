import { frontmatterFromMarkdown } from "mdast-util-frontmatter";
import { fromMarkdown } from "mdast-util-from-markdown";
import { frontmatter } from "micromark-extension-frontmatter";
import { parseDocument, visit } from "yaml";
const symbolKinds = /* @__PURE__ */ new Set([
  "Agent",
  "Region",
  "Task",
  "Check",
  "Decision",
  "Accept",
  "Reject",
  "Artifact",
  "Evidence",
  "Requirement",
  "Criteria",
  "Context",
  "Constraint",
  "Design",
  "Input",
  "Reason"
]);
function langxError(line, message) {
  throw new Error(`LangX${line ? ` \u7B2C ${line} \u884C` : ""}\uFF1A${message}`);
}
function parseMarker(text, line) {
  if (!/^\s*<!--/.test(text) || !text.includes("<:")) return;
  const marker = /^\s*<!--\s*([A-Za-z][A-Za-z0-9_-]*)\s*<:\s*(.*?)\s*-->\s*$/s.exec(text);
  if (!marker) langxError(line, "\u8BF7\u4F7F\u7528 <!-- symbol <: Type & Relation<symbol> -->");
  const [, id, expression] = marker;
  const tokens = /\s*([A-Za-z][A-Za-z0-9_-]*|[<>,&])/gy;
  function take() {
    if (tokens.lastIndex === expression.length) return;
    const token = tokens.exec(expression)?.[1];
    if (!token) langxError(line, "\u65E0\u6CD5\u89E3\u6790\u7C7B\u578B\u8868\u8FBE\u5F0F");
    return token;
  }
  let current = take();
  const sees = (token) => current === token;
  function consume() {
    const token = current;
    current = take();
    return token;
  }
  function term(depth = 0) {
    if (depth > 3 || !current || !/^[A-Za-z]/.test(current)) langxError(line, "\u8BF7\u586B\u5199\u7C7B\u578B\u6216\u7B26\u53F7\u540D\u79F0");
    const name2 = consume();
    const args2 = [];
    if (sees("<")) {
      consume();
      do {
        args2.push(term(depth + 1));
        if (!sees(",")) break;
        consume();
      } while (true);
      if (!sees(">")) langxError(line, "\u7C7B\u578B\u53C2\u6570\u7F3A\u5C11 >");
      consume();
    }
    return { name: name2, args: args2 };
  }
  const { name, args } = term();
  if (!symbolKinds.has(name) || args.length) langxError(line, `\u4E0D\u652F\u6301\u7684\u5757\u7C7B\u578B ${name}`);
  const clauses = [];
  while (current === "&") {
    consume();
    clauses.push(term());
  }
  if (current) langxError(line, `\u65E0\u6CD5\u89E3\u6790 ${current}`);
  return { id, kind: name, clauses };
}
function parseLangxMarkdown(source) {
  const { children } = fromMarkdown(source, {
    extensions: [frontmatter(["yaml"])],
    mdastExtensions: [frontmatterFromMarkdown(["yaml"])]
  });
  const first = children[0];
  if (first?.type !== "yaml") langxError(1, "\u5F00\u5934\u9700\u8981 LangX frontmatter");
  const doc = parseDocument(first.value, { version: "1.2", uniqueKeys: true, strict: true });
  const issue = doc.errors[0] ?? doc.warnings[0];
  if (issue) langxError(1, issue.message);
  visit(doc, {
    Alias: () => langxError(1, "frontmatter \u4E0D\u652F\u6301\u522B\u540D"),
    Node: (_key, node) => {
      if (node.tag) langxError(1, "frontmatter \u4E0D\u652F\u6301\u7C7B\u578B\u6807\u7B7E");
    }
  });
  const metadata = doc.toJS({ maxAliasCount: 0 });
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) langxError(1, "frontmatter \u5E94\u4E3A\u6620\u5C04");
  const markers = children.flatMap((node, index) => {
    if (node.type !== "html") return [];
    const line = node.position.start.line;
    const marker = parseMarker(node.value, line);
    return marker ? [{ ...marker, line, index }] : [];
  });
  const symbols = /* @__PURE__ */ new Map();
  markers.forEach(({ index, ...marker }, position) => {
    const { id, line, kind } = marker;
    if (symbols.has(id)) langxError(line, `\u7B26\u53F7 ${id} \u5DF2\u58F0\u660E`);
    if (id === "Accept" || id === "Reject") langxError(line, `${id} \u662F\u5185\u7F6E\u7EC8\u6001\uFF0C\u8BF7\u4F7F\u7528\u5176\u4ED6\u7B26\u53F7\u540D`);
    const heading = children[index + 1];
    if (heading?.type !== "heading") langxError(line, `${id} \u7684\u6807\u6CE8\u540E\u9762\u9700\u8981 Markdown \u6807\u9898`);
    const end = markers[position + 1]?.index ?? children.length;
    const blockEnd = children[end]?.position?.start.offset ?? source.length;
    const headingText = source.slice(heading.position.start.offset, heading.position.end.offset).replace(/^#+\s+/, "").replace(/\s+#+\s*$/, "").trim();
    const sections = /* @__PURE__ */ new Map();
    const bodyStart = heading.position.end.offset;
    let firstSection = blockEnd;
    if (kind === "Task" || kind === "Check") {
      const fields = children.slice(index + 2, end).flatMap((node) => {
        if (node.type !== "heading" || node.depth <= heading.depth || node.children.length !== 1 || node.children[0].type !== "text") return [];
        const name = node.children[0].value.trim().toLowerCase();
        return name === "scope" || name === "acceptance" ? [{ name, start: node.position.start.offset, end: node.position.end.offset }] : [];
      });
      firstSection = fields[0]?.start ?? blockEnd;
      fields.forEach((field, fieldIndex) => {
        if (sections.has(field.name)) langxError(line, `${id} \u91CD\u590D\u586B\u5199 ${field.name}`);
        sections.set(field.name, source.slice(field.end, fields[fieldIndex + 1]?.start ?? blockEnd).trim());
      });
    }
    symbols.set(id, {
      ...marker,
      heading: headingText,
      body: source.slice(bodyStart, firstSection).trim(),
      scope: sections.get("scope"),
      acceptance: sections.get("acceptance")
    });
  });
  return { metadata, symbols };
}
export {
  langxError,
  parseLangxMarkdown
};
