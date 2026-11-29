# Task 01: 冻结统一画布契约与迁移规则

Progress: 100%
Status: Done

## Execution Contract

- Depends on: None
- Unlocks: Tasks 02, 06
- Execution: Serial / Wave 1
- Delegated owner: Task 01 contract implementation agent.
- Scope boundary: Canvas IR types, schema/version rules, ID policy, legacy mapping decisions, and contract tests. Do not modify runtime execution or UI in this task.

## Goal

把统一画布、节点、边、分支、汇合、并发组、状态 group、Supervisor 审查元数据和旧配置映射规则冻结成一个可被 UI、编译器和运行验证共同使用的契约。

## Current State

- 当前 lightweight schema 强制单状态、单 Agent、无转移，并拒绝 Script/Subworkflow。
- state-machine 已有 Agent、Script、Subworkflow、并行组、转移和审核字段。
- 现有 React Flow 图使用 state/step 视图，没有统一的跨模式 Canvas IR。
- 现有状态机 schema 中已有并发组、分支标识和 Join policy 字段，但 `executionMode` 当前部分只是设计元数据，真实并发语义需要在新画布编译路径中明确。

## Follow-Up Work

- 确定 `WorkflowCanvasDocument`、节点、边、分支、汇合、并发组、状态 group、执行引用和版本字段。
- 冻结新轻量图到状态机配置的映射，明确一个分支对应并发 fan-out，一个汇合对应 Join policy。
- 冻结每个 Agent 节点的 `reviewEnabled`、Supervisor 评分、理由、迭代上限、进展指纹和升级字段。
- 冻结 Subworkflow 节点的目标模式、版本/快照策略、输入输出映射、父子 run 关系和无环/最大深度规则。
- 冻结稳定 ID、旧状态机 YAML 的无损读取、旧轻量配置的一次性破坏性迁移、位置默认值和未知字段处理。
- 确定 Canvas Document 与 canonical state-machine config 的兼容边界。旧 `workflow.mode: state-machine` 的行为不得因画布支持改变。
- 编写 schema/fixture 级契约测试，覆盖合法分支汇合、并发 Join policy、环路、悬空边、重复 ID、Supervisor review 和两类旧配置。

## Acceptance

- 有一份版本化 Canvas IR 类型和运行时校验规则，能被后续 UI/编译任务直接引用。
- 旧 state-machine 配置有确定、可测试的无损读取映射，旧 lightweight 配置有确定、可测试的一次性破坏性迁移。
- 现有 state-machine 配置没有 canvas 字段时，打开、保存和运行行为保持不变。
- 分支、汇合和 Join policy 能被校验并映射到真实并发执行语义。
- Supervisor review 的评分阈值、迭代上限和升级条件有稳定字段定义。
- 轻量和状态机都能表达 Subworkflow，但子图不会被隐式展开，且自引用和间接环引用可被拒绝。

## Verification Record

- `npx vitest run tests/workflow-canvas-contract.test.ts tests/state-machine-canvas.test.ts tests/state-review-policy.test.ts`: passed, 3 files and 42 tests.
- `npx tsc --noEmit --pretty false 2>&1 | rg 'canvas-contract|workflow-canvas-contract'`: passed with no Task 01 diagnostics. The repository-wide TypeScript command still reports pre-existing errors in unrelated modules such as `gridstack`, `pele`, `effort-slider`, and runtime adapter fixtures.
