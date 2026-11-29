# 统一画布、轻量工作流与 Agent 市场详细设计

Updated: 2026-11-29

## 1. 目标和设计结论

本设计解决三个相互关联的问题：

1. 轻量工作流从“一个 Agent 加任务清单”扩展为可视化的多节点、多 Agent、脚本编排，并支持分支、汇合和真实并发。
2. 状态机编辑器采用同一套画布视觉和交互，但保留状态内多步骤、并发、审核和状态转移能力。
3. 轻量工作流可以把另一个轻量工作流或状态机工作流作为 `Subworkflow` 节点调用。
4. 在 Agent 页面内增加 Agent 市场，支持从代码仓库搜索、安装、更新和回滚 Agent；技能市场仍然只负责 Skill。
5. 增加 `aceharness-skill-to-workflow`，把满足条件的流程型 Skill 转换成可审阅的轻量工作流，并把运行节点、任务清单、证据和产物投影到现有看板。

核心结论是：**统一编辑器和画布数据结构，把状态机作为唯一运行语义。轻量只是状态机超集能力的简化编辑入口，画布通过编译器生成状态机配置和不可变运行快照；不新建轻量专用运行时。**

本阶段只确定协议、边界、迁移方式和实施任务，不修改业务代码。

## 2. 当前实现基线

### 2.1 轻量工作流

当前轻量模式由 `src/lib/workflow/lightweight.ts`、`src/lib/ai/workflow-creation-items.ts` 和 `src/lib/core/schemas.ts` 共同约束：

- 旧轻量配置只有一个状态、一个 Agent 步骤且没有状态转移。
- 旧轻量配置会破坏性迁移为新的 Canvas/state-machine 配置。新的轻量入口不再使用旧的单步骤 schema 约束。
- 新轻量图支持 Agent、Script、Subworkflow、Branch、Join 和并发分支。
- 自动带有 `aceharness-tasklist` 技能。
- 默认启用 Supervisor。每个 Agent 节点可以开启审查，审查开启后 Supervisor 在节点完成后输出 0–100 分数和理由，低于 60 分触发有限迭代。
- 任务由任务清单动态拆分、调度和验收。

编辑页 `LightweightWorkflowDesignPanel` 当前只编辑一个 Agent 和一段任务描述。它更接近“任务清单入口”而不是流程图。

当前轻量运行已经有 `LightweightTaskBoard`、`LightweightTaskExecutionGraph` 和任务证据适配器，可展示真实 Agent 活动、任务依赖、串并行关系和完成度。新设计应扩展这条证据链，而不是另建看板状态系统。

### 2.2 状态机工作流

状态机已经有目标能力的执行基础：

- 多状态和多步骤。
- Agent、Script、Subworkflow。
- 状态转移和转移条件。
- 状态内并行组和并发元数据。
- 状态级审核/对抗策略。
- 现有 React Flow 图形面板和节点检查器。

因此轻量升级的重点是表达和编译。新图直接复用状态机的状态转移、并行组、Join policy、Subworkflow 和执行快照能力。已有状态机配置不经过轻量迁移，也不改变其运行语义。

### 2.4 Supervisor 审查与迭代

轻量工作流的 Supervisor 服务属于轻量编辑入口的默认运行设置。每个 Agent 节点增加 `reviewEnabled` 开关，新建节点默认关闭，关闭时保持普通节点完成语义，开启时在节点完成后执行一次 Supervisor 评审。默认最多迭代 3 轮，连续 2 轮没有实质进展时升级。

评审结果至少包含：

- `score`，范围为 0–100。
- `reason`，说明分数依据和缺失证据。
- `nextIterationPrompt`，指出下一轮应修改的具体目标。
- `decision`，取 `complete`、`iterate` 或 `escalate`。

评审提示词应明确要求 Supervisor：基于当前节点产物、任务证据和验收标准评分；优先指出一到三个最有影响的改进动作；证据满足最低验收标准时给出 `complete`；只有存在可修复且影响结果的缺陷时给出 `iterate`；无法判断时说明缺失证据并给出一次可执行的补证动作。提示词不得要求“绝对正确”、无限补充背景或把一般性建议当成阻塞条件。

分数低于 60 时进入下一轮，分数达到 60 时允许节点完成。为了避免循环，节点必须有最大迭代次数、单轮进展指纹和升级路径。达到上限、连续两轮没有实质变化或 Supervisor 无法基于证据评分时，运行转为人工处理或失败状态。评审提示词应要求具体、可验证、可执行的反馈，并允许在证据充分时直接完成。

### 2.3 参考组件的可复用部分

粘贴的 `interactive-workflow-blueprint` 组件提供了适合作为视觉参考的结构：

- 点阵画布。
- 带图标、类型标签、说明和工具标签的节点卡片。
- 节点选中态和边连接态。
- 右侧 `Connection stack`，可将动作添加到当前节点后面。
- 底部缩放、适应画布、暂停动画和节点/连接数量。
- 选中节点后的编辑区。

它使用 `@xyflow/react`，而当前仓库使用 `reactflow`。实施时应保留现有主技术栈和 React Flow Provider，只迁移交互结构、卡片布局、连接栈和视觉 token。

## 3. 统一画布数据结构

### 3.1 分层

画布数据分三层：

```text
Canvas Document（可编辑、带位置）
        ↓ 编译/校验
Canvas IR（稳定、与运行时字段对应）
        ↓ 适配
Existing Workflow Config（现有 YAML/runtime）
```

Canvas Document 允许编辑器持有布局和展示信息；Canvas IR 只保留执行需要的图结构；现有 YAML 仍然是运行时兼容输出。

### 3.2 推荐结构

以下是设计级 TypeScript 形状，字段名在 Task 01 中冻结后再实现：

```ts
type CanvasExecutionProfile = 'state-machine-canonical';

type CanvasNodeKind =
  | 'start'
  | 'agent'
  | 'script'
  | 'subworkflow'
  | 'branch'
  | 'join'
  | 'end';

interface WorkflowCanvasDocument {
  schemaVersion: 1;
  executionProfile: CanvasExecutionProfile;
  nodes: WorkflowCanvasNode[];
  edges: WorkflowCanvasEdge[];
  groups?: WorkflowCanvasGroup[];
  metadata?: {
    title?: string;
    description?: string;
    viewport?: { x: number; y: number; zoom: number };
    updatedAt?: string;
  };
}

interface WorkflowCanvasNode {
  id: string;
  kind: CanvasNodeKind;
  title: string;
  description?: string;
  position: { x: number; y: number };
  size?: { width: number; height: number };
  executionRef?: { stateId?: string; stepId?: string };
  agent?: {
    name: string;
    model?: string;
    effort?: string;
    skills?: string[];
    reviewEnabled?: boolean;
    supervisor?: {
      scoreThreshold?: 60;
      maxIterations?: number;
      noProgressLimit?: number;
      onExhausted?: 'escalate' | 'fail' | 'continue';
    };
  };
  subworkflow?: {
    workflowRef: string;
    workflowMode: 'lightweight' | 'state-machine';
    version?: string;
    snapshotPolicy?: 'latest-compatible' | 'pin-version' | 'pin-content-hash';
    inputMapping?: Record<string, string>;
    outputMapping?: Record<string, string>;
    onFailure?: 'stop' | 'continue' | 'transition';
  };
  script?: {
    interpreter: string;
    command: string;
    workingDirectory?: string;
    timeoutSeconds?: number;
    onFailure?: 'stop' | 'continue' | 'transition';
  };
  branch?: { expression?: string; outputNames: string[]; concurrent: true };
  join?: { policy: 'all' | 'any' | 'quorum' | 'manual'; quorum?: number; timeoutSeconds?: number };
  visual?: {
    category?: 'trigger' | 'agent' | 'integration' | 'review' | 'delivery';
    icon?: string;
    tags?: string[];
    collapsed?: boolean;
  };
}

interface WorkflowCanvasEdge {
  id: string;
  source: string;
  target: string;
  kind?: 'default' | 'success' | 'failure' | 'condition' | 'always';
  label?: string;
  condition?: string;
  order?: number;
}

interface WorkflowCanvasGroup {
  id: string;
  kind: 'state' | 'parallel';
  title: string;
  nodeIds: string[];
  stateRef?: string;
  reviewPolicy?: unknown;
  executionMode?: 'sequential' | 'parallel';
  position?: { x: number; y: number };
}
```

`visual.category` 只负责卡片风格和筛选，不改变执行语义。比如一个 Agent 可以被展示为“Review”，但运行时仍然是 Agent 步骤。

### 3.3 配置存储建议

新工作流以 Canvas Document 保存编辑模式和布局，编译后的运行快照统一使用 `workflow.mode: state-machine`。轻量只是创建和编辑时的低配置入口，状态机是运行语义的超集。旧 `workflow.mode: state-machine` 配置继续按原 schema 和入口运行，旧 lightweight 配置在读取或首次保存时执行一次破坏性迁移。

Canvas Document 示例：

```yaml
workflow:
  mode: lightweight                    # 编辑入口标识
  canvas:
    schemaVersion: 1
    executionProfile: state-machine-canonical
    nodes:
      - { id: start, kind: start, title: 开始, position: { x: 0, y: 0 } }
      - { id: agent, kind: agent, title: 执行, position: { x: 120, y: 0 }, agent: { name: generalist }, reviewEnabled: false }
      - { id: end, kind: end, title: 完成, position: { x: 240, y: 0 } }
    edges:
      - { id: e1, source: start, target: agent }
      - { id: e2, source: agent, target: end }
```

编译后的运行配置示例：

```yaml
workflow:
  mode: state-machine
  states: [...]                         # 由 Canvas IR 编译
  concurrency: {...}
  supervisor: {...}
```

旧 lightweight 配置没有 `canvas` 时，迁移适配器生成 Start → Agent → End，并写入 canonical state-machine 配置。旧 lightweight 的单步骤校验、隐式运行路径和旧 profile 不再作为新配置约束。旧 state-machine 配置没有 `canvas` 时继续按原记录读取、保存、运行和恢复。

## 4. 轻量与状态机的映射关系

### 4.1 轻量旧配置到画布

```text
旧 lightweight state
  └─ 唯一步骤 Agent

转换为：
Start → Agent(tasklist skill) → End
```

旧状态的名称、描述和步骤任务分别作为图标题、Agent 节点说明和任务内容。`aceharness-tasklist` 保留为 Agent 节点的必需技能标签。

### 4.2 轻量新图到运行配置

新轻量图使用以下约束：

- 恰好一个 Start 和一个 End。
- 所有节点可达。
- 图可以包含有向无环的分支和汇合。分支表示并发 fan-out，汇合携带 `all`、`any`、`quorum` 或 `manual` Join policy。
- Agent 节点可配置不同 Agent。
- Script 节点复用现有脚本配置，但先按顺序执行。
- Subworkflow 节点可以引用一个轻量或状态机工作流，并作为一个有独立 run 边界的节点执行。它可以位于并发分支中。
- 分支内节点按状态机并行组真实并发执行，汇合只在其 Join policy 满足后继续。失败策略、超时和人工汇合沿用状态机语义。

Subworkflow 的第一阶段约束：

- 父工作流只看到子工作流的输入、输出、状态和结果，不直接编辑子工作流内部节点。
- 子工作流按配置版本或内容 hash 固定快照，不能因为子工作流后来被编辑而改变已经启动的父 run。
- 父子之间通过显式 `inputMapping` 和 `outputMapping` 传值，不共享隐式上下文变量。
- 子工作流失败由节点自己的 `onFailure` 决定；不能把子工作流内部的失败步骤伪装成父图普通节点。
- 依赖图必须无环，并且运行时有最大嵌套深度，防止 A → B → A 或无限嵌套。

画布图编译为状态机配置快照。运行记录保存编译后的节点映射，原始画布后续修改不会影响当前运行。

### 4.3 状态机配置到画布

```text
State A ───────→ State B
  ├ Step A1       ├ Step B1
  ├ Step A2       └ Step B2
  └ Parallel Group
```

映射规则：

- 每个 state 映射为一个 `state` group。
- state 的 steps 映射为 group 内的 Agent、Script 或 Subworkflow 节点。
- state transition 映射为 group 之间的边。
- `reviewPolicy` 保存在 group 上，不下沉成普通 Agent 节点。
- `parallelGroup` 和 `concurrency` 映射为 group 内的并行泳道或并行容器。
- 状态的 initial/final 标志映射为 group 的入口/出口标记。

状态机内部的 Subworkflow 也保持为一个独立节点；如果它位于并行组中，仍由现有并行/并发规则调度，不在画布适配阶段展开其内部图。

状态机画布可以显示复杂信息，但不能把 group 展平后丢失状态级策略。

### 4.4 统一编译边界

编译器至少需要提供：

- `canvas -> state-machine config/snapshot`。
- `legacy lightweight config -> canvas`。
- `legacy state-machine config -> canvas`。
- `canvas validation`。
- Subworkflow 引用解析、版本/内容 hash 固定、输入输出映射和嵌套环检测。
- 节点 ID 与 state/step ID 的稳定映射。

实现必须以 `canvas -> state-machine config/snapshot` 为唯一可运行路径，不再定义 lightweight 专用执行计划。

编译失败必须返回节点级错误和边级错误，编辑器可以定位到具体卡片或连接线，不能只显示一个通用“配置无效”。

## 5. 画布编辑器设计

### 5.1 统一外壳

建议抽出 `WorkflowCanvasShell`，由轻量和状态机提供节点、边、检查器和能力开关：

- 顶部：名称、模式标签、保存状态、撤销/重做、校验、运行、导入导出。
- 中间左侧：React Flow 点阵画布。
- 中间右侧：节点/连接操作栈。
- 底部：缩放、适应画布、自动布局、帮助、节点和连接数量。
- 下方或右侧检查器：当前节点、边或状态 group 的属性。

### 5.2 轻量模式

默认显示：

- Agent。
- Script。
- Subworkflow（选择轻量或状态机工作流，并显示模式徽标）。
- Start / End。

隐藏或延后显示：

- 状态级审核策略。
- 状态级并发配置。
- 复杂转移脚本。

轻量模式仍可保留任务清单技能，但它是 Agent 节点能力，不再是整个工作流的拓扑模型。Subworkflow 节点只显示子工作流摘要、模式、版本和输入输出映射，不在当前画布中展开子图。

### 5.3 状态机模式

- 状态显示为可折叠 group/container。
- group 标题显示状态名称、审核策略和状态级错误。
- group 内展示步骤卡片。
- group 之间显示转移边。
- 并行步骤显示在 group 内的泳道或并行容器。
- 选中 group 时检查器显示状态属性；选中子节点时显示步骤属性。

### 5.4 组件适配原则

参考组件的 `initialGraph`、`apps`、`onChange` 和 `Connection stack` 思路，但适配成现有仓库的数据和组件：

- `initialGraph` 对应从配置适配出的 Canvas Document。
- `apps` 对应 Agent、脚本模板和未来的集成动作，不直接使用外部应用 logo URL。
- `onChange` 进入现有工作流配置保存/校验流程。
- 节点图标使用现有图标系统或本地资源。
- 样式使用现有 Tailwind/CSS token，避免组件内部大段独立 CSS 和 demo 状态。
- 继续使用现有 `reactflow` 版本、Provider 和事件模型。

## 6. Agent 市场仓库规范

Agent 市场的产品入口位于 Agent 页面，与本地 Agent 管理并列或使用页面内 Tab：

```text
Agent 页面
├─ 我的 Agent / 已安装
└─ Agent 市场
```

技能市场不增加 Agent 资源 Tab，也不把 Agent 搜索结果混入 Skill 搜索。市场 Provider、来源配置、下载校验、安装事务和回滚可以复用现有市场基础设施，但页面状态、文案、筛选和安装目标都属于 Agent 页面。

### 6.1 市场来源

现有市场来源配置扩展为可声明资源类型：

```ts
interface MarketplaceSourceConfig {
  id: string;
  label: string;
  protocol: 'matrix' | 'skillhub' | 'catalog' | 'git-repo';
  url: string;
  ref?: string;
  manifestPath?: string;
  resourceTypes: Array<'skill' | 'agent'>;
  builtin: boolean;
}
```

`git-repo` 首期支持公开 HTTPS 仓库，仓库地址、ref 和 manifest 路径由来源配置提供。私有仓库认证可以沿用市场来源凭据机制，但不把 token 写入 URL。

### 6.2 仓库目录和清单

仓库根目录默认包含 `aceharness-market.yaml`：

```yaml
kind: agent-market
schemaVersion: 1
name: example-agents
version: 1.0.0
description: Example Agent repository

agents:
  - id: compiler-reviewer
    path: agents/compiler-reviewer.yaml
    version: 1.2.0
    description: Review compiler issues and propose fixes.
    tags: [compiler, review]
    skills:
      - power-gitcode
```

Agent 文件使用现有 Agent Schema 支持的字段，例如 `name`、`team`、`roleType`、`engineModels`、`activeEngine`、提示词、能力、约束和技能引用。清单中的 `id` 是仓库内稳定身份；运行时 `name` 是本地 Agent 名称。

可选目录：

```text
aceharness-market.yaml
agents/*.yaml
skills/README.md       # 仅声明依赖，不自动覆盖本地 Skill
assets/                # 非可执行展示资源
```

### 6.3 安装和更新

安装流程：

1. 读取仓库清单并校验 schema/version。
2. 分页展示 Agent，显示版本、标签、依赖和来源。
3. 下载清单声明的文件，执行路径穿越、文件数量、文件大小和 YAML schema 校验。
4. 生成预览，标出本地同名 Agent、依赖 Skill 和可能的覆盖范围。
5. 写入临时目录，验证通过后原子替换。
6. 记录来源 URL、ref、commit hash、manifest hash、版本和安装时间。
7. 失败时恢复备份。

更新流程需要区分三类状态：

- 远端更新且本地未修改：允许一键更新。
- 远端更新且本地有修改：先显示 diff，再选择替换、保留本地或取消。
- 本地 Agent 未登记来源：视为本地配置，不能静默替换。

### 6.4 安全边界

- 只允许 HTTPS 来源。
- 默认不执行仓库脚本和 post-install hook。
- 禁止路径穿越和符号链接逃逸目标目录。
- 限制归档大小、文件数量和单文件大小。
- Agent YAML 必须通过现有 schema 和业务约束校验。
- Skill 依赖只做声明和显式安装，不自动覆盖用户已有技能。
- 记录 provenance，支持回滚和卸载保护。

### 6.5 Agent 页面 UI

Agent 页面保留现有本地 Agent 管理能力，并增加 Agent 市场 Tab 或二级视图：

- 本地 Agent：编辑、启用、删除、导入导出。
- Agent 市场：搜索、分页、来源筛选、预览、安装、更新、对比。
- 来源管理：在 Agent 市场上下文中管理 Agent 仓库来源；Skill 市场来源不自动出现在这里，除非来源明确声明支持 Agent。

Agent 卡片增加：版本、来源仓库、依赖、安装状态、更新状态、预览、安装、更新、对比。已安装 Agent 在本地列表显示“本地/市场来源/版本/可更新”信息。

## 7. Skill 转换与看板

### 7.1 aceharness-skill-to-workflow

在已安装 Skill 的详情提供“转换为工作流”，读取 SKILL.md 和用户选定的包内引用，进入现有创建流程并生成 Canvas Document 草案。可选的 `workflow` frontmatter 可声明输入、输出和验收要求。纯知识类 Skill 给出不适合转换的原因。正文推断逐项标记来源章节、推断或缺失，按可验收阶段划分 Agent、Script、Branch、Join 或引用明确的子工作流节点。阶段内动态拆解仍由 Agent 节点的任务清单承担。无法表达的循环或缺失条件标记为待补充。

草案展示节点、输入输出、依赖、脚本内容和待补充项。转换时只读取源材料，执行走确认保存后的正常运行入口。缺少必填配置的草案无法运行。生成结果走手工创建图的同一套校验和编译。

`workflow.canvas.source` 记录 Skill 稳定标识、可用的版本和来源、参与转换的文件及其内容摘要、转换协议版本。节点可记录来源文件及章节。打开或主动检查时比较摘要，显示来源变更或缺失，提供差异预览及重新生成草案。已有人工调整的工作流和运行快照保持原样。若运行仍依赖该 Skill，缺失或不兼容的依赖由运行前校验报告。

### 7.2 工作台看板

沿用现有 Markdown 看板入口，不扩展出第二套运行投影。轻量工作流和 Skill 转换流程通过提示词要求子 Agent 生成结构稳定的 Markdown，看板布局由 Markdown 标题、表格、状态标记和证据链接表达。画布只负责设计和运行入口，运行看板不复制 React Flow。

Markdown 至少包含：

- 工作流和当前运行摘要。
- 节点、分支、汇合和 Join policy 状态。
- Agent 节点任务清单、证据、日志和产物引用。
- Supervisor 分数、理由、迭代轮次、下一轮目标和升级结果。
- 脚本失败、子运行、重试、缺失证据和人工处理标记。

提示词必须允许子 Agent 在证据充分时完成，不得要求无限补充材料。Markdown 更新应按运行和节点标识定位区块，避免重复事件导致内容串联。现有 Markdown 渲染、历史读取和运行入口负责展示与跳转。

## 8. 校验和闭环

画布校验包括：

- 一个 Start、一个 End。
- 所有节点可达且没有悬空边。
- 轻量 DAG 无环。
- Join 的输入和输出完整。
- Agent 存在且可被工作流选择。
- Script 的解释器、命令、工作目录和失败策略完整。
- Subworkflow 引用存在、模式匹配、版本/快照可解析、输入输出映射完整，且依赖图无环并未超过嵌套深度。
- 节点输入引用已定义输出。
- 状态机 group 的 state 引用、转移目标、终态和审核策略合法。

运行前编译并保存执行快照；运行中只读取快照。编辑器报错要能定位节点、边、group 和字段路径。

## 9. 分阶段交付

1. 冻结 Canvas IR、存储字段、ID 策略和迁移规则。
2. 实现旧配置适配器和编译边界，但先保持现有运行行为。
3. 让轻量通过 state-machine canonical config 支持多 Agent、Script、Subworkflow、Branch、Join 和真实并发。
4. 加入轻量默认 Supervisor、Agent 审查开关、0–100 评分、60 分迭代阈值和有限升级策略。
5. 让状态机映射到相同画布，并保留 group/并发/审核语义。
6. 建设共享 React Flow 画布和右侧检查器，适配两个参考组件的视觉与交互结构。
7. 建设公开 Git 仓库 Agent 市场的搜索、安装、更新和回滚，并固定 Workbuddy 专家 YAML fixture。
8. 接入 Skill 转换草案和来源差异，使用提示词生成 Markdown 运行看板。
9. 验证配置迁移、嵌套执行、分支汇合并发、Supervisor 迭代、Markdown 重放、市场安装和回滚。

## 10. 主要风险

- 把轻量直接改成状态机 YAML 会让两种模式的边界消失；通过 Canvas IR 和编译边界隔离。
- 画布布局和运行配置混在一起会导致运行中被编辑影响；运行必须保存快照。
- Agent 市场直接覆盖本地 YAML 会损坏用户配置；必须使用 provenance、diff、备份和显式替换。
- 一开始就支持任意环路会让执行语义无法验证；第一阶段支持 DAG 分支、汇合和真实并发，并限制循环只来自 Supervisor 的有界迭代。
- 直接复制参考组件会引入第二套 React Flow API；只迁移视觉和交互结构。
- 子工作流展开过早会造成图爆炸和运行边界丢失；第一阶段只显示为可配置节点，内部图在子工作流自己的编辑页查看。
