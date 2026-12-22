import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { delimiter, isAbsolute, join } from 'node:path';
import { cliLogin } from './provider-auth.js';
import type { LoginIssue } from '../shared/provider-auth.js';
import { listNativeModels } from './native-agent.js';
import type { NativeCatalogContext } from './native-agent.js';
import type { OnboardingEntry, OnboardingResult } from '../shared/onboarding-types.js';

const entries = [
  { id: 'codex', name: 'Codex', command: 'codex', bundle: '@deepseek-ai/dsh-subagent-codex', provider: 'openai-codex' },
  { id: 'claude-code', name: 'Claude Code', command: 'claude', bundle: '@deepseek-ai/dsh-subagent-claude-code', provider: 'anthropic' },
] as const;

type Entry = typeof entries[number];
type Bundle = {
  name: string;
  official: boolean;
  version?: string;
  enabled: boolean;
  availability: 'missing' | 'profile' | 'installation';
  installTarget?: { spec: string; version: string };
  error?: { code: string };
};
type Change = { application: string; error?: { code: string }; pendingBuilds?: string[] };

export interface OnboardingPluginManager {
  listBundles(options?: { names: string[] }): Promise<Bundle[]>;
  setBundleEnabled(name: string, enabled: boolean): Promise<Change>;
  installBundle(spec: string, options: {
    enabled: true;
    saveExact: true;
    expected: { name: string; version: string };
  }): Promise<Change>;
}

interface OnboardingOptions {
  manager(): OnboardingPluginManager | undefined;
  llm: NonNullable<NativeCatalogContext['llm']>;
  commandExists?(name: string): Promise<boolean>;
  providerIssue(provider: string): Promise<LoginIssue | undefined>;
}

async function localCommandExists(command: string): Promise<boolean> {
  const windows = process.platform === 'win32';
  const suffixes = windows ? ['.exe', '.cmd', '.bat', '.com'] : [''];
  const paths = (process.env.PATH ?? '').split(delimiter).map((path) => path.replace(/^"|"$/g, ''))
    .filter((path) => isAbsolute(path));
  for (const path of paths) {
    for (const suffix of suffixes) {
      try {
        await access(join(path, command + suffix), windows ? constants.R_OK : constants.X_OK);
        return true;
      } catch { /* Keep checking PATH. */ }
    }
  }
  return false;
}

function entryState(bundle: Bundle | undefined): OnboardingEntry['plugin'] {
  if (!bundle?.official) return 'unavailable';
  if (bundle.error) return 'error';
  if (bundle.availability === 'missing') return bundle.installTarget ? 'missing' : 'unavailable';
  return bundle.enabled ? 'enabled' : 'disabled';
}

export function createOnboarding(options: OnboardingOptions) {
  let change: Promise<OnboardingResult[]> | undefined;

  async function inspect(signal: AbortSignal): Promise<OnboardingEntry[]> {
    const manager = options.manager();
    const [bundles, commands] = await Promise.all([
      manager?.listBundles() ?? [],
      Promise.all(entries.map((entry) => (options.commandExists ?? localCommandExists)(entry.command))),
    ]);
    const providers = options.llm.listProviders();
    const byName = new Map(bundles.map(bundle => [bundle.name, bundle]));
    return Promise.all(entries.map(async ({ id, name, bundle, provider, command }, index) => ({
      id, name, bundle, provider,
      cli: commands[index],
      cliLogin: commands[index] ? await cliLogin(command, signal) : undefined,
      providerIssue: await options.providerIssue(provider),
      plugin: entryState(byName.get(bundle)),
      installedVersion: byName.get(bundle)?.version,
      targetVersion: byName.get(bundle)?.installTarget?.version,
      providerName: providers.find((item) => item.id === provider)?.name,
    })));
  }

  async function install(selected: Entry[], signal: AbortSignal): Promise<OnboardingResult[]> {
    const manager = options.manager();
    if (!manager) throw new Error('当前 DSH 未提供插件管理服务');
    const results: OnboardingResult[] = [];
    for (const entry of selected) {
      signal.throwIfAborted();
      try {
        const bundle = (await manager.listBundles()).find(({ name }) => name === entry.bundle);
        signal.throwIfAborted();
        const state = entryState(bundle);
        if (state === 'enabled') {
          results.push({ id: entry.id, status: 'enabled' });
          continue;
        }
        const target = bundle?.installTarget;
        let result;
        if (state === 'missing' && target) {
          result = await manager.installBundle(target.spec, {
            enabled: true, saveExact: true, expected: { name: entry.bundle, version: target.version },
          });
        } else if (state === 'disabled') {
          result = await manager.setBundleEnabled(entry.bundle, true);
        } else {
          results.push({ id: entry.id, status: 'error', detail: bundle?.error?.code ?? '官方插件安装目标不可用' });
          continue;
        }
        const status = result.pendingBuilds?.length ? 'approval' : result.application === 'applied' ? 'enabled'
          : result.application === 'restart-required' ? 'restart' : 'error';
        results.push({ id: entry.id, status, detail: result.error?.code });
      } catch (error) {
        signal.throwIfAborted();
        results.push({ id: entry.id, status: 'error', detail: error instanceof Error ? error.message : '安装失败' });
      }
    }
    return results;
  }

  async function dispatch(action: unknown, raw: unknown, signal: AbortSignal) {
    signal.throwIfAborted();
    if (action === 'needsSetup') {
      const bundles = await options.manager()?.listBundles({ names: entries.map(entry => entry.bundle) });
      return entries.some(({ bundle }) => {
        const state = entryState(bundles?.find(item => item.name === bundle));
        return state === 'missing' || state === 'disabled' || state === 'error';
      });
    }
    if (action === 'inspect') return inspect(signal);
    if (action === 'providerStatus' && raw && typeof raw === 'object' && 'provider' in raw && typeof raw.provider === 'string') {
      return { issue: await options.providerIssue(raw.provider) };
    }
    if (!raw || typeof raw !== 'object') throw new Error('引导操作缺少参数');
    if (action === 'models' && 'provider' in raw) {
      const selected = entries.find((entry) => entry.provider === raw.provider);
      if (!selected || !options.llm.listProviders().some(({ id }) => id === selected.provider)) {
        throw new Error('请先在 DSH 模型设置中配置该提供商');
      }
      return listNativeModels(options.llm, selected.provider, signal);
    }
    if (action === 'install' && 'confirmed' in raw && raw.confirmed === true && 'ids' in raw && Array.isArray(raw.ids)) {
      const ids: unknown[] = raw.ids;
      const selected = entries.filter((entry) => ids.includes(entry.id));
      if (!selected.length || selected.length !== new Set(ids).size) throw new Error('请选择官方子智能体插件');
      if (change) throw new Error('官方插件正在安装');
      change = install(selected, signal).finally(() => { change = undefined; });
      return change;
    }
    throw new Error('未知的首次引导操作');
  }

  return { dispatch };
}
