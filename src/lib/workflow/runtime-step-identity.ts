import type { StateMachineState, WorkflowStep } from '@/lib/core/schemas';

type RuntimeStep = { stateName: string; step: WorkflowStep };

export function createRuntimeStepResolver(states: StateMachineState[]) {
  const qualified = new Map<string, RuntimeStep[]>();
  const unqualified = new Map<string, RuntimeStep[]>();
  const add = (index: Map<string, RuntimeStep[]>, key: string, target: RuntimeStep) => {
    const matches = index.get(key);
    if (matches) matches.push(target);
    else index.set(key, [target]);
  };

  for (const state of states) {
    state.steps.forEach((step, index) => {
      const target = { stateName: state.name, step };
      add(qualified, `${state.name}-${step.name}`, target);
      add(qualified, `state:${state.name}#${step.name}`, target);
      add(qualified, `state:${state.name}#${index + 1}:${step.name}`, target);
      add(unqualified, step.name, target);
    });
  }

  return (runtimeKey?: string | null, activeState?: string | null): RuntimeStep | undefined => {
    const key = runtimeKey?.trim() || '';
    const base = key.replace(/-迭代\d+$/, '');
    let scoped = qualified.get(key) ?? qualified.get(base);
    if (!scoped && base.startsWith('并发:')) {
      for (const [stepKey, candidates] of qualified) {
        const matching = candidates.filter(({ stateName }) => base.startsWith(`并发:${stateName}:`) && base.endsWith(`-${stepKey}`));
        if (matching.length) scoped = [...(scoped || []), ...matching];
      }
    }
    if (scoped) return scoped.length === 1 ? scoped[0] : undefined;

    const bare = unqualified.get(key) ?? unqualified.get(base);
    const candidates = activeState ? bare?.filter(({ stateName }) => stateName === activeState) : bare;
    return candidates?.length === 1 ? candidates[0] : undefined;
  };
}
