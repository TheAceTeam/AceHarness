import { useEffect, useState } from 'react';
import type { ComponentType, ReactNode } from 'react';
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives';
import type { OnboardingEntry, OnboardingResult } from './onboarding.js';
import type { Model } from './types.js';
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

const pluginLabels: Record<OnboardingEntry['plugin'], string> = {
  enabled: '已启用', disabled: '已安装，待启用', missing: '待安装',
  unavailable: '当前宿主未提供', error: '需在 DSH 插件页查看',
};
const outcomes: Record<OnboardingResult['status'], string> = {
  enabled: '已启用', restart: '已安装，重启 DSH 后生效',
  approval: '需要在 DSH 插件页批准依赖构建脚本', error: '操作未完成',
};

async function request<T>(action: string, input?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch('/aceflow/onboarding', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, input }), signal,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '读取首次引导失败');
  return result;
}

function isAcknowledged(): boolean {
  try { return localStorage.getItem(acknowledgementKey) === '1'; }
  catch { return false; }
}

function OnboardingStep({ complete, openSection, explicit, openBundle }: StepProps & {
  openBundle?(name: string): boolean;
}): ReactNode {
  const [acknowledged] = useState(() => !explicit && isAcknowledged());
  const [entries, setEntries] = useState<OnboardingEntry[]>();
  const [selected, setSelected] = useState<OnboardingEntry['id'][]>([]);
  const [results, setResults] = useState<OnboardingResult[]>([]);
  const [catalogs, setCatalogs] = useState<Record<string, Model[]>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => { if (acknowledged) complete(); }, [acknowledged, complete]);
  useEffect(() => {
    if (acknowledged) return;
    const controller = new AbortController();
    void request<OnboardingEntry[]>('inspect', undefined, controller.signal).then((rows) => {
      if (controller.signal.aborted) return;
      setEntries(rows);
      setSelected(rows.filter((row) => row.cli && (row.plugin === 'missing' || row.plugin === 'disabled'))
        .map((row) => row.id));
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : '检测失败');
    });
    return () => controller.abort();
  }, [acknowledged, revision]);
  if (acknowledged) return null;

  function finish() {
    if (busy) return;
    try { localStorage.setItem(acknowledgementKey, '1'); } catch { /* The native coordinator holds the current acknowledgment. */ }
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
      setError(failure instanceof Error ? failure.message : '安装失败');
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
      setError(failure instanceof Error ? failure.message : '读取模型目录失败');
    } finally {
      setCatalogLoading('');
    }
  }

  return <Modal open title="设置 AceFlow" onClose={finish}>
    <style>{css}</style>
    <div className="af-onboarding">
      <p>检测本机 Codex 和 Claude Code，选择要启用的 DSH 官方子智能体。主对话和工作流节点的模型从 DSH 模型设置读取。</p>
      {!entries && !error && <p role="status">正在检测本机工具与 DSH 插件…</p>}
      {entries?.map((row) => {
        const outcome = results.find(({ id }) => id === row.id);
        const selectable = row.plugin === 'missing' || row.plugin === 'disabled';
        const list = catalogs[row.provider];
        return <section key={row.id} className="af-onboarding-engine" aria-label={row.name}>
          <header><h3>{row.name}</h3><span>{row.cli ? '已找到本机 CLI' : 'PATH 中未找到 CLI'}</span></header>
          <label>
            <input type="checkbox" checked={selected.includes(row.id)} disabled={!selectable || busy}
              onChange={(event) => setSelected((previous) => event.target.checked ? [...previous, row.id] : previous.filter((id) => id !== row.id))} />
            <span>DSH 官方子智能体 · {pluginLabels[row.plugin]}</span>
          </label>
          {outcome && <div role="status">{outcomes[outcome.status]}{outcome.detail && `（${outcome.detail}）`}</div>}
          {outcome && (outcome.status === 'approval' || outcome.status === 'error') &&
            <Button variant="toolbar" size="sm" onClick={() => {
              if (openBundle?.(row.bundle)) finish();
              else setError(`请在 DSH「插件」中打开 ${row.name} 子智能体`);
            }}>查看 DSH 插件详情</Button>}
          <div className="af-onboarding-provider">
            <span>模型提供商 · {row.providerName ?? (row.provider === 'openai-codex' ? 'OpenAI Codex' : 'Anthropic API')}</span>
            {row.providerName && <Button variant="toolbar" size="sm" disabled={!!catalogLoading}
              onClick={() => void models(row.provider)}>{catalogLoading === row.provider ? '读取中…' : '查看模型'}</Button>}
          </div>
          <small>{row.provider === 'openai-codex' ? '在 DSH 模型设置中登录 ChatGPT。' : '使用 DSH 已配置的 Anthropic API 凭据。'}</small>
          {list && (list.length ? <ul className="af-onboarding-models">{list.map((model) => <li key={model.id}>
            <span>{model.name}</span><small>{model.efforts?.map(({ name }) => name).join(' / ') || '模型默认'}</small>
          </li>)}</ul> : <small>当前 DSH 未返回可用模型。</small>)}
        </section>;
      })}
      {error && <p className="af-onboarding-error" role="alert">{error}</p>}
      <footer>
        <Button variant="toolbar" onClick={finish} disabled={busy}>{results.length ? '完成' : '稍后设置'}</Button>
        <Button variant="outline" disabled={busy} onClick={() => {
          finish();
          openSection('models');
        }}>打开 DSH 模型设置</Button>
        <Button variant="primary" disabled={busy || !selected.length} onClick={() => void install()}>
          {busy ? '正在安装…' : '安装并启用所选插件'}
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
  }, Step));
}
