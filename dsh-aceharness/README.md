# ACEHarness · DeepSeek Harness 插件

把 DSH 对话升级为可规划、可执行、可跟踪的多 Agent 工程工作台。主 Agent 组织角色与任务，工作流引擎负责依赖、并发和状态流转，实时看板呈现协作进度。

![ACEHarness 工程任务闭环](https://raw.gitcode.com/Cangjie-SIG/ACEHarness/files/main/public/readme.png)

## 功能亮点

- **角色驱动协作**：在角色画廊创建和维护专家角色，按分类管理头像、指令与已有 Skills。主 Agent 和工作流节点都使用已保存角色。
- **LangX 工作流设计**：主 Agent 将任务写成 LangX，再编译为可运行的 FSM/YAML。流程可细化任务、交付物、验收条件、依赖、并发、设计锁和审批。
- **模型按节点分配**：复用 DSH 的 Provider、模型与推理强度选择器。审阅流程时可为每个节点调整角色、模型和 effort。
- **实时协作看板**：状态图与任务列表同步工作流状态、依赖关系、阻塞记录和 Agent 活动；可从侧边栏展开子 Agent 并进入对应对话。
- **工作流保存与复用**：手动保存流程定义，在资料库编辑 LangX 或 YAML，预览状态图，再用新对话启动一轮执行。
- **DSH 原生子 Agent**：接入 DSH Codex 和 Claude Code 子 Agent，沿用本机登录、会话和工具能力。

## 安装

在 DSH Desktop 的「插件 → 添加插件」中选择 [dsh-aceharness-0.1.2.tgz](https://gitcode.com/Cangjie-SIG/ACEHarness/releases/download/aceharness-v0.1.2/dsh-aceharness-0.1.2.tgz)。

如果已安装旧版 `dsh-plugin-aceflow`，请先在插件管理中停用旧插件，再添加并启用 `dsh-aceharness`，然后重启 DSH Desktop。两个插件共用本机的角色和工作流数据目录。

## 开发预览

从 ACEHarness 仓库根目录运行：

~~~powershell
npm install
npm install --prefix dsh-aceharness
npm run --prefix dsh-aceharness dev -- --port 4707 --no-open
~~~

启动后在 DSH 左侧栏打开「角色」查看角色画廊。点击「用 Creator 创建」会开启 DSH 原生 Creator 对话，确认保存后新角色会出现在画廊中。角色卡片支持修改名称、说明、提示词、Skills 和头像，也可以删除。角色按分类管理，展示共享的产品设计、技术工程、数据智能、内容创作等分类。

主对话顶部可选择主角色。Provider、模型和推理强度使用 DSH 模型目录与会话设置。工作流草稿经 LangX 编译后会在对话中打开审阅卡片，确认节点安排后即可启动。执行期间可通过会话侧栏或工作流看板查看状态、任务依赖和 Agent 活动。

主 Agent 与工作流节点使用 DSH 原生模型目录。在 DSH「设置 → 模型」配置 openai-codex、openai 或 anthropic，然后在对话模型选择器或工作流节点审阅中选择模型与推理强度。Codex 账号登录使用 openai-codex 的 DSH 原生设置。OpenAI API Key 由 openai 配置，Anthropic API Key 由 anthropic 配置。

DSH 官方 CLI 子 Agent 使用本机登录。可在终端通过 codex login 或 claude auth login 登录。首次设置会显示本机 CLI 登录状态和 DSH 模型凭据状态。

开发预览默认使用 DSH CLI 0.2.2-rc.5。可设置 ACEHARNESS_DSH_CLI 指向本地 DSH Node 入口。保存源码会自动重新构建，DSH 会重新加载对应模块。

~~~powershell
npm run --prefix dsh-aceharness check
npm run --prefix dsh-aceharness pack:desktop -- "$env:USERPROFILE/Downloads/ACEHarness"
~~~

使用 --no-open 启动时，开发预览会在终端输出登录地址。也可以从仓库根目录读取地址：

~~~powershell
$login = Select-String -LiteralPath '.\dsh-aceharness\.dev\preview.log' -Pattern '^dsh web: (.+)$' | Select-Object -Last 1
Start-Process ($login.Matches[0].Groups[1].Value.Trim())
~~~

## 会话模式

- **OPC 模式**：主 Agent 复用或创建角色，按分工记录任务范围、依赖和验收条件，并行派发独立任务。侧边栏展示任务进度、负责角色和子会话入口，状态随会话保存。
- **工作流模式**：主 Agent 为任务编写状态机 DSL，为每个节点指定角色和 DSH 模型。用户可以调整角色、模型与推理强度，也可以提交文字意见修改方案。确认当前草稿版本后启动，执行期间可在侧边栏和工作流看板跟踪运行并打开子对话。
- **标准模式与 Creator**：可在会话中选择标准模式或 Creator，也可从工作流看板打开项目概览示例。

Codex 和 Claude 使用 DSH 提供商模型目录中声明的推理强度。自定义提供商可以在 DSH 模型设置中为每个模型声明可用档位。修改模型设置后重启开发预览以刷新模型目录。

## 源码结构

- [src/index.ts](src/index.ts) 是 DSH 宿主入口，组装角色服务、工作流引擎、工具和本地 API。
- [src/host](src/host) 对接 DSH 模型与子 Agent，处理角色持久化、本地 HTTP 和事件流。[工作流模块](src/host/workflow) 负责 DSL 编译、执行、审阅和版本保存；[任务模块](src/host/opc) 负责任务派发、验收和持久化。
- [src/client/index.tsx](src/client/index.tsx) 注册 DSH 界面插槽和会话导航。[浏览器端源码](src/client) 按角色、工作流、模型选择器、首次设置、侧边栏和主题组织。
- [src/shared](src/shared) 存放浏览器端与宿主共用的角色数据、工作流类型和事件格式。
- [scripts](scripts) 负责开发预览、构建和桌面打包；[assets](assets) 包含图标、头像和流程图字体。构建产物通过包根目录的 index.js 和 client.js 对接 DSH。

## 侧边栏中的 Agent

ACEHarness 使用 DSH 的 sidebar.session.row.trailing 插槽显示子 Agent 数量和展开入口。子 Agent 显示任务指派的角色头像，点击可进入对应对话。顶部 Agent 动态支持筛选运行中、待处理和未读完成的会话，点击条目会跳到对应会话。
