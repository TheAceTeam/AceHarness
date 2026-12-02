# Task 04: 将状态机状态和步骤映射到统一画布

Progress: 100%
Status: Done

## Execution Contract

- Depends on: Task 02
- Unlocks: Task 07
- Execution: Parallel wave 3
- Delegated owner: state-machine adapter lane; completed with round-trip and compatibility tests.
- Scope boundary: State group projection, state/step selection, transitions, parallel lanes, review-policy display and round-trip tests. Do not simplify or replace the state-machine runtime.

## Goal

让新画布契约能够表达状态机状态、步骤和转移，同时保留旧状态机 React Flow 编辑器与运行语义。新轻量工作流编译后的 canonical config 使用同一套 state-machine 表示。

## Current State

- 状态机已有 React Flow 图，但轻量和状态机没有统一的节点/检查器视觉模型。
- 状态级 reviewPolicy、并发组、transition 和多步骤不能简单展平为普通节点。
- 旧状态机配置是兼容基线，画布接入不能要求旧配置先迁移，也不能改变其运行结果。

## Follow-Up Work

- 将 state 映射成可折叠 group/container，将 steps 映射成子节点。
- 将状态转移渲染为 group 边，并保留条件、顺序和失败目标。
- 将 reviewPolicy、终态和并行组显示为 group 属性或内部泳道。
- 支持 group 与子节点的选择、检查器切换和错误定位。
- 验证现有 state-machine 配置 round-trip 不丢字段、不改变运行语义。
- 验证新轻量图编译成 state-machine 后，分支、汇合、并发组和 Join policy 能在状态机画布中被定位。
- 验证状态机作为轻量父流程的 Subworkflow 时，状态级审核、并发和终态仍由子流程内部负责。

## Acceptance

- 用户能在同一画布上看到状态、状态内步骤和状态转移。
- 状态级审核/对抗、并发和终态信息不会被误显示为普通 Agent 属性。
- 状态机作为 Subworkflow 被嵌入轻量流程时，父画布只显示摘要节点，不展开或复制子状态。
- 保存后再次打开，状态、步骤、转移和布局都能恢复。
- 旧状态机运行测试和新画布适配测试均通过。
- 旧状态机未带 canvas 字段时仍通过原有入口和原有运行测试。

## Verification Record

- `npx vitest run tests/workflow-canvas-contract.test.ts tests/workflow-canvas-compiler.test.ts tests/state-machine-canvas.test.ts tests/state-review-policy.test.ts`: pass, 4 files / 46 tests。
- Canvas state-group mapping preserves state review policy, parallel groups, step concurrency and complete transition conditions through compilation.
