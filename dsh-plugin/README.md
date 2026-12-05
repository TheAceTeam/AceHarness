# AceFlow 开发预览

从 ACEHarness 仓库根目录运行：

```powershell
npm install --prefix dsh-plugin
npm run --prefix dsh-plugin dev
```

启动后在 DSH 左侧栏打开 **角色** 查看角色卡片。点击 **用 Creator 创建** 会打开 DSH 原生 Creator 会话，通过对话整理角色定义；确认保存后，角色会出现在卡片库中。卡片支持修改名称、说明、提示词、技能和头像，也可以删除角色。角色按稳定的分类 ID 保存，展示使用产品设计、技术工程、数据智能、内容创作等共享分类名称。旧角色的自定义分类会保留并显示。

在主对话顶部选择主角色。Provider、模型和推理强度由 DSH 原生模型选择器管理，角色身份本身不保存模型路由。工作流节点在工作流审阅中分别选择 provider、模型和推理强度。点击 **工作流看板** 可在当前会话右侧打开看板。开发 profile、角色和运行数据、编译产物位于 `dsh-plugin/.dev/`。保存源码会重新构建，DSH 会重新加载对应模块。

```powershell
npm run --prefix dsh-plugin dev -- --port 4707 --no-open
npm run --prefix dsh-plugin check
npm run --prefix dsh-plugin pack:desktop -- "$env:USERPROFILE/Downloads/AceFlow"
```

`--no-open` 模式下用终端打印的登录地址进入预览。如果启动输出保存在 `preview.log`，可以从仓库根目录运行：

```powershell
$login = Select-String -LiteralPath '.\dsh-plugin\.dev\preview.log' -Pattern '^dsh web: (.+)$' | Select-Object -Last 1
Start-Process ($login.Matches[0].Groups[1].Value.Trim())
```

开发预览默认使用 DSH CLI `0.2.2-rc.5`，可以通过 `ACEFLOW_DSH_CLI` 指定本地 DSH 的 Node 入口。先在 DSH 的账号或模型设置添加可用凭据，再使用原生模型选择器查看当前可用的模型目录。

打开一个工作区的主对话，在 **工作流看板** 选 **项目概览** 体验两个并行节点、裁决和人工审批。也可以选中主角色后在对话中描述任务，让主 Agent 草拟 YAML，再从看板审阅并启动。使用 DSH 右栏原生控件放大看板。DSH 节点的子对话可在看板右栏或 DSH 的成员入口打开。

主 Agent 和工作流节点使用 DSH 原生模型目录。在 DSH 的 **设置 → 模型** 添加并配置 `openai-codex`、`openai` 或 `anthropic`，然后在对话的模型选择器或工作流节点审阅中选择模型与推理强度。Codex 帐号登录通过 `openai-codex` 的 DSH 原生设置完成。OpenAI API Key 由 `openai` 配置，Anthropic API Key 由 `anthropic` 配置。

## 开发预览中的左侧子会话

左侧工作区会话行的展开入口依赖 DSH 宿主的 `sidebar.session.row.frame` 插槽。使用 DSH 源码构建预览时，在 DSH 的 `dsh-v0.2.2-rc.5` checkout 应用 [会话行宿主补丁](host-patches/dsh-session-row-frame.patch)，重新构建宿主，再将 `ACEFLOW_DSH_CLI` 指向该构建的 Node CLI 入口。

运行工作流后，在左侧展开父会话，点击带真实 DSH 会话的子 Agent 应打开该子对话。工作区分组和「在一个列表中」两种模式共用同一个父会话行。公开发行的 DSH Desktop `0.2.2-rc.5` 可继续从父会话顶部的原生子 Agent 菜单和工作流看板打开子对话。
