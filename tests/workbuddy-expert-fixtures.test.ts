import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, test } from 'vitest';
import { roleConfigSchema } from '@/lib/core/schemas';

const fixturesDir = resolve(__dirname, 'fixtures/agents/workbuddy-experts');

describe('Workbuddy expert Agent fixtures', () => {
  test('contains representative native Agent YAML fixtures with provenance metadata', async () => {
    const files = (await readdir(fixturesDir)).filter((file) => file.endsWith('.yaml')).sort();
    expect(files).toEqual([
      'auto-writer.yaml',
      'code-reviewer.yaml',
      'system-architect.yaml',
      'ui-designer.yaml',
    ]);

    const configs = await Promise.all(files.map(async (file) => parse(await readFile(resolve(fixturesDir, file), 'utf8'))));
    const names = new Set<string>();
    for (const config of configs) {
      expect(roleConfigSchema.safeParse(config).success, `${config.name} must satisfy the Agent schema`).toBe(true);
      expect(names.has(config.name)).toBe(false);
      expect(config.expertPacks).toEqual(expect.any(Array));
      expect(config.taskModes).toEqual(expect.any(Array));
      names.add(config.name);
    }

    expect(configs).toEqual(expect.arrayContaining([
      expect.objectContaining({ category: '架构设计', expertPacks: ['aicoding-architecture-expert-team'] }),
      expect.objectContaining({ roleType: 'supervisor', category: '审查', expertPacks: ['engineering-assurance-team'] }),
      expect.objectContaining({ category: '用户界面' }),
      expect.objectContaining({ category: '内容创作' }),
    ]));
  });

  test('contains no executable repository hooks in fixture YAML', async () => {
    const files = (await readdir(fixturesDir)).filter((file) => file.endsWith('.yaml'));
    for (const file of files) {
      const content = await readFile(resolve(fixturesDir, file), 'utf8');
      expect(content).not.toMatch(/post-install|installScript|exec\s*:/i);
    }
  });
});
