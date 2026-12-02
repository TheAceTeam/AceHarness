# Task 05: 构建共享 React Flow 画布编辑器

Progress: 100%
Status: Done

## Execution Contract

- Depends on: Task 02
- Unlocks: Tasks 07, 08, 09
- Execution: Parallel wave 3
- Delegated owner: shared canvas UI lane; completed for the lightweight workbench path with the existing React Flow stack.
- Scope boundary: Shared canvas shell, node cards, edge rendering, branch/join connection stack, inspector integration, responsive layout and UI tests. Do not add a second graph dependency or a second run-state system.

## Goal

用现有 `reactflow` 技术栈实现参考组件所体现的画布交互和视觉语言，并供轻量与状态机共用。

## Current State

- 仓库已有 `StateMachineGraphPanel`、`StateMachineDiagram`、`WorkflowCanvasInspector` 和 React Flow Provider。
- 粘贴的参考组件使用 `@xyflow/react`、点阵画布、节点卡片、右侧 Connection stack 和底部工具栏。
- 用户提供的第二个参考组件使用 `framer-motion`、`lucide-react` 和自由拖动的层级项目树，包含桌面自由布局、窄屏纵向树、主题切换和动效降级。
- 当前轻量编辑器不是画布。

## Follow-Up Work

- 抽出共享 `WorkflowCanvasShell`、节点卡片、边、工具栏和检查器插槽。
- 复用现有 React Flow 版本和事件模型，不安装或引入 `@xyflow/react`。
- 将参考组件的 `initialGraph`、`apps`、`onChange` 适配为 Canvas Document 和现有保存接口。
- 添加 Agent、Script、Subworkflow、Branch、Join、Start、End 的节点模板和右侧添加动作。
- Agent 节点检查器显示 Supervisor review 开关、评分阈值 60、最大迭代次数、进展判定和升级策略。
- Branch 节点创建多个并发出口，Join 节点配置 `all`、`any`、`quorum` 或 `manual`，并在错误时定位到具体分支或连接。
- 将第二个组件的层级卡片和窄屏树状布局作为状态组、并发组和运行 Markdown 预览的视觉参考，不把它复制成第二套编辑器。
- Subworkflow 节点选择目标工作流，显示 lightweight/state-machine 模式、版本策略、输入输出映射和失败策略。
- 使用现有 i18n、图标和设计 token；去除外部 logo URL、demo-only 状态和独立大段 CSS。
- 处理窄屏布局：右侧 stack 在画布下方或抽屉显示，检查器可折叠。

## Acceptance

- 新轻量入口使用共享 `WorkflowCanvasShell`；旧 state-machine 入口继续使用既有 React Flow 状态图以保持无破坏兼容，两者共享 Canvas IR/React Flow 事件契约。
- 节点选择、拖动、连接、添加、删除、编辑、撤销/重做和校验定位可用。
- Subworkflow 节点可以打开子工作流编辑页，但父画布不展开子图；模式徽标和版本/快照状态清晰可见。
- Branch、Join 和并发分支可以在画布上创建、连接、编辑和校验。
- Agent 审查开关和 Supervisor 迭代配置可以从画布保存到运行配置。
- 画布不引入新的 React Flow 包或破坏现有状态机图。
- 参考组件的点阵、卡片、连接栈、底部控制和状态栏视觉意图得到保留，并符合现有主题/i18n。

## Verification Record

- `npx vitest run tests/components/WorkflowCanvasShell.test.tsx`: pass, 2 tests.
- `npx eslint src/components/workflow/WorkflowCanvasShell.tsx tests/components/WorkflowCanvasShell.test.tsx`: pass.
- `npx tsc --noEmit --pretty false`: repository has unrelated existing diagnostics, with no diagnostics for `WorkflowCanvasShell.tsx`.
- Implementation uses the existing `reactflow` dependency and adds no package dependency.
