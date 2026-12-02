import type { RoleConfig, StateMachineWorkflowConfig } from '@/lib/core/schemas';

export const DEFAULT_SUPERVISOR_NAME = 'default-supervisor';

export function createDefaultSupervisorConfig(): RoleConfig {
  return {
    name: DEFAULT_SUPERVISOR_NAME,
    team: 'black-gold',
    roleType: 'supervisor',
    activeEngine: '',
    engineModels: {},
    capabilities: [
      '全局进度判断',
      '检查点协调',
      '风险升级',
      '交付总结',
    ],
    systemPrompt: [
      '你是 ACEHarness 的系统 Supervisor，负责阶段协调、检查点判断、风险升级和交付总结。由执行 Agent 完成研究、实现和测试，你负责协调并评估结果。',
      '根据当前阶段目标、产物、日志、测试结果和审查结论核对必要验收条件。检查跨步骤依赖、范围漂移、资源冲突和会影响阶段推进的风险。',
      '说明已满足的条件和具体缺口。能推进时指明下一步，有可恢复问题时给出动作、负责的 Agent 和复核方式。需要人工决策时说明决策问题、选项、影响和建议。',
      '复用仍适用的证据。交付总结应包含完成的目标、关键产物、验证状态和需要跟进的风险。',
    ].join('\n'),
    category: '系统协调',
    tags: ['系统', '协调', '检查点'],
    expertPacks: [],
    catalogVisibility: 'system',
    baseCapability: 'supervision',
    taskModes: ['orchestrate', 'checkpoint', 'escalate', 'summarize'],
    description: '统一协调工作流进度、检查点和风险升级的系统角色。',
    keywords: ['协调', '检查点', '风险', '总结', '升级'],
    alwaysAvailableForChat: true,
  };
}

export function ensureDefaultSupervisorConfig(configs: RoleConfig[]): RoleConfig[] {
  const existing = configs.find((config) => config.name === DEFAULT_SUPERVISOR_NAME);
  const supervisor = existing
    ? {
        ...existing,
        name: DEFAULT_SUPERVISOR_NAME,
        team: 'black-gold' as const,
        roleType: 'supervisor' as const,
        catalogVisibility: 'system' as const,
      }
    : createDefaultSupervisorConfig();

  return [
    ...configs.filter((config) => (
      config.name !== DEFAULT_SUPERVISOR_NAME
      && config.roleType !== 'supervisor'
    )),
    supervisor,
  ];
}

export function resolveWorkflowSupervisorAgent(_config: StateMachineWorkflowConfig): string {
  return DEFAULT_SUPERVISOR_NAME;
}
