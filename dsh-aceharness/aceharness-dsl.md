# ACEHarness 工作流 DSL v1 设计草案

ACEHarness 用声明式状态机描述 DSH 中的多 Agent 工作流。DSH Cordis 插件的 Host 服务负责校验定义、推进状态和持久化运行。每个工作流运行关联一个 DSH 主会话，本地子 Agent 通过 DSH 子代理服务启动。Client 从运行事件生成卡片和成员目录，用户可从成员入口打开其 DSH 会话。 [DSH 子代理](https://github.com/deepseek-ai/deepseek-harness/blob/841f76d3c51966375ebed9b25512ebce4ac02079/docs/subsystems/subagent.zh.md) · [DSH 右侧停靠面板](https://github.com/deepseek-ai/deepseek-harness/blob/841f76d3c51966375ebed9b25512ebce4ac02079/packages/client/ui-sidebar-right/README.zh.md)

## 示例

两个 Agent 分别实现 API 和复制链接入口，全部成功后由第三个 Agent 验收。裁决通过后等待人工审批。补充修改和审批驳回都会重新进入实现状态。

```yaml
version: 1
id: share-links
initial: implement
limits: { maxTransitions: 12 }
designLocks:
  - 分享链接使用仓库约定的 API，过期链接必须被拒绝。
deliverables:
  - outcome: 分享链接签发与过期校验
    producer: implement/api
  - outcome: 客户端复制入口
    producer: implement/ui
  - outcome: 分享流程联调验证记录
    producer: implement/verify

states:
  implement:
    steps:
      - parallel:
          id: build
          join: all
          branches:
            - id: api
              agent: dsh-dev
              task: 实现分享链接和过期校验。
              scope: 只修改分享 API 和对应服务端测试，沿用已确定的接口。
              deliverable: 签发和校验接口及回归测试。
              acceptance: 有效链接可访问资源，过期链接返回约定的错误码。
            - id: ui
              agent: dsh-ui
              task: 按约定接口实现复制链接入口。
              scope: 只修改客户端分享入口和对应测试。
              deliverable: 支持生成链接、复制和错误反馈的入口。
              acceptance: 复制结果与接口返回值一致，接口报错时界面可重试。
      - id: verify
        agent: dsh-review
        task: 验证分享流程，给出当前阶段裁决。
        scope: 核对两个前置任务的产物并运行联调验证。
        deliverable: 分享、复制、过期的验证记录。
        acceptance: 列出实际验证结果，按是否达成交付条件给出裁决。
        output: verdict
    on: { pass: approval, conditional_pass: implement, fail: failed }

  approval:
    approval: 确认验收结果
    on: { approved: done, rejected: implement }

  done: { final: success }
  failed: { final: failure }
```

## 字段与校验

| 项目 | v1 约定 |
| --- | --- |
| 文档格式 | YAML 1.2，单文档普通数据。`version` 固定为 `1`。编译时检查字段、类型和状态图，启动时解析 Agent 引用。拒绝重复键、未知字段、自定义标签和别名。 |
| 工作流 | `id` 标识定义，`initial` 引用一个已声明的非终态，`limits.maxTransitions` 是必填的正整数。`designLocks` 可声明已确认的设计约束，每个节点执行时都会收到。 |
| 交付目标 | 工作流模式的新草稿用 `deliverables` 列出可独立验收的成果。每项提供 `outcome` 和 `producer`，后者引用 `state-id/step-id`。独立成果分配给不同节点，同一个成果可以包含多个文件、验收证据和交接说明。协调 Agent 根据用户需求确定粒度，Host 校验产出节点引用和分配关系。 |
| 状态 | `states` 的键是状态 ID。执行态含 `steps` 和 `on`，审批态含 `approval` 和 `on`，终态只含 `final: success` 或 `final: failure`。 |
| 步骤 | 步骤用 `id`、`agent` 和 `task` 声明，`agent` 填写已保存角色的 ID。来自工作流模式的新草稿还需逐节点填写 `scope`、`deliverable` 和 `acceptance`，说明输入及边界、交付物和可验证的验收条件。旧定义可以省略这些字段。按列表顺序安排步骤和并行组，或用 `dependsOn: [step-a, step-b]` 显式声明依赖。并行组包含至少两个普通步骤。组与步骤 ID 在同一状态内唯一。 |
| 裁决 | 执行态最后一个步骤是带 `output: verdict` 的串行步骤，返回结构化结果。`verdict` 可为 `pass`、`conditional_pass`、`fail`，`evidence` 记录实际验收结果。此状态的 `on` 为三个裁决各声明一个目标。 |
| 审批 | `approval` 是显示给用户的审批说明，`on` 分别为 `approved` 和 `rejected` 声明目标。 |

图校验逐一检查转移目标，拒绝从 `initial` 不可达的状态，并要求每个非终态都有一条可达终态的路径。允许自环和显式回退。状态 ID、步骤 ID 和并行组 ID 使用小写字母、数字及连字符，以字母开头。启动前解析全部 Agent 别名，错误定位到相应字段路径。

模板中的 `agent: dsh` 表示待分配角色。主 Agent 可以用 `aceflow_workflow_choices` 获取角色 ID 和 DSH 提供商，带 `provider` 调用时读取该提供商的模型与推理强度。缺少合适角色时先用 `aceflow_create_role` 保存角色。工作流模式提交新草稿时用 `route: { provider, model, reasoningEffort }` 指定每个节点的路由，`reasoningEffort` 可省略。直接从工作流库复用的定义继承当前 DSH 主会话的模型，用户可在审阅时调整。

分配完成后，主 Agent 用 `aceflow_workflow_draft` 提交定义。审阅时用户可调整角色、模型和推理强度，也可提交书面修改意见让主 Agent 重写草稿。用户确认后 Host 保存运行、派发任务并打开对应的工作流看板。运行中的人工审批由 DSL 的审批态控制。执行中的实际阻塞和解决证据保存在运行记录，通过 `aceflow_workflow_blockers` 维护。

新草稿的多节点状态用 `dependsOn` 声明每个步骤的前置任务，其中 `[]` 表示可从第一 Wave 开始。也可使用显式 `parallel` 分组。已保存的定义按原有 DSL 规则读取。编译器按依赖层分配 Wave。每一 Wave 全部完成后进入下一 Wave，裁决步骤必须直接或间接依赖该状态的所有普通步骤。

## 执行与恢复

1. 一次运行只有一个当前状态。进入执行态后按 Wave 执行步骤。同一 Wave 的成员并行工作，均执行成功后进入下一 Wave。并行写入可以约定互斥的文件范围，或各自在独立 worktree 中执行并在验收前集成结果。
2. Host 校验最终裁决后，按 `on` 中的对应目标转移。业务裁决 `fail` 按定义路由。Agent 进程错误、模型输出缺失或格式错误使运行进入中断状态，保留已完成步骤供恢复使用。
3. 转移到同一个状态时也生成新的状态访问记录，按定义重新执行该状态的步骤。`maxTransitions` 统计已提交的转移，包含自环和进入终态的转移。达到上限后，下一次转移请求会中断运行，并显示原因。
4. 进入审批态时提交审批记录后等待用户。审批请求绑定本次状态访问和审批 ID，重复请求返回已记录的决定，过期审批请求被拒绝。到达终态后记录成功或失败。取消时停止尚在执行的 Agent，并在清理完成后记录取消。
5. 启动时保存通过校验的定义快照、内容哈希、角色配置及每个节点的执行路由。后续 Wave、状态回路和重试均使用同一份确认后的配置。事件按运行内递增序号记录，包含状态访问、步骤尝试、审批决定和可用的 DSH 会话 ID。
6. Host 重启后恢复当前状态和等待中的审批，并将重启时还在执行的运行标为中断。用户可以从看板进入关联的 Agent 会话，确认进度后重试。重试保留当前状态访问中已成功的步骤结果。

## 与 ACEHarness 的对应

ACEHarness 可复用的语义包括串行状态、状态内并行、最终裁决路由以及人工检查点。导入设计可将 `isInitial`、`isFinal` 和 `condition.verdict` 映射为 `initial`、`final` 和 `on`，将连续的 `parallelGroup` 步骤映射为 `parallel`。每个模板需明确成功和失败终态，以及状态、步骤和 Agent 的 ID 映射。导入器应指出超出 v1 的字段和语义。 [ACEHarness 状态机配置](../src/lib/core/schemas.ts) · [缺陷修复模板](../templates/workflows/issue-fix/1.0.0/workflow.yaml)

## 首版范围

首版以本地 DSH 子 Agent、`all` 汇合、裁决转移、审批和运行恢复为范围。验收时从主会话运行上述样例，查看两个成员的并行输出，刷新后找回运行，重启 Host 后继续审批。外部 ACP Agent 的实时会话、红蓝审查、子工作流、其他汇合策略和模板导入可在 v1 行为稳定后扩展。 [DSH ACP 子代理](https://github.com/deepseek-ai/deepseek-harness/blob/841f76d3c51966375ebed9b25512ebce4ac02079/packages/subagent/subagent-acp/README.zh.md)
