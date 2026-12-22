import { CodexLogin } from '../composer/codex-login.js';
import { effortName, localized, translate, type CopyKey } from '../locale.js';
import { useEffect, useState } from 'react';
import type { ComponentType, ReactNode } from 'react';
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import type { OnboardingEntry, OnboardingResult } from '../../shared/onboarding-types.js';
import type { Model } from '../../shared/types.js';
import css from './onboarding.css';

const stepId = 'aceflow-setup';
const acknowledgementKey = 'aceflow:onboarding:v1';

interface StepProps {
  complete(): void;
  openSection(id: string): void;
  explicit?: boolean;
}

interface OnboardingContext {
  get?(key: 'pluginNavigation'): { openBundle(packageName: string): void } | undefined;
  slots: {
    inject(name: string, callback: () => unknown): unknown;
    register<Props>(slot: Record<string, unknown>, component: ComponentType<Props>): unknown;
  };
}

const pluginLabels: Record<OnboardingEntry['plugin'], CopyKey> = {
  enabled: 'setup.enabled', disabled: 'setup.disabled', missing: 'setup.missing',
  unavailable: 'setup.unavailable', error: 'setup.pluginError',
};
const outcomes: Record<OnboardingResult['status'], CopyKey> = {
  enabled: 'setup.enabled', restart: 'setup.restart',
  approval: 'setup.approval', error: 'setup.incomplete',
};

async function request<T>(action: string, input?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/aceflow/onboarding', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, input }), signal,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || translate('setup.loadError'));
  return result;
}

// Desktop keeps localStorage across plugin removals and upgrades. A deferral
// applies only to this renderer lifetime, even if an older build wrote v1.
const desktop = 'dshDesktop' in globalThis;
let deferred = false;

function isAcknowledged(): boolean {
  if (desktop) return deferred;
  try { return localStorage.getItem(acknowledgementKey) === '1'; }
  catch { return false; }
}

function OnboardingStep({ complete, openSection, explicit, openBundle }: StepProps & {
  openBundle?(name: string): boolean;
}): ReactNode {
  const [mode, setMode] = useState(() => explicit ? 'show' : isAcknowledged() ? 'skip' : desktop ? 'check' : 'show');
  const [entries, setEntries] = useState<OnboardingEntry[]>();
  const [selected, setSelected] = useState<OnboardingEntry['id'][]>([]);
  const [results, setResults] = useState<OnboardingResult[]>([]);
  const [catalogs, setCatalogs] = useState<Record<string, Model[]>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => { if (mode === 'skip') complete(); }, [mode, complete]);
  useEffect(() => {
    if (mode !== 'check') return;
    const controller = new AbortController();
    void request<boolean>('needsSetup', undefined, controller.signal).then((needed) => {
      if (controller.signal.aborted) return;
      if (!needed) deferred = true;
      setMode(needed ? 'show' : 'skip');
    }).catch(() => {
      if (!controller.signal.aborted) setMode('show');
    });
    return () => controller.abort();
  }, [mode]);
  useEffect(() => {
    if (mode !== 'show') return;
    const controller = new AbortController();
    void request<OnboardingEntry[]>('inspect', undefined, controller.signal).then((rows) => {
      if (controller.signal.aborted) return;
      setEntries(rows);
      setSelected(rows.filter((row) => row.cli && (row.plugin === 'missing' || row.plugin === 'disabled'))
        .map((row) => row.id));
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : translate('setup.detectError'));
    });
    return () => controller.abort();
  }, [mode, revision]);
  if (mode !== 'show') return null;

  function finish() {
    if (busy) return;
    if (desktop) {
      deferred = true;
    } else {
      try { localStorage.setItem(acknowledgementKey, '1'); } catch { /* Storage may be unavailable. */ }
    }
    complete();
  }

  async function install() {
    setBusy(true);
    setError('');
    setResults([]);
    try {
      setResults(await request<OnboardingResult[]>('install', { ids: selected, confirmed: true }));
      setRevision((value) => value + 1);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : translate('setup.installError'));
    } finally {
      setBusy(false);
    }
  }

  async function models(provider: string) {
    setCatalogLoading(provider);
    setError('');
    try {
      const rows = await request<Model[]>('models', { provider });
      setCatalogs((previous) => ({ ...previous, [provider]: rows }));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : translate('model.catalogError'));
    } finally {
      setCatalogLoading('');
    }
  }

  return <Modal open title={translate('setup.title')} closeLabel={translate('setup.close')} onClose={finish}
    className="af-onboarding-dialog" contentClassName="af-onboarding-dialog-content">
    <style>{css}</style>
    <div className="af-onboarding">
      <p>{translate('setup.description')}</p>
      {!entries && !error && <p role="status">{translate('setup.detecting')}</p>}
      {entries?.map((row) => {
        const outcome = results.find(({ id }) => id === row.id);
        const selectable = row.plugin === 'missing' || row.plugin === 'disabled';
        const list = catalogs[row.provider];
        const version = row.plugin === 'missing' ? row.targetVersion : row.installedVersion;
        return <section key={row.id} className="af-onboarding-engine" aria-label={row.name}>
          <header><h3>{row.name}</h3><span>{row.cli ? translate('setup.cliFound') : translate('setup.cliMissing')}</span></header>
          <label>
            <input type="checkbox" checked={selected.includes(row.id)} disabled={!selectable || busy}
              onChange={(event) => setSelected((previous) => event.target.checked ? [...previous, row.id] : previous.filter((id) => id !== row.id))} />
            <span>{translate('setup.officialAgent')} {translate(pluginLabels[row.plugin])}{version && ` · v${version}`}</span>
          </label>
          {outcome && <div role="status">{translate(outcomes[outcome.status])}{outcome.detail && `（${outcome.detail}）`}</div>}
          {outcome && (outcome.status === 'approval' || outcome.status === 'error') &&
            <Button variant="toolbar" size="sm" onClick={() => {
              if (openBundle?.(row.bundle)) finish();
              else setError(translate('setup.openAgentError', { p0: row.name }));
            }}>{translate('setup.pluginDetails')}</Button>}
          <div className="af-onboarding-provider">
            <span>{translate('setup.modelProvider')} {row.providerName ?? (row.provider === 'openai-codex' ? 'OpenAI Codex' : 'Anthropic API')}</span>
            {row.providerName && <Button variant="toolbar" size="sm" disabled={!!catalogLoading}
              onClick={() => void models(row.provider)}>{catalogLoading === row.provider ? translate('common.loading') : translate('setup.viewModels')}</Button>}
          </div>
          {row.cliLogin === 'missing' && <small role="status">{translate('auth.cliMissing', { p0: row.id === 'codex' ? 'codex login' : 'claude auth login' })}</small>}
          {row.providerIssue && <small role="status">{translate(`auth.${row.providerIssue}`)}</small>}
          {row.providerIssue === 'codexMissing' && <CodexLogin onSuccess={() => setRevision(value => value + 1)} />}
          {!row.providerIssue && row.provider !== 'openai-codex' && <small>{translate('setup.claudeHint')}</small>}
          {list && (list.length ? <ul className="af-onboarding-models">{list.map((model) => <li key={model.id}>
            <span>{model.name}</span><small>{model.efforts?.map(({ id, name }) => effortName(id, name)).join(' / ') || translate('model.providerDefault')}</small>
          </li>)}</ul> : <small>{translate('setup.noModels')}</small>)}
        </section>;
      })}
      {error && <p className="af-onboarding-error" role="alert">{error}</p>}
      <footer>
        <Button variant="toolbar" onClick={finish} disabled={busy}>{results.length ? translate('common.done') : translate('setup.later')}</Button>
        <Button variant="outline" disabled={busy} onClick={() => {
          finish();
          openSection('models');
        }}>{translate('setup.openModels')}</Button>
        <Button variant="primary" disabled={busy || !selected.length} onClick={() => void install()}>
          {busy ? translate('setup.installing') : translate('setup.install')}
        </Button>
      </footer>
    </div>
  </Modal>;
}

export function registerOnboarding(ctx: OnboardingContext): void {
  function Step(props: StepProps) {
    return <OnboardingStep {...props} openBundle={(name) => {
      const navigation = ctx.get?.('pluginNavigation');
      navigation?.openBundle(name);
      return navigation !== undefined;
    }} />;
  }
  ctx.slots.inject('settings.onboarding', () => ctx.slots.register({
    name: 'settings.onboarding', id: stepId, order: 20,
  }, localized(Step)));
}
