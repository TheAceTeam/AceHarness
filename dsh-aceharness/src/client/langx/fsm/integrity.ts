import { TERMINALS } from "../type/prelude.js";
import { extractNameRefs } from "../type/ast.js";
import type { ExecutionBlock, FsmDiagnostic, FsmSymbol, LangxFsm } from "../core/types.js";

export function validateGraphIntegrity(fsm: LangxFsm, diagnostics: FsmDiagnostic[]): void {
  const executionStates = fsm.executionBlocks.filter((block) => block.kind === "Task" || block.kind === "Check");
  const executionStateIds = new Set(executionStates.map((block) => block.id));
  const runtimeTargets = new Set([...executionStateIds, ...TERMINALS]);

  validateTransitionReferences(fsm, diagnostics, executionStateIds, runtimeTargets);

  const reachableStates = reachableExecutionStates(fsm, executionStateIds);
  validateReachability(executionStates, reachableStates, diagnostics);
  validateOutgoingTransitions(executionStates, reachableStates, diagnostics);
  validateProducedOutputs(fsm, executionStates, reachableStates, diagnostics);
  validateVerificationClosure(fsm, executionStates, reachableStates, diagnostics);
  validateSubgraphIntegrity(fsm, diagnostics);
  validateTerminalStates(fsm, diagnostics);
}

function validateTransitionReferences(
  fsm: LangxFsm,
  diagnostics: FsmDiagnostic[],
  executionStateIds: Set<string>,
  runtimeTargets: Set<string>,
): void {
  for (const transition of fsm.fsm.transitions) {
    if (!executionStateIds.has(transition.from)) {
      diagnostics.push({ level: "error", message: `Dangling transition.from "${transition.from}": no reachable Task or Check state exists.` });
    }
    if (!runtimeTargets.has(transition.to)) {
      diagnostics.push({ level: "error", message: `Dangling transition.to "${transition.to}": no Task, Check, or terminal target exists.` });
    }
  }
}

function reachableExecutionStates(fsm: LangxFsm, executionStateIds: Set<string>): Set<string> {
  const reachable = new Set<string>();
  const initialSubgraph = fsm.subgraphs.find((subgraph) => fsm.fsm.initial && subgraph.states.includes(fsm.fsm.initial));
  const seeds = initialSubgraph ? initialSubgraph.entry : fsm.fsm.initial ? [fsm.fsm.initial] : [];
  const dataDependenciesBySource = new Map<string, string[]>();
  for (const subgraph of fsm.subgraphs) {
    for (const dependency of subgraph.dataDependencies) {
      dataDependenciesBySource.set(dependency.from, [...(dataDependenciesBySource.get(dependency.from) ?? []), dependency.to]);
    }
  }
  const visit = (id: string | undefined) => {
    if (!id || reachable.has(id) || !executionStateIds.has(id)) {
      return;
    }
    reachable.add(id);
    for (const transition of fsm.fsm.transitions.filter((item) => item.from === id)) {
      visit(transition.to);
    }
    for (const target of dataDependenciesBySource.get(id) ?? []) {
      visit(target);
    }
  };
  seeds.forEach(visit);
  return reachable;
}

function validateReachability(
  executionStates: ExecutionBlock[],
  reachableStates: Set<string>,
  diagnostics: FsmDiagnostic[],
): void {
  for (const block of executionStates) {
    if (!reachableStates.has(block.id)) {
      diagnostics.push({ level: "error", message: `Unreachable ${block.kind} "${block.id}": no path from the FSM initial state.` });
    }
  }
}

function validateOutgoingTransitions(
  executionStates: ExecutionBlock[],
  reachableStates: Set<string>,
  diagnostics: FsmDiagnostic[],
): void {
  for (const block of executionStates) {
    if (reachableStates.has(block.id) && block.transitions.length === 0) {
      diagnostics.push({ level: "error", message: `Non-terminal ${block.kind} "${block.id}" has no outgoing transition.` });
    }
  }
}

function validateProducedOutputs(
  fsm: LangxFsm,
  executionStates: ExecutionBlock[],
  reachableStates: Set<string>,
  diagnostics: FsmDiagnostic[],
): void {
  const consumed = new Set(executionStates.filter((block) => reachableStates.has(block.id)).flatMap((block) => block.consumes));
  const transitionRefs = new Set(fsm.fsm.transitions.flatMap((transition) => extractNameRefs(transition.on)));
  const relationUses = new Set(
    fsm.derivedRelations
      .filter((relation) => ["consume", "verify", "support", "proof", "coverage", "check"].includes(relation.role))
      .flatMap((relation) => [relation.source, relation.target, relation.constraintSource, relation.constraintTarget].filter(Boolean) as string[]),
  );

  for (const block of executionStates) {
    if (!reachableStates.has(block.id)) {
      continue;
    }
    for (const output of block.produces) {
      if (!consumed.has(output) && !transitionRefs.has(output) && !relationUses.has(output)) {
        diagnostics.push({ level: "error", message: `Dangling output "${output}": produced by ${block.kind} "${block.id}" but never consumed, verified, or used in a transition condition.` });
      }
    }
  }
}

function validateVerificationClosure(
  fsm: LangxFsm,
  executionStates: ExecutionBlock[],
  reachableStates: Set<string>,
  diagnostics: FsmDiagnostic[],
): void {
  const symbols = new Map(fsm.symbols.map((symbol) => [symbol.id, symbol]));
  const consumedByExecution = new Set(executionStates.filter((block) => reachableStates.has(block.id)).flatMap((block) => block.consumes));
  const verifiedTargets = new Set(
    fsm.derivedRelations
      .filter((relation) => ["verify", "support", "proof", "coverage", "check"].includes(relation.role))
      .map((relation) => relation.target)
      .filter(Boolean) as string[],
  );
  const relationParticipants = new Set(
    fsm.derivedRelations.flatMap((relation) => [relation.source, relation.target, relation.constraintSource, relation.constraintTarget].filter(Boolean) as string[]),
  );

  for (const id of consumedByExecution) {
    const symbol = symbols.get(id);
    if (!symbol) {
      continue;
    }
    if (hasAnyType(symbol, ["Requirement", "Claim"]) && !verifiedTargets.has(id)) {
      diagnostics.push({ level: "error", message: `Unverified ${symbol.upper ?? "symbol"} "${id}": consumed by reachable execution but no claim, check, evidence, or test case verifies it.` });
    }
  }

  for (const symbol of fsm.symbols) {
    if (!hasAnyType(symbol, ["Requirement", "Claim"]) || !relationParticipants.has(symbol.id)) {
      continue;
    }
    if (!verifiedTargets.has(symbol.id)) {
      diagnostics.push({ level: "error", message: `Uncovered ${symbol.upper ?? "symbol"} "${symbol.id}": participates in the verification graph but has no supporting proof, check, evidence, or coverage relation.` });
    }
  }
}

function validateTerminalStates(fsm: LangxFsm, diagnostics: FsmDiagnostic[]): void {
  const incoming = new Set(fsm.fsm.transitions.map((transition) => transition.to));
  for (const terminal of fsm.fsm.states.filter((state) => state.kind === "terminal")) {
    if (!incoming.has(terminal.id)) {
      diagnostics.push({ level: "error", message: `Dangling terminal "${terminal.id}": no transition targets it.` });
    }
  }
}

function validateSubgraphIntegrity(fsm: LangxFsm, diagnostics: FsmDiagnostic[]): void {
  const blocks = new Map(fsm.executionBlocks.map((block) => [block.id, block]));
  const subgraphByState = new Map<string, string>();
  for (const subgraph of fsm.subgraphs) {
    for (const state of subgraph.states) {
      subgraphByState.set(state, subgraph.id);
    }
  }

  validateCrossSubgraphTransitions(fsm, subgraphByState, diagnostics);

  for (const subgraph of fsm.subgraphs) {
    validateSubgraphSingleWriters(subgraph, blocks, diagnostics);
    validateSubgraphContractOutputs(subgraph.id, subgraph.produces, subgraph.states, blocks, diagnostics);
    validateSubgraphJoinConsumes(subgraph.id, subgraph.internalTransitions, blocks, diagnostics);
  }
}

function validateCrossSubgraphTransitions(
  fsm: LangxFsm,
  subgraphByState: Map<string, string>,
  diagnostics: FsmDiagnostic[],
): void {
  for (const transition of fsm.fsm.transitions) {
    const fromSubgraph = subgraphByState.get(transition.from);
    const toSubgraph = subgraphByState.get(transition.to);
    if (fromSubgraph && toSubgraph && fromSubgraph !== toSubgraph) {
      diagnostics.push({
        level: "error",
        message: `Cross-subgraph transition "${transition.from}" -> "${transition.to}" is not allowed; connect subgraphs through declared evidence contracts.`,
      });
    }
  }
}

function validateSubgraphSingleWriters(
  subgraph: LangxFsm["subgraphs"][number],
  blocks: Map<string, ExecutionBlock>,
  diagnostics: FsmDiagnostic[],
): void {
  const writers = new Map<string, string[]>();
  for (const state of subgraph.states) {
    for (const output of blocks.get(state)?.produces ?? []) {
      writers.set(output, [...(writers.get(output) ?? []), state]);
    }
  }
  for (const [output, writerIds] of writers) {
    const conflicting = unorderedPairs(writerIds).filter(([left, right]) => !isOrderedInSubgraph(subgraph, left, right));
    if (conflicting.length > 0) {
      diagnostics.push({
        level: "error",
        message: `Concurrent writer conflict in subgraph "${subgraph.id}": output "${output}" is produced by ${conflicting.map((pair) => pair.join(" and ")).join(", ")}.`,
      });
    }
  }
}

function validateSubgraphContractOutputs(
  subgraphId: string,
  produces: string[],
  states: string[],
  blocks: Map<string, ExecutionBlock>,
  diagnostics: FsmDiagnostic[],
): void {
  const internalOutputs = new Set(states.flatMap((state) => blocks.get(state)?.produces ?? []));
  for (const output of produces) {
    if (!internalOutputs.has(output)) {
      diagnostics.push({
        level: "error",
        message: `Subgraph "${subgraphId}" declares Produces<${output}> but no internal Task or Check produces it.`,
      });
    }
  }
}

function validateSubgraphJoinConsumes(
  subgraphId: string,
  internalTransitions: LangxFsm["fsm"]["transitions"],
  blocks: Map<string, ExecutionBlock>,
  diagnostics: FsmDiagnostic[],
): void {
  const successEvidenceByTarget = new Map<string, Array<{ transition: LangxFsm["fsm"]["transitions"][number]; evidence: string }>>();
  for (const transition of internalTransitions) {
    const from = blocks.get(transition.from);
    if (!from) {
      continue;
    }
    const producedRefs = successProducedRefs(transition, from);
    for (const evidence of producedRefs) {
      successEvidenceByTarget.set(transition.to, [...(successEvidenceByTarget.get(transition.to) ?? []), { transition, evidence }]);
    }
  }

  for (const [target, entries] of successEvidenceByTarget) {
    if (entries.length <= 1) {
      continue;
    }
    const to = blocks.get(target);
    if (!to) {
      continue;
    }
    for (const { transition, evidence } of entries) {
      if (!to.consumes.includes(evidence)) {
        diagnostics.push({
          level: "error",
          message: `Join input missing in subgraph "${subgraphId}": "${transition.to}" is reached by ${transition.condition} from "${transition.from}" but does not Consumes<${evidence}>.`,
        });
      }
    }
  }
}

function successProducedRefs(transition: LangxFsm["fsm"]["transitions"][number], from: ExecutionBlock): string[] {
  if (!transition.condition.includes("Ok<")) {
    return [];
  }
  return extractNameRefs(transition.on).filter((ref) => from.produces.includes(ref));
}

function unorderedPairs(items: string[]): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  for (let left = 0; left < items.length; left += 1) {
    for (let right = left + 1; right < items.length; right += 1) {
      pairs.push([items[left]!, items[right]!]);
    }
  }
  return pairs;
}

function isOrderedInSubgraph(subgraph: LangxFsm["subgraphs"][number], left: string, right: string): boolean {
  return hasPath(subgraph, left, right) || hasPath(subgraph, right, left);
}

function hasPath(subgraph: LangxFsm["subgraphs"][number], from: string, to: string): boolean {
  const edges = [
    ...subgraph.internalTransitions.map((transition) => [transition.from, transition.to] as const),
    ...subgraph.dataDependencies.map((dependency) => [dependency.from, dependency.to] as const),
  ];
  const visited = new Set<string>();
  const visit = (id: string): boolean => {
    if (id === to) {
      return true;
    }
    if (visited.has(id)) {
      return false;
    }
    visited.add(id);
    return edges.filter(([source]) => source === id).some(([, target]) => visit(target));
  };
  return visit(from);
}

function hasAnyType(symbol: FsmSymbol, types: string[]): boolean {
  return types.some((type) => symbol.types.includes(type));
}
