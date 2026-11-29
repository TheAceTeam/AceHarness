import { createHash } from 'node:crypto';
import path from 'node:path';
import { parse } from 'yaml';
import type { AgentMarketplaceEntry, AgentMarketplaceManifest, MarketplaceAgent, MarketplaceSourceConfig } from '@/types/marketplace';

const DEFAULT_REF = 'main';
const DEFAULT_MANIFEST = 'aceharness-market.yaml';

function assertSafePath(value: string, label: string): string {
  const normalized = value.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('\0') || normalized.split('/').some((part) => part === '..' || part === '.')) {
    throw new Error(`${label} 路径无效。`);
  }
  return normalized;
}

function sourceFileUrl(source: MarketplaceSourceConfig, filePath: string): string {
  const ref = encodeURIComponent(source.ref || DEFAULT_REF).replace(/%2F/g, '/');
  const safePath = assertSafePath(filePath, '仓库文件');
  const parsed = new URL(source.url);
  if (parsed.hostname === 'github.com') {
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length < 2) throw new Error('GitHub 仓库地址无效。');
    return `https://raw.githubusercontent.com/${segments[0]}/${segments[1]}/${ref}/${safePath}`;
  }
  return `${source.url.replace(/\/+$/, '')}/raw/${ref}/${safePath}`;
}

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000), redirect: 'error' });
  if (!response.ok) throw new Error(`仓库文件下载失败：${response.status}`);
  return response.text();
}

function normalizeEntry(value: unknown, index: number): AgentMarketplaceEntry {
  if (!value || typeof value !== 'object') throw new Error(`Agent manifest 第 ${index + 1} 项无效。`);
  const entry = value as Record<string, unknown>;
  const id = typeof entry.id === 'string' ? entry.id.trim() : '';
  const filePath = typeof entry.path === 'string' ? entry.path.trim() : '';
  const version = typeof entry.version === 'string' ? entry.version.trim() : '';
  if (!/^[a-z0-9][a-z0-9._-]{0,127}$/i.test(id)) throw new Error(`Agent manifest id 无效：${id}`);
  if (!filePath || !version) throw new Error(`Agent manifest 缺少 path 或 version：${id}`);
  return {
    id,
    path: assertSafePath(filePath, `Agent ${id}`),
    version,
    description: typeof entry.description === 'string' ? entry.description : undefined,
    tags: Array.isArray(entry.tags) ? entry.tags.filter((tag): tag is string => typeof tag === 'string').map((tag) => tag.trim()).filter(Boolean) : [],
    skills: Array.isArray(entry.skills) ? entry.skills.filter((skill): skill is string => typeof skill === 'string').map((skill) => skill.trim()).filter(Boolean) : [],
  };
}

export async function fetchAgentMarketplaceManifest(source: MarketplaceSourceConfig): Promise<{ manifest: AgentMarketplaceManifest; manifestText: string; manifestHash: string }> {
  if (source.protocol !== 'git-repo') throw new Error('当前来源不是 Agent 代码仓库。');
  const manifestText = await fetchText(sourceFileUrl(source, source.manifestPath || DEFAULT_MANIFEST));
  let parsed: any;
  try {
    parsed = parse(manifestText);
  } catch {
    throw new Error('Agent manifest YAML 解析失败。');
  }
  if (!parsed || parsed.kind !== 'agent-market' || parsed.schemaVersion !== 1 || typeof parsed.name !== 'string' || typeof parsed.version !== 'string' || !Array.isArray(parsed.agents)) {
    throw new Error('Agent manifest schema 无效。');
  }
  const ids = new Set<string>();
  const agents = parsed.agents.map((entry: unknown, index: number) => {
    const normalized = normalizeEntry(entry, index);
    if (ids.has(normalized.id)) throw new Error(`Agent manifest id 重复：${normalized.id}`);
    ids.add(normalized.id);
    return normalized;
  });
  const manifest: AgentMarketplaceManifest = { kind: 'agent-market', schemaVersion: 1, name: parsed.name.trim(), version: parsed.version.trim(), description: typeof parsed.description === 'string' ? parsed.description : undefined, agents };
  return { manifest, manifestText, manifestHash: createHash('sha256').update(manifestText).digest('hex') };
}

export async function searchAgentMarketplaceSource(source: MarketplaceSourceConfig, pageNum = 1, pageSize = 20, keyword = ''): Promise<{ agents: MarketplaceAgent[]; total: number }> {
  const { manifest } = await fetchAgentMarketplaceManifest(source);
  const normalizedKeyword = keyword.trim().toLowerCase();
  const filtered = manifest.agents.filter((entry) => !normalizedKeyword || [entry.id, entry.description, ...(entry.tags || [])].filter(Boolean).join(' ').toLowerCase().includes(normalizedKeyword));
  const start = (pageNum - 1) * pageSize;
  return {
    total: filtered.length,
    agents: filtered.slice(start, start + pageSize).map((entry) => ({ source: source.id, id: `${source.id}:${entry.id}`, name: entry.id, version: entry.version, description: entry.description, tags: entry.tags || [], skills: entry.skills || [], path: entry.path })),
  };
}

export async function fetchAgentMarketplaceFile(source: MarketplaceSourceConfig, entry: AgentMarketplaceEntry): Promise<{ content: string; url: string }> {
  const url = sourceFileUrl(source, entry.path);
  return { content: await fetchText(url), url };
}

export function normalizeAgentRepositoryPath(value: string): string {
  return assertSafePath(value, '仓库文件');
}

export function agentRepositoryFileUrl(source: MarketplaceSourceConfig, filePath: string): string {
  return sourceFileUrl(source, path.posix.normalize(filePath));
}
