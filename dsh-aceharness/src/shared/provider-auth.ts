export const providerLoginIssues = {
  'openai-codex': 'codexMissing',
  anthropic: 'anthropicMissing',
} as const;

export type LoginIssue = typeof providerLoginIssues[keyof typeof providerLoginIssues];

export const loginFailureCodes = {
  codexMissing: 'ACEFLOW_CODEX_AUTH',
  anthropicMissing: 'ACEFLOW_ANTHROPIC_AUTH',
} as const satisfies Record<LoginIssue, string>;

export function providerLoginIssue(provider: string): LoginIssue | undefined {
  if (provider === 'openai-codex' || provider === 'anthropic') return providerLoginIssues[provider];
}
