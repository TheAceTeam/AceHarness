import { createHash } from 'node:crypto';
import { validateSkillFrontmatter } from '@/lib/skill/frontmatter';
import { workflowCanvasDocumentSchema, type WorkflowCanvasDocument, type WorkflowCanvasNode } from '@/lib/workflow/canvas-contract';

export const SKILL_TO_WORKFLOW_PROTOCOL_VERSION = '1';

export interface SkillWorkflowDiagnostic {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  sourceSection?: string;
  path?: Array<string | number>;
}

export interface SkillWorkflowSource {
  skillName: string;
  sourcePath?: string;
  contentHash: string;
  protocolVersion: string;
}

export interface SkillWorkflowDraft {
  draft: true;
  executable: false;
  requiresConfirmation: true;
  document?: WorkflowCanvasDocument;
  source: SkillWorkflowSource;
  diagnostics: SkillWorkflowDiagnostic[];
}

export interface SkillWorkflowSourceStatus {
  status: 'unchanged' | 'changed';
  previousHash: string;
  currentHash: string;
}

interface SkillWorkflowInput {
  skillName: string;
  content: string;
  sourcePath?: string;
}

type WorkflowDeclaration = {
  type?: unknown;
  title?: unknown;
  description?: unknown;
  agent?: unknown;
  inputs?: unknown;
  steps?: unknown;
  branches?: unknown;
  join?: unknown;
};

type DeclaredStep = { id?: unknown; title?: unknown; name?: unknown; task?: unknown; agent?: unknown; section?: unknown };

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function contentHash(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

function sourceData(source: SkillWorkflowSource, section?: string) {
  return {
    source: {
      skillName: source.skillName,
      sourcePath: source.sourcePath,
      contentHash: source.contentHash,
      protocolVersion: source.protocolVersion,
      section,
    },
  };
}

function safeSteps(value: unknown): DeclaredStep[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is DeclaredStep => Boolean(item && typeof item === 'object'));
}

function stepTitle(step: DeclaredStep, index: number): string {
  return text(step.title) || text(step.name) || `步骤 ${index + 1}`;
}

function buildAgentNode(step: DeclaredStep, index: number, source: SkillWorkflowSource, fallbackAgent: string): WorkflowCanvasNode {
  const title = stepTitle(step, index);
  const id = text(step.id) || `agent:${index + 1}`;
  return {
    id,
    kind: 'agent',
    title,
    description: text(step.task) || title,
    position: { x: 180 + index * 240, y: 120 },
    agent: {
      name: text(step.agent) || fallbackAgent,
      skills: ['aceharness-tasklist'],
      review: { reviewEnabled: false, scoreThreshold: 60, maxIterations: 3, noProgressLimit: 2, onExhausted: 'escalate' },
    },
    executionData: sourceData(source, text(step.section) || title),
  };
}

function diagnosticForProcess(value: WorkflowDeclaration | undefined, body: string, source: SkillWorkflowSource): SkillWorkflowDiagnostic[] {
  const diagnostics: SkillWorkflowDiagnostic[] = [];
  if (/(^|\n)\s*(?:[-*]|\d+[.)])\s+[^\n]+/m.test(body) === false && !value?.steps && !value?.branches) {
    diagnostics.push({ severity: 'error', code: 'skill-not-process', message: '该 Skill 没有可识别的流程步骤，知识类 Skill 不能直接转换为工作流。' });
  }
  // Keep this deliberately conservative: the first Canvas protocol is a DAG,
  // so any explicit iteration language must be surfaced for manual rewrite.
  if (/(?:\b(?:loop|while|for each|iterate|iteration)\b|循环|遍历)/i.test(body)) {
    diagnostics.push({ severity: 'error', code: 'unsupported-cycle', message: 'Skill 包含无法在首版 DAG 中表达的循环或遍历逻辑，请在画布中改写为有限步骤。', sourceSection: source.skillName });
  }
  if (value?.inputs !== undefined && !Array.isArray(value.inputs)) {
    diagnostics.push({ severity: 'error', code: 'invalid-inputs', message: 'workflow.inputs 必须是数组。', path: ['workflow', 'inputs'] });
  }
  if (value?.steps !== undefined && !Array.isArray(value.steps)) {
    diagnostics.push({ severity: 'error', code: 'invalid-steps', message: 'workflow.steps 必须是数组。', path: ['workflow', 'steps'] });
  }
  if (value?.branches !== undefined && !Array.isArray(value.branches)) {
    diagnostics.push({ severity: 'error', code: 'invalid-branches', message: 'workflow.branches 必须是数组。', path: ['workflow', 'branches'] });
  }
  safeSteps(value?.steps).forEach((step, index) => {
    if (!text(step.title) && !text(step.name) && !text(step.task)) {
      diagnostics.push({ severity: 'error', code: 'missing-step-description', message: '流程步骤缺少 title、name 或 task，无法定位该节点。', path: ['workflow', 'steps', index] });
    }
  });
  if (Array.isArray(value?.inputs)) {
    value.inputs.forEach((input, index) => {
      if (!input || typeof input !== 'object' || !text((input as Record<string, unknown>).name)) {
        diagnostics.push({ severity: 'error', code: 'missing-input-name', message: '流程输入缺少 name，无法生成可审阅的输入映射。', path: ['workflow', 'inputs', index] });
      }
    });
  }
  return diagnostics;
}

function buildDocument(declaration: WorkflowDeclaration, source: SkillWorkflowSource, diagnostics: SkillWorkflowDiagnostic[]): WorkflowCanvasDocument | undefined {
  const fallbackAgent = text(declaration.agent) || 'generalist';
  const branches = Array.isArray(declaration.branches) ? declaration.branches : [];
  const steps = safeSteps(declaration.steps);
  if (branches.length > 0) {
    if (branches.length < 2) {
      diagnostics.push({ severity: 'error', code: 'branch-count', message: '流程分支至少需要两个分支，当前分支无法形成并发汇合。', path: ['workflow', 'branches'] });
      return undefined;
    }
    const branchNodes: WorkflowCanvasNode[] = [];
    const edges: WorkflowCanvasDocument['edges'] = [];
    const start: WorkflowCanvasNode = { id: 'start', kind: 'start', title: '开始', position: { x: 0, y: 120 } };
    const branch: WorkflowCanvasNode = {
      id: 'branch:main', kind: 'branch', title: '并发分支', position: { x: 120, y: 120 },
      branch: { outputNames: branches.map((item, index) => text((item as Record<string, unknown>)?.id) || `branch-${index + 1}`), concurrent: true },
      executionData: sourceData(source, 'workflow.branches'),
    };
    edges.push({ id: 'edge:start:branch', source: 'start', target: branch.id });
    branches.forEach((rawBranch, branchIndex) => {
      const item = rawBranch && typeof rawBranch === 'object' ? rawBranch as Record<string, unknown> : {};
      const branchId = text(item.id) || `branch-${branchIndex + 1}`;
      const branchSteps = safeSteps(item.steps);
      if (branchSteps.length === 0) {
        diagnostics.push({ severity: 'error', code: 'missing-branch-steps', message: `分支 ${branchId} 没有步骤。`, path: ['workflow', 'branches', branchIndex, 'steps'] });
        return;
      }
      let previous = branch.id;
      branchSteps.forEach((step, stepIndex) => {
        const node = buildAgentNode(step, branchIndex * 10 + stepIndex, source, fallbackAgent);
        node.id = `${branchId}:${node.id}`;
        node.position = { x: 300 + stepIndex * 220, y: 40 + branchIndex * 150 };
        branchNodes.push(node);
        edges.push({ id: `edge:${previous}:${node.id}`, source: previous, target: node.id });
        previous = node.id;
      });
      (item as any).__lastNode = previous;
    });
    const joinPolicy = text((branches[0] as Record<string, unknown>)?.join) || text(declaration.join) || 'all';
    const join: WorkflowCanvasNode = { id: 'join:main', kind: 'join', title: '汇合', position: { x: 760, y: 120 }, join: { policy: ['all', 'any', 'quorum', 'manual'].includes(joinPolicy) ? joinPolicy as 'all' | 'any' | 'quorum' | 'manual' : 'all' } };
    const end: WorkflowCanvasNode = { id: 'end', kind: 'end', title: '完成', position: { x: 980, y: 120 } };
    branches.forEach((rawBranch, branchIndex) => {
      const item = rawBranch && typeof rawBranch === 'object' ? rawBranch as Record<string, unknown> : {};
      const branchId = text(item.id) || `branch-${branchIndex + 1}`;
      const branchSteps = safeSteps(item.steps);
      const last = branchSteps.at(-1);
      if (last) edges.push({ id: `edge:${branchId}:join`, source: `${branchId}:${text(last.id) || `agent:${branchIndex * 10 + branchSteps.length}`}`, target: join.id });
    });
    edges.push({ id: 'edge:join:end', source: join.id, target: end.id });
    return workflowCanvasDocumentSchema.parse({ schemaVersion: 1, executionProfile: 'state-machine-canonical', nodes: [start, branch, ...branchNodes, join, end], edges, metadata: { title: text(declaration.title) || source.skillName, description: text(declaration.description) || `由 Skill ${source.skillName} 生成的待审阅草案。` } });
  }
  if (steps.length === 0) return undefined;
  const nodes: WorkflowCanvasNode[] = [
    { id: 'start', kind: 'start', title: '开始', position: { x: 0, y: 120 } },
    ...steps.map((step, index) => buildAgentNode(step, index, source, fallbackAgent)),
    { id: 'end', kind: 'end', title: '完成', position: { x: 240 + steps.length * 240, y: 120 } },
  ];
  const edges: WorkflowCanvasDocument['edges'] = [];
  nodes.slice(0, -1).forEach((node, index) => edges.push({ id: `edge:${node.id}:${nodes[index + 1].id}`, source: node.id, target: nodes[index + 1].id }));
  return workflowCanvasDocumentSchema.parse({ schemaVersion: 1, executionProfile: 'state-machine-canonical', nodes, edges, metadata: { title: text(declaration.title) || source.skillName, description: text(declaration.description) || `由 Skill ${source.skillName} 生成的待审阅草案。` } });
}

export function skillToWorkflowDraft(input: SkillWorkflowInput): SkillWorkflowDraft {
  const source: SkillWorkflowSource = { skillName: input.skillName.trim(), sourcePath: input.sourcePath, contentHash: contentHash(input.content), protocolVersion: SKILL_TO_WORKFLOW_PROTOCOL_VERSION };
  const diagnostics: SkillWorkflowDiagnostic[] = [];
  const validation = validateSkillFrontmatter(input.content);
  if (!validation.ok) return { draft: true, executable: false, requiresConfirmation: true, source, diagnostics: [{ severity: 'error', code: 'invalid-frontmatter', message: validation.error }] };
  const match = input.content.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/);
  const body = match ? input.content.slice(match[0].length) : input.content;
  const declaration = validation.frontmatter.workflow && typeof validation.frontmatter.workflow === 'object'
    ? validation.frontmatter.workflow as WorkflowDeclaration
    : undefined;
  diagnostics.push(...diagnosticForProcess(declaration, body, source));
  if (!declaration) diagnostics.push({ severity: 'warning', code: 'workflow-declaration-missing', message: '未声明 workflow frontmatter，将按正文中的流程步骤生成草案。' });
  let document: WorkflowCanvasDocument | undefined;
  if (declaration) {
    try {
      document = buildDocument(declaration, source, diagnostics);
    } catch (error) {
      diagnostics.push({ severity: 'error', code: 'draft-validation', message: error instanceof Error ? error.message : String(error) });
    }
  }
  if (!document && !declaration && /(^|\n)\s*(?:[-*]|\d+[.)])\s+[^\n]+/m.test(body)) {
    const inferredSteps = body.match(/(^|\n)\s*(?:[-*]|\d+[.)])\s+([^\n]+)/g)?.map((line) => ({ title: line.replace(/^\s*(?:[-*]|\d+[.)])\s+/, '').trim() })) || [];
    try {
      const inferred = buildDocument({ title: input.skillName, steps: inferredSteps }, source, diagnostics);
      return { draft: true, executable: false, requiresConfirmation: true, document: inferred, source, diagnostics };
    } catch (error) {
      diagnostics.push({ severity: 'error', code: 'draft-validation', message: error instanceof Error ? error.message : String(error) });
    }
  }
  return { draft: true, executable: false, requiresConfirmation: true, ...(document ? { document } : {}), source, diagnostics };
}

/** Compare a previously generated draft's source snapshot with current Skill content. */
export function compareSkillWorkflowSource(source: SkillWorkflowSource, content: string): SkillWorkflowSourceStatus {
  const currentHash = contentHash(content);
  return {
    status: currentHash === source.contentHash ? 'unchanged' : 'changed',
    previousHash: source.contentHash,
    currentHash,
  };
}
