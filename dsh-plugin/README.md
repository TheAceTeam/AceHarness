# ACEHarness DSH 插件

在 DeepSeek Harness 中用角色组织多智能体协作，编辑并复用 LangX / YAML 状态机工作流，通过对话侧栏跟踪任务、依赖和阻塞。

## 安装 0.1.0

在 DSH Desktop 的「插件 → 添加插件」中选择本地文件，安装 [dsh-plugin-aceharness-0.1.0.tgz](https://gitcode.com/Cangjie-SIG/ACEHarness/releases/download/aceharness-v0.1.0/dsh-plugin-aceharness-0.1.0.tgz)。已在 DSH `0.2.2-rc.5` 上验证安装。

## 开发预览

下方命令在 [feat/dsh-aceflow](https://gitcode.com/Cangjie-SIG/ACEHarness/tree/feat/dsh-aceflow) 分支运行。插件构建会引用该分支上的 ACEHarness 组件。


从 ACEHarness 仓库根目录运行：

```powershell
npm install
npm install --prefix dsh-plugin
npm run --prefix dsh-plugin dev
```

启动后在 DSH 左侧栏打开 **角色** 查看角色卡片。点击 **用 Creator 创建** 会打开 DSH 原生 Creator 会话，通过对话整理角色定义；确认保存后，角色会出现在卡片库中。卡片支持修改名称、说明、提示词、技能和头像，也可以删除角色。角色按稳定的分类 ID 保存，展示使用产品设计、技术工程、数据智能、内容创作等共享分类名称。旧角色的自定义分类会保留并显示。

在主对话顶部选择主角色。提供商、模型和推理强度使用 DSH 的模型目录与会话设置。角色保存身份、指令和技能，模型路由按会话或执行节点分配。开发 profile、角色和运行数据、编译产物位于 `dsh-plugin/.dev/`。保存源码会重新构建，DSH 会重新加载对应模块。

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

Codex 和 Claude 使用 DSH 对应提供商目录里每个模型声明的思考强度。配置重启开发预览后仍保留。自定义提供商的模型可以在 DSH 模型设置中为每个模型声明可用档位。

## 会话模式

- **OPC 模式**是启用插件后的新会话默认模式。主 Agent 复用或创建角色，按分工记录任务范围、依赖和验收条件，并行派发独立任务，按证据验收。侧边栏显示进度、任务角色和子会话入口，任务状态随会话保存。
- **工作流模式**让主 Agent 为任务编写状态机 DSL，为每个节点指定角色和 DSH 模型。工作流校验通过后，在对话中预览状态图并审阅节点分配。用户可以更换角色、模型与推理强度，也可以要求 Agent 修改方案。用户确认当前草稿版本后才启动。每批完成、等待审批、执行中断或运行结束时，主 Agent 会根据运行记录主动汇报，也可以直接询问当前进度。可从会话侧边栏或 **工作流看板** 跟踪运行并打开子对话。
- **标准模式**和 **Creator** 仍可手动选择。也可以在 **工作流看板** 选 **项目概览**，审阅并启动示例工作流。

主 Agent 和工作流节点使用 DSH 原生模型目录。在 DSH 的 **设置 → 模型** 添加并配置 `openai-codex`、`openai` 或 `anthropic`，然后在对话的模型选择器或工作流节点审阅中选择模型与推理强度。Codex 帐号登录通过 `openai-codex` 的 DSH 原生设置完成。OpenAI API Key 由 `openai` 配置，Anthropic API Key 由 `anthropic` 配置。

DSH 官方 CLI 子 Agent 使用本机登录。可在终端通过 `codex login` 或 `claude auth login` 登录。AceFlow 首次设置会分别显示本机 CLI 登录状态和 DSH 模型凭据状态。

## 源码结构

- [`src/index.ts`](src/index.ts) 是 DSH 宿主入口，组装角色服务、工作流引擎、工具和本地 API。
- [`src/host/`](src/host) 对接 DSH 模型与子 Agent，处理角色持久化、本地 HTTP 和事件流。[工作流模块](src/host/workflow) 负责 DSL 编译、执行、审阅和版本保存。[任务模块](src/host/opc) 负责角色任务的派发、验收和持久化。
- [`src/client/index.tsx`](src/client/index.tsx) 注册 DSH 界面插槽和会话导航。[浏览器端源码](src/client) 按角色、工作流、模型选择器、首次设置、侧边栏和主题组织，各功能的样式与组件放在一起。
- [`src/shared/`](src/shared) 存放浏览器端与宿主共用的角色数据、工作流类型和事件格式。
- [`scripts/`](scripts) 负责开发预览、构建和桌面打包。[静态资源](assets) 包含图标、头像和流程图字体。构建产物通过包根目录的 `index.js` 和 `client.js` 对接 DSH。

## 侧边栏中的 Agent

AceFlow 使用 DSH `0.2.2-rc.5` 的 `sidebar.session.row.trailing` 插槽显示子 Agent 数量和展开入口。工作区分组和「在一个列表中」都会默认展开有子 Agent 的会话，也可以手动收起。子 Agent 显示任务指派的角色头像，点击可进入对应对话。Agent 创建角色时会从头像库选择一个头像并随角色保存。没有子 Agent 时，悬停或用键盘聚焦会话行可看到「无活跃子 Agent」。

顶部的 Agent 动态可筛选运行中、待处理和未读完成的会话。点击动态条目会跳到对应会话。
