import { execFile } from 'node:child_process';
import { loginFailureCodes, providerLoginIssue, type LoginIssue } from '../shared/provider-auth.js';

export type CliLogin = 'ready' | 'missing' | 'unknown';

type Failure = { code: string; message: string; status?: number };
export type ModelStreamChunk = { type: string; reason?: { kind: string; failure?: Failure } };

export interface CredentialStatus {
  describeRecord(key: string): Promise<{ configured: boolean; kind?: string }>;
  describe(ref: string): Promise<{ configured: boolean }>;
}
export interface AuthSettings {
  describe(options: { redactSecrets: true }): { ns: string; value: unknown }[];
}

const messages: Record<LoginIssue, string> = {
  codexMissing: 'Sign in to ChatGPT for OpenAI Codex in DSH Settings → Models.',
  anthropicMissing: 'Configure Anthropic credentials in DSH Settings → Models.',
};

export function createProviderAuth(services: {
  credentials(): CredentialStatus | undefined;
  settings(): AuthSettings | undefined;
}) {
  async function issue(provider: string): Promise<LoginIssue | undefined> {
    const missing = providerLoginIssue(provider);
    if (!missing) return;
    const credentials = services.credentials();
    if (!credentials) return;
    const config = services.settings()?.describe({ redactSecrets: true }).find(({ ns }) => ns === 'llm-pi-ai')?.value as
      { providers?: Record<string, { apiKeyEnv?: string; baseURL?: string }> } | undefined;
    const profile = config?.providers?.[provider];
    if (profile?.apiKeyEnv) return (await credentials.describe(profile.apiKeyEnv)).configured ? undefined : missing;
    if ((await credentials.describeRecord('llm-pi-ai/' + provider)).configured) return;
    if (provider === 'anthropic') {
      if (profile?.baseURL && profile.baseURL !== 'https://api.anthropic.com') return;
      const refs = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_OAUTH_TOKEN', 'ANTHROPIC_FEDERATION_RULE_ID', 'ANTHROPIC_SERVICE_ACCOUNT_ID'];
      if ((await Promise.all(refs.map(ref => credentials.describe(ref)))).some(({ configured }) => configured)) return;
    }
    return missing;
  }

  async function inspect(provider: string) {
    try { return await issue(provider); } catch { return undefined; }
  }

  return {
    issue: inspect,
    async check(provider: string) {
      const missing = await inspect(provider);
      if (missing) throw new Error(messages[missing]);
    },
    async *stream(provider: string, signal: AbortSignal | undefined, next: () => AsyncIterable<ModelStreamChunk>) {
      const login = providerLoginIssue(provider);
      for await (const chunk of next()) {
        const failure = chunk.type === 'finish' && chunk.reason?.kind === 'error' ? chunk.reason.failure : undefined;
        if (login && !signal?.aborted && failure && (failure.status === 401 || failure.code === 'AUTH'
          || failure.code === 'MISSING_CREDENTIAL' || failure.code === 'INVALID_CREDENTIAL'
          || failure.message === `Provider is not configured: ${provider}`)) {
          yield { ...chunk, reason: { kind: 'error', failure: {
            code: loginFailureCodes[login], message: messages[login],
            ...(failure.status === undefined ? {} : { status: failure.status }),
          } } };
          continue;
        }
        yield chunk;
      }
    },
  };
}

export function cliLogin(command: 'codex' | 'claude', signal: AbortSignal): Promise<CliLogin> {
  if (process.platform === 'win32') return Promise.resolve('unknown');
  const args = command === 'codex' ? ['login', 'status'] : ['auth', 'status', '--json'];
  return new Promise(resolve => {
    execFile(command, args, { timeout: 3000, maxBuffer: 32768, signal }, (error, stdout, stderr) => {
      if (command === 'claude') {
        try {
          const { loggedIn } = JSON.parse(stdout);
          if (typeof loggedIn === 'boolean') { resolve(loggedIn ? 'ready' : 'missing'); return; }
        } catch { /* CLI version has no structured status. */ }
      } else {
        if (/not logged in/i.test(stdout + stderr)) { resolve('missing'); return; }
        if (!error) { resolve('ready'); return; }
      }
      resolve('unknown');
    });
  });
}

export function authToolIssue(name: string, signal: AbortSignal): Promise<string | undefined> | undefined {
  if (name === 'subagent_codex') {
    return cliLogin('codex', signal).then(status => status === 'missing' ? 'Codex CLI is signed out. Run codex login in a terminal and retry.' : undefined);
  }
  if (name === 'subagent_claude_code') {
    return cliLogin('claude', signal).then(status => status === 'missing' ? 'Claude Code is signed out. Run claude auth login in a terminal and retry.' : undefined);
  }
}
