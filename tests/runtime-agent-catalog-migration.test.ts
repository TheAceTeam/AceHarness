import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';
import { parse, stringify } from 'yaml';
import { withIsolatedAceHome } from './helpers/module-helpers';

describe('runtime Agent catalog migration', () => {
  test('restores the bundled Supervisor prompt from the shortened version and preserves a customized Agent', async () => {
    await withIsolatedAceHome(async (aceHome) => {
      const agentsDir = path.join(aceHome, 'configs', 'agents');
      await mkdir(agentsDir, { recursive: true });
      const supervisorPath = path.join(agentsDir, 'default-supervisor.yaml');
      const developerPath = path.join(agentsDir, 'developer.yaml');
      const customizedPrompt = '优先修复团队当前任务中确认的问题。';
      await writeFile(supervisorPath, stringify({
        name: 'default-supervisor',
        temperature: 0.4,
        systemPrompt: '协调阶段推进。依据产物和实测结果决定继续、安排具体恢复动作或升级真实阻塞。',
      }));
      await writeFile(developerPath, stringify({ name: 'developer', systemPrompt: customizedPrompt }));

      vi.resetModules();
      const { ensureRuntimeConfigsSeeded } = await import('@/lib/run/runtime-configs');
      await ensureRuntimeConfigsSeeded();

      const supervisor = parse(await readFile(supervisorPath, 'utf8'));
      expect(supervisor.systemPrompt).toContain('跨步骤依赖、范围漂移、资源冲突');
      expect(supervisor.systemPrompt).toContain('在交付总结中汇总已完成目标');
      expect(supervisor.temperature).toBe(0.4);
      expect(parse(await readFile(developerPath, 'utf8')).systemPrompt).toBe(customizedPrompt);
    });
  });

  test('removes retired bundled Agent files while seeding canonical replacements', async () => {
    await withIsolatedAceHome(async (aceHome) => {
      const agentsDir = path.join(aceHome, 'configs', 'agents');
      await mkdir(agentsDir, { recursive: true });
      await writeFile(path.join(agentsDir, 'fix-developer.yaml'), 'name: fix-developer\n', 'utf8');
      await writeFile(path.join(agentsDir, 'ceo-founder.yaml'), 'name: ceo-founder\n', 'utf8');

      vi.resetModules();
      const { ensureRuntimeConfigsSeeded } = await import('@/lib/run/runtime-configs');
      await ensureRuntimeConfigsSeeded();

      expect(existsSync(path.join(agentsDir, 'fix-developer.yaml'))).toBe(false);
      expect(existsSync(path.join(agentsDir, 'ceo-founder.yaml'))).toBe(false);
      expect(existsSync(path.join(agentsDir, 'developer.yaml'))).toBe(true);
      expect(existsSync(path.join(agentsDir, 'default-supervisor.yaml'))).toBe(true);
    });
  });
});
