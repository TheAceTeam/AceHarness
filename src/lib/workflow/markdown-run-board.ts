export type RunBoardNodeKind = 'agent' | 'script' | 'subworkflow' | 'branch' | 'join';
export type RunBoardNodeStatus = 'pending' | 'running' | 'completed' | 'failed' | 'blocked' | 'waiting';
export type RunBoardReviewDecision = 'complete' | 'iterate' | 'escalate';

export interface RunBoardNodeSnapshot {
  id: string;
  title: string;
  kind: RunBoardNodeKind;
  status: RunBoardNodeStatus;
  branchId?: string;
  joinPolicy?: 'all' | 'any' | 'quorum' | 'manual';
  attempt?: number;
  score?: number;
  reviewReason?: string;
  reviewDecision?: RunBoardReviewDecision;
  evidence?: string[];
  artifacts?: string[];
  childRunId?: string;
}

export interface RunBoardPromptInput {
  runId: string;
  workflowTitle: string;
  workflowStatus: string;
  nodes: RunBoardNodeSnapshot[];
  existingMarkdown?: string;
  requirements?: string;
}

export interface RunBoardMarkdownValidation {
  ok: boolean;
  missingSections: string[];
  duplicateNodeIds: string[];
  invalidScores: string[];
}

export const RUN_BOARD_SECTIONS = [
  '运行摘要',
  '节点状态',
  '并发分支与汇合',
  '任务与证据',
  'Supervisor 评审',
  '子运行与产物',
] as const;

function cleanInline(value: string | undefined, fallback: string): string {
  const text = String(value || fallback).replace(/[\r\n]+/g, ' ').trim();
  return text || fallback;
}

function serializeNodes(nodes: RunBoardNodeSnapshot[]): RunBoardNodeSnapshot[] {
  return nodes.map((node) => ({
    id: cleanInline(node.id, 'unknown'),
    title: cleanInline(node.title, node.id),
    kind: node.kind,
    status: node.status,
    ...(node.branchId ? { branchId: cleanInline(node.branchId, '') } : {}),
    ...(node.joinPolicy ? { joinPolicy: node.joinPolicy } : {}),
    ...(node.attempt !== undefined ? { attempt: node.attempt } : {}),
    ...(node.score !== undefined ? { score: node.score } : {}),
    ...(node.reviewReason ? { reviewReason: cleanInline(node.reviewReason, '') } : {}),
    ...(node.reviewDecision ? { reviewDecision: node.reviewDecision } : {}),
    ...(node.evidence?.length ? { evidence: node.evidence.map((item) => cleanInline(item, '')) } : {}),
    ...(node.artifacts?.length ? { artifacts: node.artifacts.map((item) => cleanInline(item, '')) } : {}),
    ...(node.childRunId ? { childRunId: cleanInline(node.childRunId, '') } : {}),
  }));
}

/**
 * Builds the prompt used by a child Agent to create or update the Markdown run board.
 * The result is a prompt contract. It does not execute, persist, or parse a board.
 */
export function buildRunBoardMarkdownPrompt(input: RunBoardPromptInput): string {
  const title = cleanInline(input.workflowTitle, '工作流运行看板');
  const runId = cleanInline(input.runId, 'unknown-run');
  const status = cleanInline(input.workflowStatus, 'unknown');
  const existing = input.existingMarkdown?.trim() || '（暂无旧看板，创建新看板。）';
  const requirements = cleanInline(input.requirements, '按当前节点证据更新看板。');

  return [
    '你负责维护 ACEHarness 工作流运行看板。只输出完整 Markdown，不要输出解释、JSON 或代码围栏外的额外内容。',
    '看板是运行记录的 Markdown 展示，不能创建数据库状态、前端状态机或新的运行机制。',
    '保留已有事实和人工编辑内容，只更新本次运行提供的节点、任务、证据、评分和产物。',
    '使用稳定的 HTML 注释标识运行和节点，重复更新必须替换对应区块，不能追加重复节点。',
    '不要把缺少证据写成完成。证据充分且达到验收标准时允许直接标记完成。',
    'Supervisor 评分使用 0–100。记录理由、decision 和迭代轮次。低于 60 分才进入 iterate，达到 60 分允许 complete。',
    '分支表示并发，汇合必须写出 Join policy 和当前已满足的分支。脚本失败、子运行、重试和人工升级都要有明确文本状态。',
    '不要要求绝对正确或无限补充材料。只写影响验收的具体缺陷和下一步动作。',
    '',
    `工作流：${title}`,
    `运行 ID：${runId}`,
    `当前运行状态：${status}`,
    `本轮要求：${requirements}`,
    '',
    '本轮节点快照（只作为事实输入）：',
    '```json',
    JSON.stringify(serializeNodes(input.nodes), null, 2),
    '```',
    '',
    '必须输出以下结构：',
    `# ${title}`,
    `<!-- aceharness:run id="${runId}" -->`,
    ...RUN_BOARD_SECTIONS.map((section) => `## ${section}`),
    '',
    '节点区块使用 `<!-- aceharness:node id="..." -->` 标识。Supervisor 评审表至少包含 Node、Score、Decision、Iteration、Reason。',
    '本轮节点标识（每个节点只生成一个对应区块）：',
    ...input.nodes.map((node) => `<!-- aceharness:node id="${cleanInline(node.id, 'unknown')}" -->`),
    '并发分支和汇合使用表格或列表表达，不得用未声明的节点 ID。',
    '',
    '已有看板内容如下：',
    '---',
    existing,
    '---',
  ].join('\n');
}

function sectionPresent(markdown: string, section: string): boolean {
  const escaped = section.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^##[ \\t]+${escaped}[ \\t]*$`, 'm').test(markdown);
}

/**
 * Validates the stable, prompt-generated Markdown shape without executing Markdown.
 */
export function validateRunBoardMarkdown(markdown: string): RunBoardMarkdownValidation {
  const source = String(markdown || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
  const missingSections = RUN_BOARD_SECTIONS.filter((section) => !sectionPresent(source, section));
  const nodeIds = [...source.matchAll(/<!--\s*aceharness:node\s+id="([^"]+)"\s*-->/g)].map((match) => match[1]);
  const counts = new Map<string, number>();
  for (const id of nodeIds) counts.set(id, (counts.get(id) || 0) + 1);
  const duplicateNodeIds = [...counts.entries()].filter(([, count]) => count > 1).map(([id]) => id);
  const invalidScores: string[] = [];
  const scorePattern = /(?:^|\|)\s*([^|\n]+?)\s*\|\s*(-?\d+(?:\.\d+)?)\s*(?:\/\s*100)?\s*\|/gm;
  for (const match of source.matchAll(scorePattern)) {
    const score = Number(match[2]);
    if (!Number.isFinite(score) || score < 0 || score > 100) invalidScores.push(match[1].trim());
  }
  return {
    ok: source.startsWith('# ') && missingSections.length === 0 && duplicateNodeIds.length === 0 && invalidScores.length === 0,
    missingSections,
    duplicateNodeIds,
    invalidScores,
  };
}
