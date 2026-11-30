import { workflowStepSchema, type StateMachineState, type StateTransition } from '@/lib/core/schemas';
import { isStrictAdversarialRoleSequence } from '@/lib/workflow/state-review-policy';
import { canvasStateContents } from '@/lib/workflow/state-machine-design';

export const STATE_CARD_WIDTH = 264;
export const STATE_CARD_HEIGHT = 156;
export const STATE_CANVAS_GROUP_HEIGHT = 116;
const COLUMN_GAP = STATE_CARD_WIDTH + 88;
const ROW_GAP = 72;
const READABLE_ZOOM = 0.82;

export type CanvasPosition = { x: number; y: number };
export type CanvasVerdict = NonNullable<StateTransition['condition']['verdict']>;
export type CanvasIssue = {
  message: string;
  severity: 'error' | 'warning';
  stateIndex?: number;
  stepIndex?: number;
  transitionIndex?: number;
};

export const CANVAS_VERDICTS = {
  pass: { label: '通过', priority: 10, color: 'var(--canvas-pass)' },
  conditional_pass: { label: '有条件通过', priority: 20, color: 'var(--canvas-conditional)' },
  fail: { label: '失败', priority: 30, color: 'var(--canvas-fail)' },
} satisfies Record<CanvasVerdict, { label: string; priority: number; color: string }>;

export function hasAdvancedTransitionFilters(transition: StateTransition) {
  const condition = transition.condition;
  return Boolean(
    condition?.issueTypes?.length || condition?.severities?.length
    || condition?.minIssueCount !== undefined || condition?.maxIssueCount !== undefined
    || condition?.custom?.trim(),
  );
}

export function canvasFallbackIndex(state: StateMachineState, verdict: CanvasVerdict) {
  return state.transitions.findIndex((edge) => (
    edge.condition?.verdict === verdict && !hasAdvancedTransitionFilters(edge)
  ));
}

export function workflowStateLayoutColumns(width: number): number {
  return Math.max(1, Math.floor((Math.max(0, width - 48) / READABLE_ZOOM + COLUMN_GAP - STATE_CARD_WIDTH) / COLUMN_GAP));
}

export function layoutWorkflowStates(states: StateMachineState[], columns = Infinity): Map<string, CanvasPosition> {
  const byName = new Map(states.map((state) => [state.name, state]));
  const layers = new Map<string, number>();
  const queue = states.filter((state) => state.isInitial).map((state) => state.name);
  if (!queue.length && states[0]) queue.push(states[0].name);
  for (const name of queue) layers.set(name, 0);
  for (const name of queue) {
    const nextLayer = layers.get(name)! + 1;
    const transitions = [...(byName.get(name)?.transitions || [])].sort((a, b) => (
      (a.priority ?? 100) - (b.priority ?? 100)
    ));
    for (const { to } of transitions.filter((edge) => edge.condition?.verdict !== 'fail')) {
      if (!byName.has(to) || layers.has(to)) continue;
      layers.set(to, nextLayer);
      queue.push(to);
    }
  }
  const ranks = new Map<number, StateMachineState[]>();
  for (const [name, layer] of layers) {
    ranks.set(layer, [...(ranks.get(layer) || []), byName.get(name)!]);
  }
  const rows: StateMachineState[][][] = [];
  for (const [rank, members] of ranks) {
    const row = Math.floor(rank / columns);
    (rows[row] ??= []).push(members);
  }
  const extra: StateMachineState[] = [];
  for (const state of states) {
    if (!layers.has(state.name)) extra.push(state);
  }
  const positions = new Map<string, CanvasPosition>();
  const rowWidth = Math.max(1, ...rows.map((row) => row.length));
  let rowY = 0;
  rows.forEach((row, index) => {
    let bottom = rowY;
    row.forEach((members, offset) => {
      const column = index % 2 === 0 ? offset : rowWidth - 1 - offset;
      let y = rowY + (row.length > 1 && offset % 2 === 1 ? 40 : 0);
      for (const state of members) {
        positions.set(state.name, { x: column * COLUMN_GAP, y });
        y += canvasStateFootprint(state) + ROW_GAP;
      }
      bottom = Math.max(bottom, y);
    });
    rowY = bottom;
  });
  for (let index = 0; index < extra.length; index += rowWidth) {
    const row = extra.slice(index, index + rowWidth);
    row.forEach((state, offset) => positions.set(state.name, {
      x: ((rowWidth - row.length) / 2 + offset) * COLUMN_GAP,
      y: rowY,
    }));
    rowY += Math.max(...row.map(canvasStateFootprint)) + ROW_GAP;
  }
  return positions;
}

export function shouldReflowWorkflowStatePositions(states: StateMachineState[], columns: number): boolean {
  if (states.length <= columns || columns < 1) return false;
  const positioned = states.filter((state) => state.position);
  // Compact previously saved horizontal layouts only when the main line fits
  // in fewer columns. Keep layouts with individually placed rows as authored.
  const lanes = new Map<number, StateMachineState[]>();
  for (const state of positioned) {
    if (state.isFinal && !states.some((from) => from.transitions.some((edge) =>
      edge.to === state.name && edge.condition?.verdict !== 'fail'))) continue;
    const y = Math.round(state.position!.y / 24);
    lanes.set(y, [...(lanes.get(y) || []), state]);
  }
  return [...lanes.values()].some((lane) => {
    if (lane.length <= columns) return false;
    const names = new Set(lane.map((state) => state.name));
    return lane.filter((state) => state.transitions.some((edge) =>
      edge.to !== state.name && names.has(edge.to) && edge.condition?.verdict !== 'fail')).length >= lane.length - 1;
  });
}

function canvasStateFootprint(state: StateMachineState): number {
  const groups = canvasStateContents(state).filter((group) => group.id).length;
  return canvasStateHeight(state) + groups * (STATE_CANVAS_GROUP_HEIGHT + 38);
}

export function resolveWorkflowStatePositions(
  states: StateMachineState[], fallback = layoutWorkflowStates(states),
): Map<string, CanvasPosition> {
  const minimumGap = 24;
  const occupied: Array<CanvasPosition & { height: number }> = [];
  const positions = new Map<string, CanvasPosition>();

  for (const state of states) {
    const position = state.position ?? fallback.get(state.name) ?? { x: 0, y: 0 };
    const height = canvasStateFootprint(state);
    let x = position.x;
    const y = position.y;
    for (const box of occupied.filter((box) => y < box.y + box.height + minimumGap && y + height + minimumGap > box.y)
      .sort((a, b) => a.x - b.x)) {
      if (x < box.x + STATE_CARD_WIDTH + minimumGap && x + STATE_CARD_WIDTH + minimumGap > box.x) {
        x = box.x + STATE_CARD_WIDTH + minimumGap;
      }
    }
    positions.set(state.name, { x, y });
    occupied.push({ x, y, height });
  }
  return positions;
}

export function canvasStateHeight(state: StateMachineState): number {
  return Math.max(STATE_CARD_HEIGHT, 82 + canvasStateContents(state).reduce((height, group) => (
    height + (group.id ? 48 + Math.max(1, group.steps.length) * 28 : 28)
  ), 0));
}

export function removeCanvasState(states: StateMachineState[], name: string): StateMachineState[] {
  return states.filter((state) => state.name !== name).map((state) => {
    const transitions = state.transitions.filter((edge) => edge.to !== name);
    return transitions.length === state.transitions.length ? state : { ...state, transitions };
  });
}

export function validateCanvasTopology(states: StateMachineState[], configFile?: string): CanvasIssue[] {
  const issues: CanvasIssue[] = [];
  const add = (message: string, stateIndex?: number, extra: Partial<CanvasIssue> = {}) => {
    issues.push({ message, stateIndex, severity: 'error', ...extra });
  };
  const byName = new Map(states.map((state, index) => [state.name, index]));
  const initial = states.flatMap((state, index) => state.isInitial ? [index] : []);
  const finals = states.flatMap((state, index) => state.isFinal ? [index] : []);
  const outgoing = states.map((): number[] => []);
  const incoming = states.map((): number[] => []);
  if (initial.length !== 1) add('工作流须有且只有一个初始状态。');
  if (!finals.length) add('工作流至少需要一个终止状态。');

  states.forEach((state, stateIndex) => {
    const tag = state.name || `状态 ${stateIndex + 1}`;
    if (!state.name.trim()) add('状态名称不能为空。', stateIndex);
    if (byName.get(state.name) !== stateIndex) add(`状态名称重复 · ${tag}`, stateIndex);
    if (!state.isFinal && state.steps.length === 0) add(`${tag} · 至少需要一个步骤`, stateIndex);
    if (state.isFinal && state.transitions.length) add(`${tag} · 终止状态有出线`, stateIndex, { severity: 'warning' });
    if (!state.isFinal && state.reviewPolicy?.mode === 'adversarial' && !isStrictAdversarialRoleSequence(state)) {
      add(`${tag} · 对抗编排须先执行防守步骤，再串行执行攻击与裁判步骤`, stateIndex);
    }
    const stepNames = new Set<string>();
    const groups = new Map<string, { index: number; quorum?: number }[]>();
    for (const group of state.parallelGroups || []) groups.set(group.id, []);
    state.steps.forEach((step, stepIndex) => {
      const parsed = workflowStepSchema.safeParse(step);
      for (const issue of parsed.success ? [] : parsed.error.issues) {
        add(`${tag} / ${step.name || '未命名步骤'} · ${issue.message}`, stateIndex, { stepIndex });
      }
      if (stepNames.has(step.name)) add(`${tag} · 步骤名称重复：${step.name}`, stateIndex, { stepIndex });
      stepNames.add(step.name);
      const child = step.workflow || step.subworkflow?.configFile;
      if (step.type === 'subworkflow' && configFile && child?.replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase() === configFile.toLowerCase()) {
        add(`${tag} / ${step.name} · 子工作流不能引用自身`, stateIndex, { stepIndex });
      }
      if (step.type === 'script') {
        const failure = step.script?.onFailure;
        if (state.reviewPolicy?.mode === 'adversarial') add(`${tag} / ${step.name} · 请将脚本放入独立于对抗的状态`, stateIndex, { stepIndex });
        if (failure?.action === 'transition') {
          const target = byName.get(failure.target);
          if (target === undefined) add(`${tag} / ${step.name} · 失败目标不存在：${failure.target}`, stateIndex, { stepIndex });
          else {
            outgoing[stateIndex].push(target);
            incoming[target].push(stateIndex);
          }
        }
      }
      const id = step.parallelGroup || step.concurrency?.groupId;
      if (!id) return;
      const list = groups.get(id) || [];
      list.push({ index: stepIndex, quorum: step.concurrency?.joinPolicy?.quorum });
      groups.set(id, list);
    });
    groups.forEach((members) => {
      const stepIndex = members[0]?.index;
      if (members.length < 2) add(`${tag} · 并发组至少需要两个步骤`, stateIndex, { stepIndex });
      if (stepIndex !== undefined && members.some((item, offset) => item.index !== stepIndex + offset)) add(`${tag} · 并发组步骤必须相邻`, stateIndex, { stepIndex });
      if (members.some(({ quorum }) => quorum !== undefined && (quorum < 1 || quorum > members.length))) {
        add(`${tag} · 并发组汇合数量超过有效范围`, stateIndex, { stepIndex });
      }
    });
    state.transitions.forEach((transition, transitionIndex) => {
      const target = byName.get(transition.to);
      if (!transition.condition?.verdict && !state.isFinal) add(`${tag} · 连线未设置判定条件`, stateIndex, { transitionIndex });
      if (target === undefined) {
        add(`${tag} · 连线目标不存在：${transition.to || '未设置'}`, stateIndex, { transitionIndex });
        return;
      }
      if (!state.isFinal) {
        outgoing[stateIndex].push(target);
        incoming[target].push(stateIndex);
      }
    });
    if (state.isFinal) return;
    for (const verdict of Object.keys(CANVAS_VERDICTS) as CanvasVerdict[]) {
      const matches = state.transitions.filter((edge) => edge.condition?.verdict === verdict && !hasAdvancedTransitionFilters(edge));
      if (matches.length !== 1) add(`${tag} ·「${CANVAS_VERDICTS[verdict].label}」${matches.length ? '有多条兜底连线' : '缺少兜底连线'}`, stateIndex);
    }
  });

  function traverse(starts: number[], graph: number[][]) {
    const queue = [...starts];
    const seen = new Set(starts);
    for (const index of queue) for (const next of graph[index]) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
    return seen;
  }
  if (initial.length === 1) {
    const reachable = traverse(initial, outgoing);
    const leadsToFinal = traverse(finals, incoming);
    states.forEach((state, index) => {
      if (!reachable.has(index)) add(`${state.name} · 从初始状态不可达`, index);
      else if (finals.length && !leadsToFinal.has(index)) add(`${state.name} · 没有路径到达终止状态`, index);
    });
  }
  return issues;
}
