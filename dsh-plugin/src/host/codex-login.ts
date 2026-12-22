import { randomUUID } from 'node:crypto';

export interface Authorization {
  begin(request: {
    key: string; method: string; signal: AbortSignal;
    interaction: {
      notify(notice: { url?: string }): void;
      prompt(prompt: { kind: string; options?: { id: string }[]; signal?: AbortSignal }): Promise<string>;
    };
  }): Promise<{ status: string }>;
}

interface Attempt {
  id: string;
  controller: AbortController;
  status: 'pending' | 'authorized' | 'failed';
  url?: string;
}

// DSH owns the PKCE verifier, localhost callback and credential store.
export function createCodexLogin(issue: (provider: string) => Promise<unknown>) {
  let service: Authorization | undefined;
  let current: Attempt | undefined;
  let timer: ReturnType<typeof setTimeout>;
  function reset() {
    clearTimeout(timer);
    current?.controller.abort();
    current = undefined;
  }
  async function run(auth: Authorization, attempt: Attempt) {
    const { signal } = attempt.controller;
    try {
      const result = await auth.begin({
        key: 'llm-pi-ai/openai-codex', method: 'oauth', signal,
        interaction: {
          notify({ url }) {
            if (!url) return;
            const link = new URL(url);
            if (link.origin === 'https://auth.openai.com' && link.pathname === '/oauth/authorize') attempt.url = link.href;
            else attempt.controller.abort();
          },
          async prompt(prompt) {
            if (prompt.kind === 'select' && prompt.options?.some(option => option.id === 'browser')) return 'browser';
            if (prompt.kind !== 'text') throw new Error('Unsupported prompt');
            // Only accept the native loopback callback, never collect tokens in the UI.
            const stop = prompt.signal ? AbortSignal.any([signal, prompt.signal]) : signal;
            stop.throwIfAborted();
            return new Promise<string>((_, reject) => {
              stop.addEventListener('abort', () => reject(stop.reason), { once: true });
            });
          },
        },
      });
      attempt.status = result.status === 'authorized' && !await issue('openai-codex') ? 'authorized' : 'failed';
    } catch {
      attempt.status = 'failed';
    } finally {
      delete attempt.url;
    }
  }
  return {
    bind(auth: Authorization) {
      service = auth;
      return () => { reset(); service = undefined; };
    },
    async dispatch(action: unknown, input: unknown) {
      if (action === 'start') {
        if (!service) return { status: 'failed' };
        if (current?.status === 'pending') return { status: 'busy' };
        reset();
        current = { id: randomUUID(), controller: new AbortController(), status: 'pending' };
        timer = setTimeout(reset, 300_000);
        void run(service, current);
      } else if (!current || current.id !== (input as { id?: string } | null)?.id) {
        return { status: 'failed' };
      } else if (action === 'cancel') {
        reset();
        return { status: 'cancelled' };
      } else if (action !== 'poll') return { status: 'failed' };
      const { id, status, url } = current;
      return { id, status, url };
    },
  };
}
