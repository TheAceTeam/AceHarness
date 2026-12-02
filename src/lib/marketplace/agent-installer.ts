import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { parse, stringify } from 'yaml';
import { getRuntimeAgentsDirPath } from '@/lib/run/runtime-configs';
import { formatValidationIssuesForResponse, validateAgentDraft } from '@/lib/core/creator-validation';
import { fetchAgentMarketplaceFile, fetchAgentMarketplaceManifest } from '@/lib/marketplace/agent-repository';
import type { MarketplaceSourceConfig } from '@/types/marketplace';

export type AgentInstallResult = {
  name: string;
  version: string;
  path: string;
  provenancePath: string;
  replaced: boolean;
  provenance: {
    sourceId: string;
    sourceUrl: string;
    ref: string;
    commitHash?: string;
    manifestHash: string;
    contentHash: string;
    version: string;
    installedAt: string;
  };
};

export type AgentMarketplacePreview = {
  name: string;
  version: string;
  status: 'not-installed' | 'up-to-date' | 'remote-updated' | 'local-modified';
  localPath: string;
  provenancePath: string;
  localVersion?: string;
  localModified: boolean;
  changedLines: number;
  contentHash: string;
};

function contentHash(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

async function readExisting(agentPath: string, provenancePath: string) {
  const content = await fs.readFile(agentPath, 'utf-8').catch(() => null);
  const provenance = await fs.readFile(provenancePath, 'utf-8').then((value) => JSON.parse(value)).catch(() => null);
  return { content, provenance };
}

function countChangedLines(left: string | null, right: string): number {
  if (left === null) return right.split(/\r?\n/).filter(Boolean).length;
  const a = left.split(/\r?\n/);
  const b = right.split(/\r?\n/);
  const max = Math.max(a.length, b.length);
  let changed = 0;
  for (let index = 0; index < max; index += 1) if (a[index] !== b[index]) changed += 1;
  return changed;
}

export async function previewAgentFromMarketplace(input: { source: MarketplaceSourceConfig; agentId: string }): Promise<AgentMarketplacePreview> {
  if (input.source.protocol !== 'git-repo') throw new Error('当前来源不是 Agent 代码仓库。');
  const { manifest, manifestHash } = await fetchAgentMarketplaceManifest(input.source);
  const entry = manifest.agents.find((candidate) => candidate.id === input.agentId);
  if (!entry) throw new Error(`找不到 Agent：${input.agentId}`);
  const file = await fetchAgentMarketplaceFile(input.source, entry);
  let parsed: unknown;
  try { parsed = parse(file.content); } catch { throw new Error(`Agent YAML 解析失败：${entry.path}`); }
  const validation = validateAgentDraft(parsed);
  if (!validation.ok || !validation.normalized) throw new Error(`Agent 校验失败：${formatValidationIssuesForResponse(validation)}`);
  const nextContent = stringify(validation.normalized);
  const agentsDir = await getRuntimeAgentsDirPath();
  const agentPath = path.join(agentsDir, `${validation.normalized.name}.yaml`);
  const provenancePath = path.join(agentsDir, `${validation.normalized.name}.marketplace.json`);
  const existing = await readExisting(agentPath, provenancePath);
  const localModified = Boolean(existing.content && (!existing.provenance || existing.provenance.contentHash !== contentHash(existing.content)));
  const remoteHash = contentHash(nextContent);
  const status = !existing.content
    ? 'not-installed'
    : localModified
      ? 'local-modified'
      : existing.provenance?.contentHash === remoteHash && existing.provenance?.manifestHash === manifestHash
        ? 'up-to-date'
        : 'remote-updated';
  return { name: validation.normalized.name, version: entry.version, status, localPath: agentPath, provenancePath, localVersion: existing.provenance?.version, localModified, changedLines: countChangedLines(existing.content, nextContent), contentHash: remoteHash };
}

export async function installAgentFromMarketplace(input: {
  source: MarketplaceSourceConfig;
  agentId: string;
  replace?: boolean;
}): Promise<AgentInstallResult> {
  if (input.source.protocol !== 'git-repo') throw new Error('当前来源不是 Agent 代码仓库。');
  const { manifest, manifestHash } = await fetchAgentMarketplaceManifest(input.source);
  const entry = manifest.agents.find((candidate) => candidate.id === input.agentId);
  if (!entry) throw new Error(`找不到 Agent：${input.agentId}`);
  const file = await fetchAgentMarketplaceFile(input.source, entry);
  let parsed: unknown;
  try {
    parsed = parse(file.content);
  } catch {
    throw new Error(`Agent YAML 解析失败：${entry.path}`);
  }
  const validation = validateAgentDraft(parsed);
  if (!validation.ok || !validation.normalized) {
    throw new Error(`Agent 校验失败：${formatValidationIssuesForResponse(validation)}`);
  }
  const normalized = validation.normalized;
  const agentsDir = await getRuntimeAgentsDirPath();
  await fs.mkdir(agentsDir, { recursive: true });
  const agentPath = path.join(agentsDir, `${normalized.name}.yaml`);
  const provenancePath = path.join(agentsDir, `${normalized.name}.marketplace.json`);
  const existing = await readExisting(agentPath, provenancePath);
  if (existing.content && !input.replace) {
    if (!existing.provenance || existing.provenance.contentHash !== contentHash(existing.content)) {
      const error = new Error(`本地 Agent 已修改，需要显式 replace：${normalized.name}`);
      Object.assign(error, { code: 'LOCAL_MODIFIED', name: normalized.name });
      throw error;
    }
    if (existing.provenance.contentHash === contentHash(stringify(normalized))) {
      return {
        name: normalized.name,
        version: entry.version,
        path: agentPath,
        provenancePath,
        replaced: false,
        provenance: existing.provenance,
      };
    }
  }

  const nextContent = stringify(normalized);
  const provenance = {
    sourceId: input.source.id,
    sourceUrl: input.source.url,
    ref: input.source.ref || 'main',
    manifestHash,
    contentHash: contentHash(nextContent),
    version: entry.version,
    installedAt: new Date().toISOString(),
  };
  const tempPrefix = path.join(agentsDir, `.marketplace-${randomUUID()}`);
  const tempAgent = `${tempPrefix}.yaml`;
  const tempProvenance = `${tempPrefix}.marketplace.json`;
  const backupAgent = `${tempPrefix}.backup.yaml`;
  const backupProvenance = `${tempPrefix}.backup.marketplace.json`;
  try {
    await fs.writeFile(tempAgent, nextContent, 'utf-8');
    await fs.writeFile(tempProvenance, JSON.stringify(provenance, null, 2) + '\n', 'utf-8');
    if (existing.content) {
      await fs.rename(agentPath, backupAgent);
      const historyDir = path.join(agentsDir, '.marketplace-history', normalized.name);
      await fs.mkdir(historyDir, { recursive: true });
      const historyKey = `${Date.now()}-${randomUUID()}`;
      await fs.copyFile(backupAgent, path.join(historyDir, `${historyKey}.yaml`));
      if (existing.provenance) await fs.writeFile(path.join(historyDir, `${historyKey}.marketplace.json`), JSON.stringify(existing.provenance, null, 2) + '\n', 'utf-8');
    }
    if (await fs.stat(provenancePath).catch(() => null)) await fs.rename(provenancePath, backupProvenance);
    await fs.rename(tempAgent, agentPath);
    await fs.rename(tempProvenance, provenancePath);
    await fs.rm(backupAgent, { force: true });
    await fs.rm(backupProvenance, { force: true });
  } catch (error) {
    await fs.rm(agentPath, { force: true }).catch(() => {});
    await fs.rm(provenancePath, { force: true }).catch(() => {});
    await fs.rename(backupAgent, agentPath).catch(() => {});
    await fs.rename(backupProvenance, provenancePath).catch(() => {});
    throw error;
  } finally {
    await Promise.all([
      fs.rm(tempAgent, { force: true }),
      fs.rm(tempProvenance, { force: true }),
      fs.rm(backupAgent, { force: true }),
      fs.rm(backupProvenance, { force: true }),
    ]);
  }
  return { name: normalized.name, version: entry.version, path: agentPath, provenancePath, replaced: Boolean(existing.content), provenance };
}

export async function rollbackAgentMarketplace(name: string): Promise<{ name: string; version?: string; path: string }> {
  const agentsDir = await getRuntimeAgentsDirPath();
  const safeName = name.trim();
  if (!/^[a-zA-Z0-9._-]+$/.test(safeName)) throw new Error('Agent 名称无效。');
  const historyDir = path.join(agentsDir, '.marketplace-history', safeName);
  const entries = await fs.readdir(historyDir, { withFileTypes: true }).catch(() => []);
  const yamlFiles = entries.filter((entry) => entry.isFile() && entry.name.endsWith('.yaml')).sort((a, b) => b.name.localeCompare(a.name));
  if (!yamlFiles[0]) throw new Error(`没有可回滚的 Agent 版本：${safeName}`);
  const latest = yamlFiles[0].name.slice(0, -5);
  const agentPath = path.join(agentsDir, `${safeName}.yaml`);
  const provenancePath = path.join(agentsDir, `${safeName}.marketplace.json`);
  await fs.copyFile(path.join(historyDir, yamlFiles[0].name), agentPath);
  const historyProvenance = path.join(historyDir, `${latest}.marketplace.json`);
  const provenance = await fs.readFile(historyProvenance, 'utf-8').catch(() => null);
  if (provenance) await fs.writeFile(provenancePath, provenance, 'utf-8');
  return { name: safeName, version: provenance ? JSON.parse(provenance).version : undefined, path: agentPath };
}
