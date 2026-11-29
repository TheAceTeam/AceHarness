# Task 09 轻量运行与看板联动

Status: Done
Progress: 100%

## Execution Contract

- Depends on: Tasks 03, 05
- Unlocks: Task 07
- Execution: Parallel / Wave 4
- Delegated owner: Task 09 Markdown contract
- Scope boundary: 定义提示词契约与 Markdown 形状校验；运行页继续复用现有 Markdown 渲染和历史读取能力，轻量 runtime 在构建 Agent 上下文时注入该提示词。

## Goal

让轻量运行通过提示词生成 Markdown 运行看板，并复用现有 Markdown 展示能力。这个任务不新增运行看板代码系统、不新增节点状态存储，也不把 React Flow 画布复制到运行页。

## Current State

- 现有 LightweightTaskBoard 和任务证据适配器基于单步骤轻量流程。
- 运行看板的交付物是子 Agent 按提示词生成的 Markdown 以及约定的看板布局，不是新增一套前端运行投影模型。
- `src/lib/workflow/markdown-run-board.ts` 提供纯函数 `buildRunBoardMarkdownPrompt` 和 `validateRunBoardMarkdown`，不执行运行、不持久化状态，也不引入新的依赖。
- Prompt contract 固定运行摘要、节点状态、并发分支与汇合、任务与证据、Supervisor 评审、子运行与产物六个区块，并使用 `aceharness:run`/`aceharness:node` HTML marker 支持稳定更新。
- 节点快照明确携带分支、Join policy、脚本/子运行、证据、产物、Supervisor 0-100 分数、理由、decision 与迭代次数。

## Implemented Contract

- 轻量工作流和 Supervisor 通过提示词契约要求子 Agent 输出结构稳定、可更新、可重放的 Markdown 看板。
- Markdown 标题、状态、节点/分支/汇合、任务、证据、子运行、评分、迭代理由和产物引用布局已固定。
- 任务清单技能可在每个 Agent 节点完成时更新对应 Markdown 区块，分支和汇合以明确文本标记表达并发状态。
- Supervisor 追加评分、理由和下一轮目标，评分不会复制成新的数据库状态机。
- 运行页继续复用现有 Markdown 渲染和历史读取入口；`WorkflowManager.buildStepContext` 为轻量运行注入 prompt，不接入独立投影或 React Flow execution view。

## Acceptance

- 手工及 Skill 转换的工作流都能生成相同结构的 Markdown 看板。脚本失败、子运行、重试、分支汇合和缺失证据都有文本表达。
- Supervisor 的分数、理由、迭代轮次和升级结果在 Markdown 中可追溯。
- 断线、重复事件、切换和删除运行后，历史 Markdown 不串数据，重新打开仍能正确渲染。
- 不新增 `RunBoard` 专用运行时、数据库表或第二套前端状态投影。

## Verification Record

- `npx vitest run tests/markdown-run-board.test.ts`：1 file / 2 tests passed。
- `npx eslint src/lib/workflow/markdown-run-board.ts tests/markdown-run-board.test.ts`：passed。
- 生产接线：轻量 Agent 上下文包含 `buildRunBoardMarkdownPrompt` 生成的 Markdown 看板维护提示词。
- 校验覆盖：稳定章节、节点 marker 去重、Supervisor 分数 0-100 边界；提示词明确分支并发、汇合、低于 60 才迭代、证据驱动完成以及避免无限保守循环。
- 未新增 RunBoard runtime、数据库投影、React Flow execution view 或 npm 依赖。
