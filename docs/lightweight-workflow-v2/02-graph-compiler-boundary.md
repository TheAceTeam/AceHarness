# Task 02: 建立旧配置适配器与画布编译边界

Progress: 100%
Status: Done

## Execution Contract

- Depends on: Task 01
- Unlocks: Tasks 03, 04, 05, 08
- Execution: Parallel / Wave 2
- Delegated owner: workflow compiler implementation lane; completed and reviewed by the coordinator.
- Scope boundary: Canvas↔canonical state-machine config adapters, legacy migration, node/step mapping, branch/join compilation, snapshot shape, and diagnostics. Do not add new marketplace behavior or redesign the editor.

## Goal

在画布编辑模型和 canonical state-machine YAML/runtime 之间建立稳定的编译和适配层。旧状态机工作流保持原有运行语义，旧轻量工作流通过破坏性迁移进入新契约。

## Current State

- 运行时直接读取现有 state-machine workflow config。
- 轻量和状态机都有各自的 schema 约束。
- 运行记录需要避免后续编辑复活或改变已删除/已启动 run 的状态。

## Follow-Up Work

- 实现旧 lightweight → 新 Canvas/state-machine 图的破坏性迁移。
- 实现旧 state-machine → state group/step node/transition edge 图的无损适配。
- 实现 Canvas IR → state-machine 配置快照，包含分支、汇合、并发组和 Join policy。
- 将 Subworkflow 节点编译为现有子工作流步骤，固定子配置快照并输出父子 run 映射。
- 将 Agent 节点的 Supervisor review、评分阈值、迭代上限和升级策略编译到运行配置。
- 为每个画布节点保存稳定的 state/step 执行引用。
- 编译时生成不可变 run snapshot，并返回节点级诊断。
- 设计编译失败的字段路径、节点 ID、边 ID 和用户提示格式。

## Acceptance

- 现有 state-machine 工作流没有 `canvas` 字段时，打开、保存和运行行为保持不变。
- 旧 lightweight 工作流能够完成一次性迁移，并且不会继续走旧的单 Agent schema 校验。
- 编译结果可以追溯到节点/边，并且 run snapshot 不随后续编辑变化。
- 分支可以真实并发执行，汇合按照 Join policy 决定继续、失败或等待人工处理。
- Supervisor 低于 60 分时可以进入有限迭代，并在达到上限或没有进展时升级。
- 旧状态机的审核、转移、并发和脚本字段不会在适配过程中丢失。
- 子工作流的模式、版本、输入输出和失败策略不会在编译过程中丢失，也不会产生递归依赖快照。
- 非法图不会生成可运行快照，错误能定位到具体节点或边。

## Verification Record

- `npx vitest run tests/workflow-canvas-contract.test.ts tests/workflow-canvas-compiler.test.ts`: 通过，7 tests。
- `npx vitest run tests/state-machine-canvas.test.ts tests/state-review-policy.test.ts`: 通过，38 tests。
- `npx tsc --noEmit --pretty false`：本任务文件无新增诊断；仓库仍有既有无关诊断。
