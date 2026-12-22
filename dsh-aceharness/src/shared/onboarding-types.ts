import type { LoginIssue } from './provider-auth.js';

type EntryState = 'enabled' | 'disabled' | 'missing' | 'unavailable' | 'error';
export interface OnboardingEntry {
  id: 'codex' | 'claude-code';
  name: string;
  bundle: string;
  cli: boolean;
  cliLogin?: 'ready' | 'missing' | 'unknown';
  providerIssue?: LoginIssue;
  plugin: EntryState;
  installedVersion?: string;
  targetVersion?: string;
  provider: string;
  providerName?: string;
}
export interface OnboardingResult {
  id: 'codex' | 'claude-code';
  status: 'enabled' | 'restart' | 'approval' | 'error';
  detail?: string;
}
