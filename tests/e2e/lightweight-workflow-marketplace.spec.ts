import { expect, test } from '@playwright/test';

const authenticatedToken = process.env.ACE_E2E_AUTH_TOKEN?.trim();

test.describe('轻量工作流与 Agent 市场浏览器流程', () => {
  test('工作台未登录时进入登录页', async ({ page }) => {
    await page.goto('/workbench/example-phase-based-analysis.yaml?mode=design', { waitUntil: 'domcontentloaded' });

    await expect(page).toHaveURL(/\/login\?returnTo=/, { timeout: 30_000 });
    await expect(page.getByText('登录工作台')).toBeVisible();
  });

  test('已登录时工作台加载设计界面', async ({ context, page }) => {
    test.skip(!authenticatedToken, '设置 ACE_E2E_AUTH_TOKEN 后运行已登录工作台浏览器验证');

    await context.addCookies([{
      name: 'ace_auth_token',
      value: authenticatedToken!,
      domain: '127.0.0.1',
      path: '/',
    }]);
    await page.addInitScript((token) => {
      window.localStorage.setItem('auth-token', token);
    }, authenticatedToken);

    await page.goto('/workbench/example-phase-based-analysis.yaml?mode=design', { waitUntil: 'domcontentloaded' });

    await expect(page).not.toHaveURL(/\/login/);
    await expect(page.getByTestId('workbench-header-inline')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('design-editor')).toBeVisible();
  });

  test('Agent 市场支持搜索、预览和安装', async ({ page }) => {
    await page.route('**/api/agents**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          agents: [{
            name: 'local-reviewer',
            team: 'red',
            roleType: 'normal',
            engineModels: {},
            activeEngine: '',
            capabilities: ['代码审查'],
          }],
          runtimeAgentsDir: '/tmp/agents',
        }),
      });
    });
    await page.route('**/api/engine**', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ engine: 'acpx', defaultModel: 'test' }) });
    });
    await page.route('**/api/marketplace/sources**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          sources: [{
            id: 'fixture-agents',
            label: 'Fixture Agents',
            protocol: 'git-repo',
            url: 'https://example.test/agents',
            builtin: false,
            resourceTypes: ['agent'],
          }],
        }),
      });
    });
    await page.route('**/api/marketplace/agents', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            agents: [{
              source: 'fixture-agents',
              id: 'fixture-agents:market-reviewer',
              name: 'market-reviewer',
              version: '1.0.0',
              description: '市场审查 Agent',
              tags: ['review'],
              skills: ['aceharness-tasklist'],
              path: 'agents/market-reviewer.yaml',
            }],
            total: 1,
            totalPages: 1,
            pageNum: 1,
            pageSize: 50,
          },
        }),
      });
    });
    await page.route('**/api/marketplace/agents/preview', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { status: 'up-to-date', changedLines: 0 } }) });
    });
    await page.route('**/api/marketplace/agents/install', async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: { name: 'market-reviewer' } }) });
    });

    await page.goto('/agents', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('button', { name: '我的 Agent', exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('local-reviewer')).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Agent 市场', exact: true }).click();
    await expect(page.getByTestId('agent-market-panel')).toBeVisible({ timeout: 30_000 });

    await page.getByLabel('Agent 市场来源').selectOption('fixture-agents');
    await page.getByPlaceholder('搜索 Agent、标签或描述').fill('review');
    const marketPanel = page.getByTestId('agent-market-panel');
    await marketPanel.getByRole('button', { name: '搜索' }).click();
    await expect(marketPanel.getByText('market-reviewer')).toBeVisible();

    await marketPanel.getByRole('button', { name: '预览' }).click();
    await expect(page.getByText(/up-to-date/)).toBeVisible();
    await marketPanel.getByRole('button', { name: '安装' }).click();
    await expect(page.getByText('已安装 market-reviewer')).toBeVisible();
  });
});
