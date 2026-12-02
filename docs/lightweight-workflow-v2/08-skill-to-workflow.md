# Task 08 流程型 Skill 转工作流

Progress: 100%

Status: Done

## Execution Contract

- Depends on: Tasks 02, 05
- Unlocks: Task 07
- Execution: Parallel / Wave 4
- Delegated owner: Task 08 implementation Agent
- Scope boundary: Skill 转换服务、草案入口与来源差异。`POST /api/workflows/from-skill` 提供受保护的生产草案入口。

## Goal

流程型 Skill 转工作流。

## Current State

- 已增加 `src/lib/workflow/skill-to-workflow.ts` 转换服务：读取现有 Skill frontmatter，生成 canonical state-machine Canvas 草案，并为节点记录来源摘要。

## Follow-Up Work

- 读取已安装 Skill 的正文与选定引用，结合可选声明生成带分支、汇合和逐节点来源的 Canvas 草案。输出诊断供画布编辑，确认后走统一保存及运行入口。
- 保存来源标识、内容摘要和协议版本，提供版本差异及重新生成草案；API 只生成草案，不触发 runtime。

## Acceptance

- 流程型 Skill 生成可校验草案，知识类 Skill 返回明确原因。缺参、无法表达的分支与待确认脚本在画布可定位。
- 草案生成不触发执行。来源变化、缺失和重新生成均保留既有工作流及手工编辑，生成的轻量草案使用 canonical state-machine 编译路径。

## Implementation Notes

- `skillToWorkflowDraft` 只返回待确认草案，固定携带 `draft: true`、`executable: false` 和 `requiresConfirmation: true`，不会调用 runtime。
- `workflow.steps` 生成 Start → Agent* → End；`workflow.branches` 生成并发 Branch、各分支 Agent 链和 `Join(all)`。每个生成节点携带 Skill 名称、可选源文件、SHA-256 内容摘要、协议版本和来源章节。
- 没有流程声明时仅对正文中的编号/项目符号做保守推断；纯知识 Skill、缺少步骤、非法输入、循环/遍历词和无法形成两路汇合的分支都返回带 `code` 与 `path` 的诊断。
- `compareSkillWorkflowSource` 用内容摘要进行变更预览；统一保存、确认和运行仍由画布确认后执行，重新生成不得覆盖既有人工工作流。

## Verification Record

- `npx vitest run tests/skill-to-workflow.test.ts --reporter=dot` → 1 file / 6 tests passed。
- `npx eslint src/lib/workflow/skill-to-workflow.ts tests/skill-to-workflow.test.ts` → passed。
- 生产接线：`src/server/api-routes/workflows/from-skill/route.ts` 与 `/api/workflows/from-skill`。
- 未新增依赖；生成服务只读 Skill 内容，不触发执行。
