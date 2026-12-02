# Task 03: 扩展轻量工作流为多节点执行

Progress: 100%
Status: Done

## Execution Contract

- Depends on: Task 02
- Unlocks: Tasks 07, 09
- Execution: Parallel wave 3
- Delegated owner: canonical workflow execution lane; completed with focused runtime and schema tests.
- Scope boundary: New Canvas-to-state-machine compiler/runtime path and its tests. Preserve legacy state-machine behavior and do not change marketplace provider code.

## Goal

让新的轻量编辑入口通过 canonical state-machine runtime 支持多个 Agent、Script、Subworkflow、分支、汇合和真实并发，同时保留任务清单能力和轻量模式的低配置特征。

## Current State

- 当前轻量只允许一个 Agent 步骤并自动注入 `aceharness-tasklist`。
- Script 和 Subworkflow 被旧轻量 schema 拒绝。
- 状态机已有 Script 配置、解释器、失败处理、并行组、Join policy 和 Agent 调用设施，但真实并发能力需要在新画布路径中完成验证。

## Follow-Up Work

- 将旧轻量配置一次性迁移到 Canvas/state-machine 配置，移除旧单步骤校验和独立轻量执行路径。
- 将新轻量图编译为 state-machine 快照，沿用状态机的启动、恢复、失败和子运行边界。
- 为 Markdown 看板提示词提供节点、尝试、分支和子运行上下文，但不新建运行看板代码系统。运行看板仍由提示词驱动的 Markdown 产物表达，具体约束见 Task 09。
- 支持多个 Agent 节点和节点间输出引用。
- 复用现有 Script 执行设施，Script 可以位于并发分支中。
- 支持 Subworkflow 节点引用轻量或 state-machine 工作流，并复用现有 `type: 'subworkflow'` 执行设施。
- 支持 Branch fan-out、Join fan-in 和 `all`、`any`、`quorum`、`manual` Join policy。
- 支持 Agent 节点 Supervisor review 开关。开启后默认使用 Supervisor，记录 0–100 分数和理由，低于 60 分进入下一轮。
- 为 Supervisor 迭代设置最大轮数、进展指纹、超时和人工升级，提示词必须允许基于充分证据完成，避免无限循环。
- 为 Subworkflow 固定版本/内容快照，显式映射输入输出，记录独立的 child run 标识和父子关系。
- 在保存和运行前检查子工作流依赖图无环，并限制最大嵌套深度。
- 保持任务清单技能作为可选或默认 Agent 能力，不把任务清单误认为完整拓扑。
- 增加轻量模式的运行节点状态、失败定位和快照日志。
- 分支、汇合和并发必须在运行时产生真实的并发执行和可重放的 Join 事件。

## Acceptance

- 可以运行 Start → Branch → 多个 Agent/Script/Subworkflow 分支 → Join → Agent → End 的轻量图。
- 分支执行可以并发，Join policy 会决定后继节点何时继续。
- Subworkflow 可以分别引用轻量和状态机子流程，父流程能读取声明的输出并按节点策略处理子流程失败。
- 每个 Agent 节点可以指定不同 Agent；脚本节点沿用现有脚本失败策略。
- 节点输入输出引用错误在运行前被拒绝。
- 自引用、间接环引用、版本不存在和超过嵌套深度的 Subworkflow 在运行前被拒绝。
- 轻量工作流只使用画布显式配置的并发、Join 和 Agent Supervisor review，不隐式引入状态级 reviewPolicy 或对抗结构。
- 新轻量 Agent 节点的 Supervisor review 行为有明确开关，低于 60 分会有限迭代并记录理由。
- 默认最多迭代 3 轮，连续 2 轮没有实质进展时升级，除非工作流显式覆盖配置。
- 旧 state-machine 工作流运行语义保持不变。旧 lightweight 工作流只通过一次性迁移进入新路径。

## Verification Record

- `npx vitest run tests/workflow-step-review.test.ts tests/state-machine-workflow-manager.test.ts`: pass, 2 files / 162 tests。
- `npx eslint src/lib/core/schemas.ts src/lib/state-machine/workflow-manager.ts tests/workflow-step-review.test.ts`: pass。
- 未引入依赖。全量 TypeScript 检查仍有仓库既有/其他任务诊断，未发现本任务新增诊断。
