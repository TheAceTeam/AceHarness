# Task 10: 两个参考组件的适配说明

Progress: 100%
Status: Done

## Goal

把用户提供的两个组件作为统一画布的视觉和交互参考写入实施契约，明确哪些结构需要保留，以及如何适配 ACEHarness 当前的 `reactflow`、i18n 和工作流数据。

## Reference Components

### `interactive-workflow-blueprint.tsx`

该组件使用 React Flow 表达可编辑的节点图，包含以下交互：

- 点阵画布、节点卡片、输入输出 Handle 和渐变连接线。
- 节点类型标签、说明、工具标签和选中态。
- 右侧 Connection stack，用于在当前节点后添加动作。
- 节点拖动、连接校验、删除、插入、编辑、撤销、缩放、适应画布和导出。
- 窄屏下保留连接和编辑表单，并通过画布宽度重新设置视口。

它使用 `@xyflow/react` 和组件内 CSS。ACEHarness 只复用上述交互意图，继续使用仓库已有的 `reactflow` 版本、Provider、节点类型和主题 token。

### `projec-t-workflow-tree.tsx`

该组件使用 `framer-motion` 和 `lucide-react` 绘制带有层级关系的项目流程树，包含以下交互和视觉结构：

- Client、Task、Notes、Subtasks、Assigned Roles 和 Agent 卡片的层级布局。
- 桌面端自由拖动、选中置顶、连接路径动画和重置布局。
- 自动、浅色、深色三种主题，以及减少动效时的降级行为。
- 窄屏下改为纵向树状卡片，保持父子关系和角色信息可读。

它不是执行图编辑器。其层级卡片、角色分组、状态路径、移动和响应式布局可作为运行态说明和状态组视觉参考。运行语义仍由 Canvas IR 和状态机配置决定。

## Adaptation Rules

- 不引入第二套 React Flow 包，不直接复制 `@xyflow/react` 的导入和样式文件。
- 不复制示例中的远程 logo、演示数据、硬编码文案或独立 demo 状态。
- `WorkflowKind` 映射到 Canvas 节点的展示类别，不能替代 `agent`、`script`、`subworkflow`、`branch`、`join` 等执行类型。
- 第一个组件的 `initialGraph`、`apps` 和 `onChange` 分别映射为 Canvas Document、可用节点模板和现有草稿保存回调。
- 第二个组件的项目层级映射为状态组、并发分支、任务清单和 Agent 节点的只读投影，不创建第二份运行状态。
- 组件的 Connection stack 必须支持分支和汇合动作。添加分支后可以创建多个并发出口，添加汇合后必须选择 Join policy。
- 轻量 Agent 节点显示 Supervisor 审查开关、最大迭代次数和评分阈值。默认审查关闭或开启的最终 UI 默认值必须与轻量运行配置一致，不能只在视觉层显示。
- 所有面向用户的标题、按钮、状态和错误使用现有 i18n。组件参考中的英文仅作为结构标识。

## Acceptance

- 文档和实现任务都能引用两个组件的结构、依赖和适配边界。
- 统一画布保留点阵、卡片、连接栈、底部控制、层级分组、移动和响应式布局这些视觉意图。
- 画布可以表达并发分支和 Join policy，且连接校验不会把分支误判为环路。
- 现有 `reactflow` 包数量不增加，组件示例的远程资源和 demo-only 状态不进入生产代码。

## Verification Record

- `npx vitest run tests/components/WorkflowCanvasShell.test.tsx`: pass, 2 tests。
- `rg -n '"@xyflow/react"|from .@xyflow/react.' src package.json`: no production import found。
- Shared shell verification confirms existing `reactflow` is used with Branch/Join cards, review state, Connection stack and responsive layout. No new dependency added。
