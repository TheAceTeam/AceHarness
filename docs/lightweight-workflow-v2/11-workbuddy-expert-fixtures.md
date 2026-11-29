# Task 11: Workbuddy 专家 Agent YAML 测试夹具

Progress: 100%
Status: Done

## Execution Contract

- Depends on: Task 01 and Task 06
- Unlocks: Task 07
- Execution: Parallel / Wave 2
- Scope boundary: Source snapshot、Agent YAML 转换、schema 校验和测试夹具。不得把外部仓库自动当成生产安装源，也不得执行其中的脚本或二进制。

## Goal

在 ACEHarness 仓库中增加一个固定目录，保存来自 `https://github.com/ahang1598/doubao-workbuddy-qwenwork-skills/tree/main/workbuddy/experts` 的受支持 Agent YAML 测试夹具，用于验证 Agent schema、Skill 引用、轻量 Agent 节点和 Agent 市场安装流程。

## Current State

- 外部目录包含多个专家包，主要以 `agents/*.md`、Skill 和资源目录组织，并非 ACEHarness 原生 Agent YAML。
- ACEHarness 当前 Agent 运行配置以 YAML 为主，市场和工作流测试需要稳定、可审计的本地输入。
- 已建立固定 fixture 目录，固定来源 commit，并记录了 Markdown 到 ACEHarness Agent YAML 的转换边界。

## Follow-Up Work

## Completed

- 建立 `tests/fixtures/agents/workbuddy-experts/`，并在 README 中记录源仓库、源路径、source commit 和转换规则。
- 固定四个代表性 fixture，覆盖架构团队、工程审查、多角色 Supervisor、UI/无障碍和内容创作。
- 保留外部来源包名和 `expertPacks`，将可映射内容转换为 ACEHarness 原生 Agent YAML。
- 对 YAML 执行 Agent schema、名称唯一性、expert pack、task mode 和无执行 hook 校验。
- 通过本地 fixture 测试覆盖 Agent schema 读取和来源目录静态安全边界。
- 禁止执行专家包中的安装脚本、任意二进制和 post-install hook。

## Acceptance

- ACEHarness 仓库中存在可重复读取的专家 Agent YAML 目录，测试不依赖实时访问外部 GitHub。
- 每个 fixture 能通过当前 Agent schema，或明确记录转换诊断和不支持原因。
- fixture 测试覆盖至少一个普通 Agent、一个团队/多角色 Agent、一个审查/工程 Agent 和一个 UI/内容 Agent。
- 来源 commit、转换命令和校验结果记录在 verification log 中。
- 外部仓库内容不会自动覆盖本地 Agent、Skill 或配置，也不会触发任意脚本。

## Verification Record

- `npx vitest run tests/workbuddy-expert-fixtures.test.ts`: passed, 1 file and 2 tests.
- `npx eslint tests/workbuddy-expert-fixtures.test.ts`: passed.
- Source inventory fixed at commit `f14481620e68495096ea2868d2cb3ec43e115a11`; no external scripts or binaries executed.
