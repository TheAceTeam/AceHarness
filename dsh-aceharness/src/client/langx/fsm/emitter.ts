import { TERMINALS } from "../type/prelude.js";
import { hasType } from "../type/ast.js";
import type {
  DerivedRelation,
  EffectHandlerBlock,
  ExecutionBlock,
  FsmSymbol,
  FsmTransition,
  LangxFsm,
  PromptContext,
  SubgraphBlock,
  TypeConstraint,
  TypeExpr,
  TypedBlock,
} from "../core/types.js";
import type { TypeSolution } from "../type/solver.js";
import { formatTypeExpr } from "../type/format.js";

export function emitFsm(
  metadata: Record<string, unknown>,
  blocks: TypedBlock[],
  constraints: LangxFsm["constraints"],
  solution: TypeSolution,
  diagnostics: LangxFsm["diagnostics"],
): LangxFsm {
  const emittedConstraints = [...constraints];
  const symbols = [...solution.symbols];
  const symbolIndex = new Map(symbols.map((symbol) => [symbol.id, symbol]));
  const rawExecutionBlocks = deriveExecutionBlocks(blocks, solution.typeIndex, solution.relations, solution.transitions, symbolIndex, diagnostics);
  reportUnreachableExecutionBlocks(rawExecutionBlocks, diagnostics);
  const executionBlocks = pruneExecutionBlocks(rawExecutionBlocks);
  const effectHandlers = pruneEffectHandlers(
    deriveEffectHandlers(blocks, solution.typeIndex, solution.relations, symbolIndex),
    executionBlocks,
  );
  addUnhandledEffectTransitions(executionBlocks, symbolIndex, diagnostics);
  ensureGeneratedUnhandledEffectReason(symbols, symbolIndex, emittedConstraints, executionBlocks);
  const allTransitions = uniqueTransitions([
    ...executionBlocks.flatMap((block) => block.transitions),
  ]);
  const runtimeStateIds = new Set(executionBlocks.filter((block) => block.kind === "Task" || block.kind === "Check").map((block) => block.id));
  const subgraphs = deriveSubgraphs(blocks, solution.typeIndex, solution.relations, allTransitions, runtimeStateIds, executionBlocks);
  const states = executionBlocks.map((block) => ({
    id: block.id,
    kind: block.kind,
      subgraph: firstRelationTarget(solution.relations, block.id, "membership"),
  }));
  const usedTerminals = Array.from(new Set(allTransitions.map((transition) => transition.to).filter((target) => TERMINALS.has(target))));

  return {
    format: "langx.fsm",
    version: 1,
    metadata,
    symbols,
    constraints: emittedConstraints,
    derivedRelations: solution.relations,
    executionBlocks,
    effectHandlers,
    subgraphs,
    fsm: {
      lifecycleStates: ["idle", "ready", "running", "waiting", "succeeded", "failed", "blocked", "skipped", "stale", "accepted", "revising", "cancelled"],
      states: [
        ...states,
        ...usedTerminals.map((id) => ({ id, kind: "terminal" as const })),
      ],
      initial: states.find((state) => state.kind === "Task" || state.kind === "Check")?.id,
      terminals: Array.from(TERMINALS),
      transitions: allTransitions,
      eventContract: {
        requiredFields: ["block", "state", "matchedTransition", "next", "timestamp"],
        optionalFields: ["agent", "skills", "inputs", "outputs", "effects", "handlers", "logs", "trace"],
      },
    },
    diagnostics,
  };
}

function reportUnreachableExecutionBlocks(blocks: ExecutionBlock[], diagnostics: LangxFsm["diagnostics"]): void {
  const stateIds = new Set(blocks.filter((block) => block.kind === "Task" || block.kind === "Check").map((block) => block.id));
  const reachableStates = reachableExecutionStateIds(blocks);
  for (const id of stateIds) {
    if (!reachableStates.has(id)) {
      const block = blocks.find((item) => item.id === id);
      diagnostics.push({ level: "error", message: `Unreachable ${block?.kind ?? "state"} "${id}": no path from the FSM initial state.` });
    }
  }
}

function pruneExecutionBlocks(blocks: ExecutionBlock[]): ExecutionBlock[] {
  const reachableStates = reachableExecutionStateIds(blocks);

  const usedPrompts = new Set<string>();
  const producedArtifacts = new Set<string>();
  for (const block of blocks) {
    if (!reachableStates.has(block.id)) {
      continue;
    }
    if (block.prompt) {
      usedPrompts.add(block.prompt);
    }
    block.produces.forEach((id) => producedArtifacts.add(id));
  }

  return blocks.filter((block) => {
    if (block.kind === "Task" || block.kind === "Check") {
      return reachableStates.has(block.id);
    }
    if (block.kind === "Prompt") {
      return usedPrompts.has(block.id);
    }
    if (block.kind === "Artifact") {
      return producedArtifacts.has(block.id);
    }
    return false;
  });
}

function reachableExecutionStateIds(blocks: ExecutionBlock[]): Set<string> {
  const states = blocks.filter((block) => block.kind === "Task" || block.kind === "Check");
  const stateIds = new Set(states.map((block) => block.id));
  const stateById = new Map(states.map((block) => [block.id, block]));
  const initial = states[0]?.id;
  const initialRegion = initial ? stateById.get(initial)?.subgraph : undefined;
  const seeds = initialRegion
    ? regionEntryStateIds(states.filter((block) => block.subgraph === initialRegion))
    : initial ? [initial] : [];
  const dataDependenciesBySource = regionDataDependenciesBySource(states);
  const reachableStates = new Set<string>();
  const visit = (id: string | undefined) => {
    if (!id || reachableStates.has(id) || !stateIds.has(id)) {
      return;
    }
    reachableStates.add(id);
    const block = stateById.get(id);
    for (const transition of block?.transitions ?? []) {
      visit(transition.to);
    }
    for (const target of dataDependenciesBySource.get(id) ?? []) {
      visit(target);
    }
  };
  seeds.forEach(visit);
  return reachableStates;
}

function regionEntryStateIds(states: ExecutionBlock[]): string[] {
  const ids = new Set(states.map((block) => block.id));
  const incoming = new Set<string>();
  const consumedInternalEvidence = new Set<string>();
  const producedBy = new Map<string, string[]>();
  for (const block of states) {
    for (const output of block.produces) {
      producedBy.set(output, [...(producedBy.get(output) ?? []), block.id]);
    }
  }
  for (const block of states) {
    for (const transition of block.transitions) {
      if (ids.has(transition.to) && transition.from !== transition.to) {
        incoming.add(transition.to);
      }
    }
    for (const input of block.consumes) {
      if ((producedBy.get(input) ?? []).some((writer) => writer !== block.id)) {
        consumedInternalEvidence.add(block.id);
      }
    }
  }
  const entries = states
    .filter((block) => !incoming.has(block.id) && !consumedInternalEvidence.has(block.id))
    .map((block) => block.id);
  return entries.length > 0 ? entries : states[0] ? [states[0].id] : [];
}

function regionDataDependenciesBySource(states: ExecutionBlock[]): Map<string, string[]> {
  const byRegion = new Map<string, ExecutionBlock[]>();
  for (const state of states) {
    if (!state.subgraph) continue;
    byRegion.set(state.subgraph, [...(byRegion.get(state.subgraph) ?? []), state]);
  }

  const dependencies = new Map<string, string[]>();
  for (const regionStates of byRegion.values()) {
    const producedBy = new Map<string, string[]>();
    for (const state of regionStates) {
      for (const output of state.produces) {
        producedBy.set(output, [...(producedBy.get(output) ?? []), state.id]);
      }
    }
    for (const state of regionStates) {
      for (const input of state.consumes) {
        for (const writer of producedBy.get(input) ?? []) {
          if (writer !== state.id) {
            dependencies.set(writer, [...(dependencies.get(writer) ?? []), state.id]);
          }
        }
      }
    }
  }
  return dependencies;
}

function pruneEffectHandlers(handlers: EffectHandlerBlock[], blocks: ExecutionBlock[]): EffectHandlerBlock[] {
  const usedHandlers = new Set(blocks.flatMap((block) => block.handlers));
  return handlers.filter((handler) => usedHandlers.has(handler.id));
}

function deriveExecutionBlocks(
  blocks: TypedBlock[],
  typeIndex: Map<string, Set<string>>,
  relations: DerivedRelation[],
  transitions: FsmTransition[],
  symbolIndex: Map<string, FsmSymbol>,
  diagnostics: LangxFsm["diagnostics"],
): ExecutionBlock[] {
  return blocks
    .filter((block) =>
      hasType(typeIndex, block.id, "Task")
      || hasType(typeIndex, block.id, "Check")
      || (hasType(typeIndex, block.id, "Prompt") && relations.some((relation) => relation.role === "use" && relation.constraintTarget === block.id))
      || (hasType(typeIndex, block.id, "Artifact") && relations.some((relation) => relation.role === "generate" && relation.constraintSource === block.id))
    )
    .map((block) => {
      const prompt = firstRelationTarget(relations, block.id, "use", (target) => hasType(typeIndex, target, "Prompt"));
      const agents = relationTargets(relations, block.id, "use", (target) => hasType(typeIndex, target, "Agent"));
      const skills = relationTargets(relations, block.id, "use", (target) => hasType(typeIndex, target, "Skill"));
      const consumes = relationTargets(relations, block.id, "consume");
      const produces = unique([
        ...relationTargets(relations, block.id, "produce"),
        ...relations.filter((relation) => relation.role === "generate" && relation.constraintTarget === block.id).map((relation) => relation.constraintSource),
      ]);
      const retainedInputs = collectPromptInputs(consumes, produces, relations, symbolIndex, diagnostics);
      const transitiveConsumes = retainedInputs.map((input) => input.id);
      const raised = relationTargets(relations, block.id, "raise");
      const raisedEffects = raised.filter((target) => hasType(typeIndex, target, "Effect"));
      const raisedReasons = raised.filter((target) => hasType(typeIndex, target, "Reason"));
      const raisedDiagnostics = raised.filter((target) => hasType(typeIndex, target, "Diagnostic"));
      const effects = unique([...relationTargets(relations, block.id, "perform"), ...raisedEffects]);
      const handlers = handlersForEffects(effects, relations);
      const handledEffects = handledEffectsForEffects(effects, relations);
      const blockTransitions = [
        ...transitions.filter((transition) => transition.from === block.id),
      ];
      const promptMarkdown = prompt ? symbolIndex.get(prompt)?.markdown : undefined;
      const agentMarkdown = markdownRecord(agents, symbolIndex);
      const skillMarkdown = markdownRecord(skills, symbolIndex);
      const consumeMarkdown = markdownRecord(transitiveConsumes, symbolIndex);
      const produceMarkdown = markdownRecord(produces, symbolIndex);
      const effectMarkdown = markdownRecord(effects, symbolIndex);

      return {
        id: block.id,
        kind: executionBlockKind(block.id, typeIndex),
        subgraph: firstRelationTarget(relations, block.id, "membership"),
        prompt,
        promptMarkdown,
        promptBundle: buildPromptBundle({
          id: block.id,
          kind: executionBlockKind(block.id, typeIndex),
          promptMarkdown,
          stateMarkdown: block.markdown,
          agents,
          agentMarkdown,
          skills,
          skillMarkdown,
          inputIds: transitiveConsumes,
          consumeMarkdown,
          outputIds: produces,
          produceMarkdown,
          effects,
          effectMarkdown,
          transitions: blockTransitions,
        }),
        agents,
        agentMarkdown,
        skills,
        skillMarkdown,
        consumes,
        inputs: consumes,
        transitiveConsumes,
        consumeMarkdown,
        context: promptContext(retainedInputs, symbolIndex),
        produces,
        outputs: produces,
        produceMarkdown,
        effects,
        handledEffects,
        raisedEffects,
        raisedReasons,
        raisedDiagnostics,
        effectMarkdown,
        handlers,
        transitions: blockTransitions,
        markdown: block.markdown,
      };
    });
}

function addUnhandledEffectTransitions(
  blocks: ExecutionBlock[],
  symbolIndex: Map<string, FsmSymbol>,
  diagnostics: LangxFsm["diagnostics"],
): void {
  for (const block of blocks) {
    if (block.kind !== "Task" && block.kind !== "Check") {
      continue;
    }
    block.transitions.push(...unhandledEffectTransitions(block.id, block.effects, block.handledEffects, symbolIndex, diagnostics));
  }
}

function executionBlockKind(id: string, typeIndex: Map<string, Set<string>>): ExecutionBlock["kind"] {
  if (hasType(typeIndex, id, "Check")) return "Check";
  if (hasType(typeIndex, id, "Prompt")) return "Prompt";
  if (hasType(typeIndex, id, "Artifact")) return "Artifact";
  return "Task";
}

function deriveEffectHandlers(
  blocks: TypedBlock[],
  typeIndex: Map<string, Set<string>>,
  relations: DerivedRelation[],
  symbolIndex: Map<string, FsmSymbol>,
): EffectHandlerBlock[] {
  return blocks
    .filter((block) => hasType(typeIndex, block.id, "Handler"))
    .map((block) => {
      const handles = relationTargets(relations, block.id, "handle");
      const agents = relationTargets(relations, block.id, "use", (target) => hasType(typeIndex, target, "Agent"));
      const skills = relationTargets(relations, block.id, "use", (target) => hasType(typeIndex, target, "Skill"));
      const resumeWith = relationTargets(relations, block.id, "resume");

      return {
        id: block.id,
        handles,
        handleMarkdown: markdownRecord(handles, symbolIndex),
        agents,
        agentMarkdown: markdownRecord(agents, symbolIndex),
        skills,
        skillMarkdown: markdownRecord(skills, symbolIndex),
        resumeWith,
        resumeMarkdown: markdownRecord(resumeWith, symbolIndex),
        markdown: block.markdown,
      };
    });
}

function deriveSubgraphs(
  blocks: TypedBlock[],
  typeIndex: Map<string, Set<string>>,
  relations: DerivedRelation[],
  transitions: FsmTransition[],
  runtimeStateIds: Set<string>,
  executionBlocks: ExecutionBlock[],
): SubgraphBlock[] {
  const executionBlockById = new Map(executionBlocks.map((block) => [block.id, block]));
  return blocks
    .filter((block) => hasType(typeIndex, block.id, "Region"))
    .map((block) => {
      const states = relations
        .filter((relation) => relation.role === "membership" && relation.constraintTarget === block.id && runtimeStateIds.has(relation.constraintSource))
        .map((relation) => relation.constraintSource);
      const stateSet = new Set(states);
      const internalTransitions = transitions.filter((transition) => stateSet.has(transition.from) && stateSet.has(transition.to));
      const internalTerminalTargets = unique(transitions
        .filter((transition) => stateSet.has(transition.from) && TERMINALS.has(transition.to))
        .map((transition) => transition.to));
      const internalIncoming = new Map<string, FsmTransition[]>();
      const nonSelfInternalIncoming = new Map<string, FsmTransition[]>();
      for (const transition of internalTransitions) {
        internalIncoming.set(transition.to, [...(internalIncoming.get(transition.to) ?? []), transition]);
        if (transition.from !== transition.to) {
          nonSelfInternalIncoming.set(transition.to, [...(nonSelfInternalIncoming.get(transition.to) ?? []), transition]);
        }
      }
      const internalProducedBy = new Map<string, string[]>();
      for (const state of states) {
        for (const output of executionBlockById.get(state)?.produces ?? []) {
          internalProducedBy.set(output, [...(internalProducedBy.get(output) ?? []), state]);
        }
      }
      const dataDependencies = states.flatMap((state) =>
        (executionBlockById.get(state)?.consumes ?? []).flatMap((input) =>
          (internalProducedBy.get(input) ?? [])
            .filter((writer) => writer !== state)
            .map((writer) => ({ from: writer, to: state, evidence: input })),
        ),
      );
      const dataDependencyCount = (state: string) => dataDependencies.filter((dependency) => dependency.to === state).length;

      return {
        id: block.id,
        consumes: relationTargets(relations, block.id, "consume"),
        produces: relationTargets(relations, block.id, "produce"),
        states,
        entry: states.filter((state) => !nonSelfInternalIncoming.has(state) && dataDependencyCount(state) === 0),
        joins: states.filter((state) => (nonSelfInternalIncoming.get(state)?.length ?? 0) > 1 || dataDependencyCount(state) > 1),
        exits: internalTerminalTargets,
        internalTransitions,
        dataDependencies,
        markdown: block.markdown,
      };
    });
}

function markdownRecord(ids: string[], symbolIndex: Map<string, FsmSymbol>): Record<string, string> {
  return Object.fromEntries(ids.map((id) => [id, symbolIndex.get(id)?.markdown ?? ""]));
}

function buildPromptBundle(input: {
  id: string;
  kind: ExecutionBlock["kind"];
  promptMarkdown?: string;
  stateMarkdown: string;
  agents: string[];
  agentMarkdown: Record<string, string>;
  skills: string[];
  skillMarkdown: Record<string, string>;
  inputIds: string[];
  consumeMarkdown: Record<string, string>;
  outputIds: string[];
  produceMarkdown: Record<string, string>;
  effects: string[];
  effectMarkdown: Record<string, string>;
  transitions: FsmTransition[];
}): ExecutionBlock["promptBundle"] {
  const sections: ExecutionBlock["promptBundle"]["sections"] = [
    {
      kind: "contract",
      title: "Langx FSM Execution Contract",
      markdown: [
        "You are executing one state from a compiled `langx.fsm` document.",
        "Use workspace tools when the state needs files, verification, or durable artifacts.",
        "Return concise Markdown with Evidence, Result, and Transition sections.",
        "In the Transition section, state which condition is satisfied from the available transition conditions.",
      ].join("\n"),
    },
    {
      kind: "state",
      id: input.id,
      title: "State",
      markdown: [
        `- ID: ${input.id}`,
        `- Kind: ${input.kind}`,
        `- Agents: ${input.agents.join(", ") || "default"}`,
        `- Skills: ${input.skills.join(", ") || "none"}`,
        `- Effects: ${input.effects.join(", ") || "none"}`,
      ].join("\n"),
    },
    {
      kind: "prompt",
      title: "Prompt",
      markdown: input.promptMarkdown ?? input.stateMarkdown,
    },
    {
      kind: "stateMarkdown",
      id: input.id,
      title: "State Markdown",
      markdown: input.stateMarkdown,
    },
    ...input.agents.map((id) => ({
      kind: "agent" as const,
      id,
      title: `Agent ${id}`,
      markdown: input.agentMarkdown[id] ?? "",
    })),
    ...input.skills.map((id) => ({
      kind: "skill" as const,
      id,
      title: `Skill ${id}`,
      markdown: input.skillMarkdown[id] ?? "",
    })),
    ...materializedSections("input", "Input", input.inputIds, input.consumeMarkdown),
    ...materializedSections("output", "Expected Output", input.outputIds, input.produceMarkdown),
    ...materializedSections("effect", "Effect", input.effects, input.effectMarkdown),
    {
      kind: "transition",
      title: "Transition Conditions",
      markdown: input.transitions.map((transition) => `- ${transition.condition} -> ${transition.to}`).join("\n") || "- none",
    },
  ];

  return {
    sections,
    text: buildCleanPromptText(input),
  };
}

function buildCleanPromptText(input: {
  promptMarkdown?: string;
  stateMarkdown: string;
  inputIds: string[];
  consumeMarkdown: Record<string, string>;
  outputIds: string[];
  produceMarkdown: Record<string, string>;
}): string {
  const parts = [
    cleanSection("任务", input.promptMarkdown ?? input.stateMarkdown),
    cleanMarkdownList("上下文", input.inputIds, input.consumeMarkdown),
    cleanMarkdownList("期望产物", input.outputIds, input.produceMarkdown),
  ];
  return parts.filter(Boolean).join("\n\n");
}

function cleanSection(title: string, markdown: string): string {
  const content = markdown.trim();
  return content ? `## ${title}\n${content}` : "";
}

function cleanMarkdownList(title: string, ids: string[], markdownById: Record<string, string>): string {
  const blocks = ids
    .map((id) => markdownById[id]?.trim() ?? "")
    .filter(Boolean);
  if (blocks.length === 0) {
    return "";
  }
  return `## ${title}\n${blocks.join("\n\n")}`;
}

function materializedSections(
  kind: "input" | "output" | "effect",
  titlePrefix: string,
  ids: string[],
  markdownById: Record<string, string>,
): ExecutionBlock["promptBundle"]["sections"] {
  if (ids.length === 0) {
    return [{
      kind,
      title: `${titlePrefix}s`,
      markdown: "- none",
    }];
  }
  return ids.map((id) => ({
    kind,
    id,
    title: `${titlePrefix} ${id}`,
    markdown: markdownById[id] ?? "",
  }));
}

function handlersForEffects(effects: string[], relations: DerivedRelation[]): string[] {
  const selectedByEffect = new Map<string, Set<string>>();
  const handlesEffect = new Map<string, Set<string>>();
  for (const effect of effects) {
    for (const relation of relations) {
      if (relation.role === "handledBy" && relation.constraintSource === effect && relation.constraintTarget) {
        const handlers = selectedByEffect.get(effect) ?? new Set<string>();
        handlers.add(relation.constraintTarget);
        selectedByEffect.set(effect, handlers);
      }
      if (relation.role === "handle" && relation.constraintTarget === effect) {
        const handlers = handlesEffect.get(effect) ?? new Set<string>();
        handlers.add(relation.constraintSource);
        handlesEffect.set(effect, handlers);
      }
    }
  }
  return unique(effects.flatMap((effect) => {
    const selected = selectedByEffect.get(effect) ?? new Set<string>();
    const capable = handlesEffect.get(effect) ?? new Set<string>();
    return Array.from(selected).filter((handler) => capable.has(handler));
  }));
}

function handledEffectsForEffects(effects: string[], relations: DerivedRelation[]): string[] {
  return effects.filter((effect) => handlersForEffects([effect], relations).length > 0);
}

function unique(items: string[]): string[] {
  return Array.from(new Set(items));
}

type RetainedInput = { id: string; reason: PromptContext["retained"][number]["reason"]; distance: number };

function collectPromptInputs(
  consumes: string[],
  produces: string[],
  relations: DerivedRelation[],
  symbolIndex: Map<string, FsmSymbol>,
  diagnostics: LangxFsm["diagnostics"],
): RetainedInput[] {
  const result: RetainedInput[] = [];
  const seen = new Map<string, RetainedInput>();
  const reportedCycles = new Set<string>();
  const directConsumes = new Set(consumes);
  const producedOutputs = new Set(produces);
  const retain = (input: RetainedInput) => {
    if (producedOutputs.has(input.id) && !directConsumes.has(input.id)) {
      return;
    }
    const previous = seen.get(input.id);
    if (previous && previous.distance <= input.distance) {
      return;
    }
    if (previous) {
      const index = result.findIndex((item) => item.id === input.id);
      result.splice(index, 1);
    }
    seen.set(input.id, input);
    result.push(input);
  };
  const visitDependency = (id: string, distance: number, path: string[]) => {
    for (const dep of relationTargets(relations, id, "depend")) {
      const cycleStart = path.indexOf(dep);
      if (cycleStart >= 0) {
        const cycle = [...path.slice(cycleStart), dep];
        const key = cycle.join(" -> ");
        if (!reportedCycles.has(key)) {
          reportedCycles.add(key);
          diagnostics.push({ level: "error", message: `DependsOn cycle detected: ${key}.` });
        }
        continue;
      }
      retain({ id: dep, reason: "dependency", distance });
      visitDependency(dep, distance + 1, [...path, dep]);
    }
  };

  for (const id of consumes) {
    retain({ id, reason: "direct", distance: 0 });
    visitDependency(id, 1, [id]);

    if (isTargetLike(symbolIndex.get(id))) {
      for (const relation of relations) {
        if (relation.constraintSource !== id && relation.constraintTarget !== id) {
          continue;
        }
        const related = relation.constraintSource === id ? relation.constraintTarget : relation.constraintSource;
        if (!related || related === id) {
          continue;
        }
        const symbol = symbolIndex.get(related);
        if (isConstraintLike(symbol)) {
          retain({ id: related, reason: "related-constraint", distance: 1 });
        } else if (isProofLike(symbol)) {
          retain({ id: related, reason: "proof", distance: 1 });
        }
      }
    }
  }
  return result;
}

function promptContext(inputs: RetainedInput[], symbolIndex: Map<string, FsmSymbol>): PromptContext {
  const context: PromptContext = { targets: [], constraints: [], evidence: [], instructions: [], references: [], retained: [] };
  for (const input of inputs) {
    const id = input.id;
    const types = symbolIndex.get(id)?.types ?? [];
    if (types.some((type) => ["Requirement", "Criteria", "Claim"].includes(type))) {
      context.targets.push(id);
    } else if (types.some((type) => ["Constraint", "Decision"].includes(type))) {
      context.constraints.push(id);
    } else if (types.some((type) => ["Evidence", "Result", "Trace", "Diagnostic", "Artifact", "Output"].includes(type))) {
      context.evidence.push(id);
    } else if (types.some((type) => ["Prompt", "Instruction", "Agent", "Skill"].includes(type))) {
      context.instructions.push(id);
    } else {
      context.references.push(id);
    }
    context.retained.push(input);
  }
  return context;
}

function isTargetLike(symbol: FsmSymbol | undefined): boolean {
  return symbol?.types.some((type) => ["Requirement", "Criteria", "Claim"].includes(type)) ?? false;
}

function isConstraintLike(symbol: FsmSymbol | undefined): boolean {
  return symbol?.types.some((type) => ["Constraint", "Criteria", "Decision"].includes(type)) ?? false;
}

function isProofLike(symbol: FsmSymbol | undefined): boolean {
  return symbol?.types.some((type) => ["Evidence", "Result", "Trace"].includes(type)) ?? false;
}

function unhandledEffectTransitions(
  blockId: string,
  effects: string[],
  handledEffects: string[],
  symbolIndex: Map<string, FsmSymbol>,
  diagnostics: LangxFsm["diagnostics"],
): FsmTransition[] {
  const handled = new Set(handledEffects);
  const unhandled = effects.filter((effect) => !handled.has(effect));
  if (unhandled.length === 0) {
    return [];
  }
  diagnostics.push({
    level: "warning",
    message: `Task ${blockId} performs effect(s) ${unhandled.join(", ")} without a handler; added Error<R_unhandled_effect> transition to Block.`,
  });
  const on: TypeExpr = { kind: "apply", name: "Error", args: [{ kind: "name", name: "R_unhandled_effect" }] };
  return [{ from: blockId, on, condition: formatTypeExpr(on), to: "Block" }];
}

function ensureGeneratedUnhandledEffectReason(
  symbols: FsmSymbol[],
  symbolIndex: Map<string, FsmSymbol>,
  constraints: TypeConstraint[],
  executionBlocks: ExecutionBlock[],
): void {
  const needsReason = executionBlocks.some((block) =>
    block.transitions.some((transition) => transition.condition === "Error<R_unhandled_effect>"),
  );
  if (!needsReason || symbolIndex.has("R_unhandled_effect")) {
    return;
  }
  const symbol: FsmSymbol = {
    id: "R_unhandled_effect",
    name: "R_unhandled_effect",
    types: ["Reason"],
    upper: "Reason",
    nodeKind: "paragraph",
    blockKind: "paragraph",
    markdown: "执行块产生的 effect 没有匹配到可用 handler。",
    content: "执行块产生的 effect 没有匹配到可用 handler。",
    span: { startLine: 0, endLine: 0 },
    source: { kind: "paragraph", startLine: 0, endLine: 0 },
    generated: true,
  };
  symbols.push(symbol);
  symbolIndex.set(symbol.id, symbol);
  const type: TypeExpr = { kind: "name", name: "Reason" };
  constraints.push({
    symbol: "R_unhandled_effect",
    subject: "R_unhandled_effect",
    op: "<:",
    expr: type,
    type,
    raw: "R_unhandled_effect <: Reason",
    line: 0,
  });
}

function uniqueTransitions(transitions: FsmTransition[]): FsmTransition[] {
  const seen = new Set<string>();
  return transitions.filter((transition) => {
    const key = `${transition.from}\u0000${transition.condition}\u0000${transition.to}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function firstRelationTarget(
  relations: DerivedRelation[],
  source: string,
  role: string,
  predicate: (target: string) => boolean = () => true,
): string | undefined {
  return relationTargets(relations, source, role, predicate)[0];
}

function relationTargets(
  relations: DerivedRelation[],
  source: string,
  role: string,
  predicate: (target: string) => boolean = () => true,
): string[] {
  return relations
    .filter((item) => item.constraintSource === source && item.role === role && item.constraintTarget && predicate(item.constraintTarget))
    .map((item) => item.constraintTarget!);
}
