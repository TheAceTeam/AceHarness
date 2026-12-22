import { CodexLogin } from '../composer/codex-login.js';
import type { ComponentType } from 'react';
import { loginFailureCodes, providerLoginIssue } from '../../shared/provider-auth.js';
import { localized, translate } from '../locale.js';

type ErrorRow = {
  node: { data: { code?: string; message: string } };
  t(key: string): string;
};

const nativeMessages: Readonly<Record<string, string>> = {
  ACCOUNT_SIGNED_OUT: 'message.failure.accountSignedOut',
  ACCOUNT_SIGN_IN_REQUIRED: 'message.failure.accountSignInRequired',
  INTERRUPTED: 'message.failure.interrupted',
  AUTH: 'message.failure.auth',
  QUOTA: 'message.failure.quota',
  ACCOUNT_QUOTA: 'message.failure.quota',
};

function TurnError({ node, t }: ErrorRow) {
  const { code, message } = node.data;
  const missingProvider = code === 'PI_AI_ERROR' ? /^Provider is not configured: ([\w-]+)$/u.exec(message)?.[1] : undefined;
  const loginIssue = code === loginFailureCodes.codexMissing ? 'codexMissing'
    : code === loginFailureCodes.anthropicMissing ? 'anthropicMissing'
      : missingProvider ? providerLoginIssue(missingProvider) : undefined;
  const nativeKey = code && Object.hasOwn(nativeMessages, code) ? nativeMessages[code] : undefined;
  const stopped = code === 'ACCOUNT_SIGNED_OUT' || code === 'INTERRUPTED';
  return <div className="af-turn-error" role="status">
    <span className="af-turn-error-dot" aria-hidden="true" />
    <span>
      <strong>{t(stopped ? 'message.taskStopped' : 'message.turnError')}</strong>{' '}
      {loginIssue ? translate(`auth.${loginIssue}`) : nativeKey ? t(nativeKey) : message}
    </span>
    {loginIssue === 'codexMissing' && <CodexLogin />}
    {code && !loginIssue && code !== 'INTERRUPTED' && <code>{code}</code>}
  </div>;
}

export function registerProviderAuthErrors(slots: {
  inject(name: string, register: () => unknown): unknown;
  register<Props>(slot: Record<string, unknown>, component: ComponentType<Props>): unknown;
}) {
  slots.inject('conversation.chat.node', () => slots.register({
    name: 'conversation.chat.node', key: 'turn-error', priority: -5, locale: 'chat',
  }, localized(TurnError)));
}
