import { describe, expect, test } from 'vitest';

import {
  getStateDiagramReviewMode,
  getStateDiagramRerunStepKey,
  getStateDiagramStepSemantics,
} from '@/components/StateMachineDiagram';
import { createRuntimeStepResolver } from '@/lib/workflow/runtime-step-identity';
import type { StateMachineState } from '@/lib/core/schemas';

describe('runtime step matching', () => {
  const states = ['准备', '分析', '交付'].map((name) => ({
    name,
    steps: [{ name: '标准裁决收口' }, ...(name === '分析' ? [{ name: '复现与修复方案' }] : [])],
  })) as StateMachineState[];
  const resolve = createRuntimeStepResolver(states);

  test.each([
    ['准备-标准裁决收口', '准备'],
    ['分析-标准裁决收口-迭代2', '分析'],
    ['state:交付#标准裁决收口', '交付'],
    ['state:交付#1:标准裁决收口', '交付'],
    ['并发:准备:group-1-准备-标准裁决收口-迭代2', '准备'],
    ['复现与修复方案-迭代2', '分析'],
  ])('matches %s only to its owning state', (key, stateName) => {
    expect(resolve(key)?.stateName).toBe(stateName);
  });

  test('uses an active state only for bare legacy keys', () => {
    expect(resolve('标准裁决收口')).toBeUndefined();
    expect(resolve('未配置-标准裁决收口')).toBeUndefined();
    expect(resolve('标准裁决收口-迭代2', '分析')?.stateName).toBe('分析');
    expect(resolve('准备-标准裁决收口', '分析')?.stateName).toBe('准备');
  });

  test('builds the canonical state-machine rerun step key', () => {
    expect(getStateDiagramRerunStepKey('设计', '实现功能')).toBe('设计-实现功能');
  });
});

describe('state diagram run semantics', () => {
  test('shows the effective review mode from the run snapshot', () => {
    expect(getStateDiagramReviewMode({
      isFinal: false,
      reviewPolicy: {
        mode: 'adversarial',
        source: 'ai',
        locked: false,
        confidence: 'high',
        riskSignals: [],
        rationale: '需要独立挑战。',
      },
    })).toMatchObject({ mode: 'adversarial', label: '本次对抗' });

    expect(getStateDiagramReviewMode({
      isFinal: false,
      reviewPolicy: {
        mode: 'standard',
        source: 'user',
        locked: true,
        confidence: 'high',
        riskSignals: [],
        rationale: '本次关闭对抗。',
      },
    })).toMatchObject({ mode: 'standard', label: '本次标准' });
  });

  test('does not describe reusable configuration as the current run', () => {
    expect(getStateDiagramReviewMode({
      isFinal: false,
      reviewPolicy: {
        mode: 'adversarial',
        source: 'user',
        locked: true,
        confidence: 'high',
        riskSignals: [],
        rationale: '配置基线。',
      },
    }, 'configuration')).toMatchObject({ mode: 'adversarial', label: '配置对抗' });
  });

  test.each([
    ['defender', '执行方'],
    ['attacker', '挑战方'],
    ['judge', '裁决方'],
  ] as const)('shows %s as an isolated adversarial role', (role, label) => {
    expect(getStateDiagramStepSemantics({
      role,
      agentInstanceId: `review-instance-${role}`,
    })).toMatchObject({ kind: role, label, isolated: true });
  });

  test('does not infer adversarial execution from a legacy step name', () => {
    expect(getStateDiagramStepSemantics({
      role: undefined,
      agentInstanceId: undefined,
      provenance: { origin: 'user' },
    })).toEqual({
      kind: 'ordinary',
      label: '标准步骤',
      description: '不承担对抗角色的普通执行或验证步骤',
      isolated: false,
      instanceId: '',
    });
  });

  test('identifies a converted judge as the standard closer', () => {
    expect(getStateDiagramStepSemantics({
      role: undefined,
      agentInstanceId: undefined,
      provenance: { origin: 'user', managedRole: 'standard-closer' },
    })).toMatchObject({ kind: 'standard-closer', label: '标准收口', isolated: false });
  });
});


test('script semantics take priority over legacy agent roles', () => {
  expect(getStateDiagramStepSemantics({type:'script',role:'attacker',script:{interpreter:'python',source:'print(1)',timeoutMs:1000,onFailure:{action:'stop'}}})).toMatchObject({kind:'script',label:'Python',isolated:false});
});
