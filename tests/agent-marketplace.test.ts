import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withIsolatedAceHome } from './helpers/module-helpers';

const source = {
  id: 'custom-agent-source',
  label: 'Agents',
  protocol: 'git-repo' as const,
  url: 'https://github.com/example/agents',
  ref: 'main',
  manifestPath: 'aceharness-market.yaml',
  resourceTypes: ['agent' as const],
  builtin: false,
};

const manifest = `kind: agent-market\nschemaVersion: 1\nname: Example Agents\nversion: 1.0.0\nagents:\n  - id: code-reviewer\n    path: agents/code-reviewer.yaml\n    version: 1.2.0\n    description: Reviews code\n    tags: [review, engineering]\n    skills: [aceharness-tasklist]\n`;

const agent = `name: code-reviewer\nteam: red\nroleType: normal\nengineModels: {}\nactiveEngine: ''\ncapabilities: [代码审查]\nsystemPrompt: 你负责审查代码并给出可执行建议。\n`;

afterEach(() => vi.unstubAllGlobals());

describe('Agent marketplace repository', () => {
  it('parses a public repository manifest and searches agents', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      return new Response(url.includes('aceharness-market.yaml') ? manifest : agent, { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { searchAgentMarketplaceSource } = await import('@/lib/marketplace/agent-repository');
    const result = await searchAgentMarketplaceSource(source, 1, 20, 'review');
    expect(result.total).toBe(1);
    expect(result.agents[0]).toMatchObject({ id: 'custom-agent-source:code-reviewer', version: '1.2.0', skills: ['aceharness-tasklist'] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('installs provenance and rejects silent overwrite of a modified Agent', async () => {
    await withIsolatedAceHome(async (aceHome) => {
      const fetchMock = vi.fn(async (input: string | URL) => new Response(String(input).includes('aceharness-market.yaml') ? manifest : agent, { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
      const { installAgentFromMarketplace } = await import('@/lib/marketplace/agent-installer');
      const first = await installAgentFromMarketplace({ source, agentId: 'code-reviewer' });
      expect(await fs.readFile(first.path, 'utf8')).toContain('code-reviewer');
      expect(await fs.readFile(first.provenancePath, 'utf8')).toContain('manifestHash');
      await fs.writeFile(first.path, `${agent}\n# local edit\n`, 'utf8');
      await expect(installAgentFromMarketplace({ source, agentId: 'code-reviewer' })).rejects.toMatchObject({ code: 'LOCAL_MODIFIED' });
      await installAgentFromMarketplace({ source, agentId: 'code-reviewer', replace: true });
      expect(await fs.readFile(path.join(aceHome, 'configs', 'agents', 'code-reviewer.yaml'), 'utf8')).not.toContain('local edit');
    });
  });

  it('previews remote changes and restores the previous marketplace version', async () => {
    await withIsolatedAceHome(async () => {
      const fetchMock = vi.fn(async (input: string | URL) => new Response(String(input).includes('aceharness-market.yaml') ? manifest : agent, { status: 200 }));
      vi.stubGlobal('fetch', fetchMock);
      const { installAgentFromMarketplace, previewAgentFromMarketplace, rollbackAgentMarketplace } = await import('@/lib/marketplace/agent-installer');
      const first = await installAgentFromMarketplace({ source, agentId: 'code-reviewer' });
      expect((await previewAgentFromMarketplace({ source, agentId: 'code-reviewer' })).status).toBe('up-to-date');
      await fs.writeFile(first.path, `${agent}\n# temporary update\n`, 'utf8');
      await installAgentFromMarketplace({ source, agentId: 'code-reviewer', replace: true });
      const rollback = await rollbackAgentMarketplace('code-reviewer');
      expect(rollback.name).toBe('code-reviewer');
      expect(await fs.readFile(rollback.path, 'utf8')).toContain('temporary update');
    });
  });
});
