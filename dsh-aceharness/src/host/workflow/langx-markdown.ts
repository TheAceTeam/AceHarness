import { frontmatterFromMarkdown } from 'mdast-util-frontmatter';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { frontmatter } from 'micromark-extension-frontmatter';
import { parseDocument, visit } from 'yaml';

const symbolKinds = new Set([
  'Agent', 'Region', 'Task', 'Check', 'Decision', 'Accept', 'Reject',
  'Artifact', 'Evidence', 'Requirement', 'Criteria', 'Context', 'Constraint', 'Design', 'Input', 'Reason',
] as const);
type SymbolKind = typeof symbolKinds extends Set<infer Kind> ? Kind : never;

export interface LangxTerm {
  name: string;
  args: LangxTerm[];
}

export interface LangxSymbol {
  id: string;
  kind: SymbolKind;
  clauses: LangxTerm[];
  heading: string;
  body: string;
  scope?: string;
  acceptance?: string;
  line: number;
}

export function langxError(line: number | undefined, message: string): never {
  throw new Error(`LangX${line ? ` 第 ${line} 行` : ''}：${message}`);
}

function parseMarker(text: string, line: number): Pick<LangxSymbol, 'id' | 'kind' | 'clauses'> | undefined {
  if (!/^\s*<!--/.test(text) || !text.includes('<:')) return;
  const marker = /^\s*<!--\s*([A-Za-z][A-Za-z0-9_-]*)\s*<:\s*(.*?)\s*-->\s*$/s.exec(text);
  if (!marker) langxError(line, '请使用 <!-- symbol <: Type & Relation<symbol> -->');
  const [, id, expression] = marker;
  const tokens = /\s*([A-Za-z][A-Za-z0-9_-]*|[<>,&])/gy;
  function take() {
    if (tokens.lastIndex === expression.length) return;
    const token = tokens.exec(expression)?.[1];
    if (!token) langxError(line, '无法解析类型表达式');
    return token;
  }

  let current = take();
  const sees = (token: string) => current === token;
  function consume() {
    const token = current;
    current = take();
    return token;
  }
  function term(depth = 0): LangxTerm {
    if (depth > 3 || !current || !/^[A-Za-z]/.test(current)) langxError(line, '请填写类型或符号名称');
    const name = consume()!;
    const args: LangxTerm[] = [];
    if (sees('<')) {
      consume();
      do {
        args.push(term(depth + 1));
        if (!sees(',')) break;
        consume();
      } while (true);
      if (!sees('>')) langxError(line, '类型参数缺少 >');
      consume();
    }
    return { name, args };
  }

  const { name, args } = term();
  if (!symbolKinds.has(name as SymbolKind) || args.length) langxError(line, `不支持的块类型 ${name}`);
  const clauses: LangxTerm[] = [];
  while (current === '&') {
    consume();
    clauses.push(term());
  }
  if (current) langxError(line, `无法解析 ${current}`);
  return { id, kind: name as SymbolKind, clauses };
}

export function parseLangxMarkdown(source: string) {
  const { children } = fromMarkdown(source, {
    extensions: [frontmatter(['yaml'])], mdastExtensions: [frontmatterFromMarkdown(['yaml'])],
  });
  const first = children[0];
  if (first?.type !== 'yaml') langxError(1, '开头需要 LangX frontmatter');
  const doc = parseDocument(first.value, { version: '1.2', uniqueKeys: true, strict: true });
  const issue = doc.errors[0] ?? doc.warnings[0];
  if (issue) langxError(1, issue.message);
  visit(doc, {
    Alias: () => langxError(1, 'frontmatter 不支持别名'),
    Node: (_key, node) => {
      if (node.tag) langxError(1, 'frontmatter 不支持类型标签');
    },
  });
  const metadata: unknown = doc.toJS({ maxAliasCount: 0 });
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) langxError(1, 'frontmatter 应为映射');

  const markers = children.flatMap((node, index) => {
    if (node.type !== 'html') return [];
    const line = node.position!.start.line;
    const marker = parseMarker(node.value, line);
    return marker ? [{ ...marker, line, index }] : [];
  });

  const symbols = new Map<string, LangxSymbol>();
  markers.forEach(({ index, ...marker }, position) => {
    const { id, line, kind } = marker;
    if (symbols.has(id)) langxError(line, `符号 ${id} 已声明`);
    if (id === 'Accept' || id === 'Reject') langxError(line, `${id} 是内置终态，请使用其他符号名`);
    const heading = children[index + 1];
    if (heading?.type !== 'heading') langxError(line, `${id} 的标注后面需要 Markdown 标题`);
    const end = markers[position + 1]?.index ?? children.length;
    const blockEnd = children[end]?.position?.start.offset ?? source.length;
    const headingText = source.slice(heading.position!.start.offset, heading.position!.end.offset)
      .replace(/^#+\s+/, '').replace(/\s+#+\s*$/, '').trim();
    const sections = new Map<string, string>();
    const bodyStart = heading.position!.end.offset!;
    let firstSection = blockEnd;
    if (kind === 'Task' || kind === 'Check') {
      const fields = children.slice(index + 2, end).flatMap(node => {
        if (node.type !== 'heading' || node.depth <= heading.depth || node.children.length !== 1 || node.children[0].type !== 'text') return [];
        const name = node.children[0].value.trim().toLowerCase();
        return name === 'scope' || name === 'acceptance' ? [{ name, start: node.position!.start.offset!, end: node.position!.end.offset! }] : [];
      });
      firstSection = fields[0]?.start ?? blockEnd;
      fields.forEach((field, fieldIndex) => {
        if (sections.has(field.name)) langxError(line, `${id} 重复填写 ${field.name}`);
        sections.set(field.name, source.slice(field.end, fields[fieldIndex + 1]?.start ?? blockEnd).trim());
      });
    }
    symbols.set(id, { ...marker, heading: headingText, body: source.slice(bodyStart, firstSection).trim(),
      scope: sections.get('scope'), acceptance: sections.get('acceptance') });
  });
  return { metadata: metadata as Record<string, unknown>, symbols };
}
