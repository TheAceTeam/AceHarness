# Current Verification Gaps

Updated: 2026-11-30

- The authenticated workbench design route and Agent market search, preview and install flows now have Playwright coverage. The authenticated case requires `ACE_E2E_AUTH_TOKEN` in the environment.
- External Git provider authentication, remote repository updates and cross-process Subworkflow recovery still require deployment credentials and runtime infrastructure.
- The local integration contract proves snapshot isolation and prompt shape; it does not claim a long-running provider or browser session is healthy.
- Repository-wide Vitest passes after rebuilding the existing dependency tree. The production bundle now builds after the shared chat action module switched to the repository's static Material Icons JSON. The homepage production smoke still reports a React hydration error that predates this workflow work.

## Must-Run Verification

- 使用 `npx vitest run <相关测试文件>` 验证画布、执行适配和市场接口。
- Task 08 的本地转换、缺失输入、来源摘要和受保护草案 API 已验证；仍需部署环境确认实际 Skill 目录读取权限。
- Task 09 的 prompt/validator 与轻量 runtime 注入已验证；仍需部署环境确认长运行历史回放、断线和删除后的 Markdown 归属。
- Existing workflow schema and state-machine tests.
- Branch/fan-out, Join/fan-in, real concurrency and bounded Supervisor iteration tests.
- React Flow editor UI tests for add/connect/edit/delete/undo/redo and responsive layout.
- Agent market fixture tests for manifest validation, install, update diff, rollback, path traversal and script rejection.
- Workbuddy expert YAML fixture tests for schema conversion, source provenance, Skill references and unsupported fields.
- Prompt-generated Markdown board tests for required sections, branch/join status, Supervisor score/reason and replay stability.
- End-to-end legacy config → canvas → run snapshot checks.
- `PLAYWRIGHT_BASE_URL=http://127.0.0.1:5190 npx playwright test tests/e2e/lightweight-workflow-marketplace.spec.ts --workers=1` verifies the unauthenticated workbench redirect and Agent market browser flow. Set `ACE_E2E_AUTH_TOKEN` to enable the authenticated workbench design assertion.
