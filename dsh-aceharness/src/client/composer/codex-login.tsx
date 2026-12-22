import { useEffect, useState } from 'react';
import { Button } from '@deepseek-ai/dsh-client-ui-primitives';
import { translate } from '../locale.js';

type Result = { status: 'pending' | 'busy' | 'authorized' | 'failed'; id?: string; url?: string };

async function request(action: string, id?: string): Promise<Result> {
  try {
    const response = await fetch('/aceflow/codex-login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, input: { id } }),
    });
    if (response.ok) return await response.json();
  } catch { /* Report only the localized failure, without OAuth details. */ }
  return { status: 'failed' };
}

export function CodexLogin({ onSuccess }: { onSuccess?: () => void }) {
  const [result, setResult] = useState<Result>();
  const pending = result?.status === 'pending';
  useEffect(() => {
    if (!pending) return;
    let disposed = false;
    let id: string | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let opened = false;
    async function poll() {
      const next = await request(id ? 'poll' : 'start', id);
      id ??= next.id;
      if (disposed) {
        if (id && next.status === 'pending') void request('cancel', id);
        return;
      }
      setResult(next);
      if (next.status === 'authorized') {
        id = undefined;
        onSuccess?.();
      } else if (next.status === 'pending') {
        if (next.url && !opened) {
          opened = true;
          window.open(next.url, '_blank', 'noopener,noreferrer');
        }
        timer = setTimeout(poll, opened ? 1000 : 400);
      }
    }
    void poll();
    return () => {
      disposed = true;
      clearTimeout(timer);
      if (id) void request('cancel', id);
    };
  }, [pending]);
  return <span className="af-codex-login" role="status">
    {result && <span>{translate(`auth.${result.status}`)}</span>}
    {pending && result.url && <a href={result.url} target="_blank" rel="noopener noreferrer">{translate('auth.reopen')}</a>}
    {result?.status !== 'authorized' && <Button type="button" variant="toolbar" size="sm"
      onClick={() => setResult(pending ? undefined : { status: 'pending' })}>
      {translate(pending ? 'common.cancel' : 'auth.signIn')}
    </Button>}
  </span>;
}
