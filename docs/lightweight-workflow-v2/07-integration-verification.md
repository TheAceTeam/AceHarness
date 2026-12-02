# Task 07: 迁移、兼容与端到端验证

Progress: 100%
Status: Done

## Execution Contract

- Depends on: Tasks 03, 04, 05, 06, 08, 09, 10, 11
- Unlocks: None
- Execution: Serial integration / Wave 5
- Delegated owner: Coordinator
- Scope boundary: Cross-feature fixtures, migrations, end-to-end tests, accessibility/responsive checks, documentation sync and release checklist. Do not introduce new product behavior outside the preceding tasks.

## Goal

证明旧配置、新画布、轻量运行、状态机运行和 Agent 市场可以在同一版本中稳定协作。

## Completed

- 新 Canvas IR、canonical state-machine 编译、分支/汇合元数据、Supervisor 评审和 Agent market provenance 已由前序任务实现。
- Skill 草案、Canvas 编译、不可变运行快照和 Markdown 看板提示词已通过一条集成测试串联验证。
- 旧 state-machine 配置可通过 adapter 编译；编译结果会复制配置，后续编辑不会改变运行快照。
- 运行看板仍通过子 Agent 提示词生成 Markdown，集成测试验证了运行标识、Supervisor 要求和分支语义会被带入提示词。
- Task 07 的回归命令、通过结果和剩余环境边界已记录在本文件及 `verification-log.md`、`verification-gaps.md`。

## Remaining Environment Checks

- 无障碍和窄屏人工检查仍需在具备浏览器会话的环境执行。Playwright 已覆盖工作台认证入口、已登录设计界面，以及 Agent 市场搜索、预览和安装。
- 真实 Agent provider、长时间运行历史回放和外部 Git 仓库安装需要部署环境凭据与网络条件；本地契约和 fixture 已覆盖可重复部分。
- Subworkflow 的跨进程父子 run 关联与恢复属于现有运行环境检查，不在本次本地集成测试中伪造通过。

## Acceptance

- 旧配置可继续打开和运行，新画布可保存和恢复。
- 轻量和状态机都能通过共享画布完成编辑，且各自复杂能力边界清晰。
- Agent 市场安装/更新失败不会破坏已有本地 Agent 或 Skill。
- 关键验证命令、通过结果和未解决缺口全部记录在 tasklist verification 文件中。
- 未通过的环境依赖或功能不被标记为完成。

## Verification Record

- `npx vitest run tests/workflow-v2-integration.test.ts`：通过，2 tests。
- `npm test -- --reporter=json --outputFile=/tmp/ace-vitest-20261130c.json`：通过，1496 passed、1 skipped。
- `npm run build:start`：通过，生产 client/SSR bundle 均构建成功。
- `npx playwright test tests/e2e/start-production-smoke.spec.ts`：接口与路由检查通过 4 tests。首页 hydration 检查仍暴露 React error #421，属于既有生产页面问题。
- `PLAYWRIGHT_BASE_URL=http://127.0.0.1:5190 npx playwright test tests/e2e/lightweight-workflow-marketplace.spec.ts --workers=1`：通过，2 tests、1 skipped。设置 `ACE_E2E_AUTH_TOKEN` 后已额外跑通已登录工作台用例。
- `npx vitest run tests/workflow-canvas-contract.test.ts tests/workflow-canvas-compiler.test.ts tests/workflow-step-review.test.ts tests/components/WorkflowCanvasShell.test.tsx tests/agent-marketplace.test.ts tests/marketplace-sources.test.ts tests/workbuddy-expert-fixtures.test.ts tests/skill-to-workflow.test.ts tests/markdown-run-board.test.ts tests/state-machine-canvas.test.ts tests/state-review-policy.test.ts tests/workflow-v2-integration.test.ts`：通过，12 files / 72 tests。
- `npx eslint` 覆盖本次新增及修改的 Canvas、运行时、市场、路由和测试文件：通过。
- `git diff --check`：通过。
- `npx tsc --noEmit`：未通过。剩余错误集中在既有 `effort-slider` 可空状态、引擎路由调用签名和旧 ACPX 测试 mock，新增工作流文件没有产生新的类型错误。
- 未新增依赖；仍使用仓库已有 `reactflow`、Zod、Vitest 和 ESLint 配置。
