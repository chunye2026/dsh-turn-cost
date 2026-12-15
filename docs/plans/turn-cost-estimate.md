# 「本轮用量」增加人民币预估费用：方案评审稿

| 项目 | 内容 |
|---|---|
| 状态 | 自评审后修订（v1.1）；待外部评审，本文只做设计、尚未实施 |
| 版本 | v1.1 — 按[自评审记录](./turn-cost-estimate-review.md)修订 |
| 日期 | 2026-12-15 |
| 基线 | 本机运行的 DeepSeek Harness `0.3.0-rc.2`，`web` profile |
| 交付物 | 可评审、可实施、可验收的设计方案 |
| 预期结果 | 详细模式下，「本轮用量」弹窗的「输出」下方多一行「预估费用（人民币） ≈ ¥0.xxxx」 |

**阅读导航：** 第 1–3 节是结论、范围与现状约束；第 4–5 节是架构、接口、价目模型、算法与 UI；第 6–7 节是备选方案、影响面与分发前提；第 8–10 节是测试验收、风险与工作量；**第 11 节是需要评审拍板的 D1–D8**。

> **实施状态（2026-12-15）：** 已在本机 DSH `0.3.0-rc.2` 的 `web` profile 中按默认决策实现并安装，验证结果、与本文的实现偏差和未验证边界见[实施与验证记录](./turn-cost-implementation-report.md)与[补丁说明](../../patches/README.md)。

## 1. 摘要与建议

在**已完成轮次**的「本轮用量」弹窗里，用提供方实际上报的 token 数按模型费率估算本轮人民币花费，显示一行：

```text
预估费用（人民币）                         ≈ ¥0.0381
```

推荐方案由三部分组成：

1. **`@deepseek-ai/dsh-token-meter` 新增纯日志的 `turnTokenAttempts` 投影**。从会话级 `request/header` 为每次尝试归属路由并记录精确用量，解决多步骤、重试、切换模型时的分模型计价问题；现有弹窗使用的聚合函数与显示不变。
2. **`@deepseek-ai/dsh-client-ui-chat` 在用量弹窗内、现有 `<dl>` 之后开放一个列表槽位**。Chat 只提供扩展点和 `{ turn, usage }`，不认识价格、币种和费用插件。
3. **新增独立 bundle（工作名 `@local/dsh-turn-cost`）**：Host 半提供可配置价目表，Client 半通过会话投影读取逐次尝试、在槽位里计算并渲染费用行。投影和价目表不写入 Session 日志，不联网查询，不改现有用量口径。

一句话原则：**token 用量是事实，费用是带价格假设的派生视图。**

---

## 2. 目标、非目标与术语

### 2.1 目标

- 详细模式下，在已完成轮次的「本轮用量」弹窗中，于现有「输出」之后显示一行人民币预估费用。
- 按**每次模型尝试**的 `provider/model` 路由与精确 token 分桶计价，能正确处理多步骤、重试和一轮内切换路由。
- 金额可追溯到所用价目及算法；价目缺失时明确降级，不显示虚假的 0 或部分金额。
- 不改动现有 token 统计、弹窗里的其他行、Session 日志或用量记账语义；卸载费用插件后恢复原状。

### 2.2 非目标（V1）

- **不是账单、发票或扣费依据**。不替代提供方账单，不覆盖税费、赠送额度、合同折扣、账单取整。
- **不是调用前预测**，也不是生成中实时跳动的花费。只在轮次完成且用量可被证明完整时出现。
- 不做会话累计费用、预算提醒/拦截、历史费用账本。
- 不自动抓取官方价格、不查询实时汇率、不根据模型名猜测单价。
- 不改变「本轮用量」的显示条件：简洁模式、用量不完整或相互矛盾时，原本不显示的东西仍然不显示。

### 2.3 术语

| 术语 | 本文含义 |
|---|---|
| 本轮 / Turn | 从 `turn/start` 到 `turn/end` 的一个完整轮次 |
| 尝试 / Attempt | 一轮内一次实际发起的模型请求；同一 `step` 的重试也算新的尝试 |
| 分桶 | `uncachedInputTokens`（未缓存输入）、`cacheReadTokens`（缓存读取）、`cacheWriteTokens`（缓存写入）、`outputTokens`（输出） |
| 价目表 / Price book | 从 `${provider}/${model}` 路由到四个人民币单价的配置数据 |
| 预估费用 | 按当前价目表对精确 token 用量计算出的参考值，不是账单金额 |

---

## 3. 现状核实与硬约束

以下事实来自本机 `0.3.0-rc.2` 安装的包源码、文案与实际生效的插件列表，而不是其他版本或猜测。

| 事实 | 对设计的约束 |
|---|---|
| 「本轮用量」详情由 Chat 包内的 `TurnUsagePanel` 渲染，目前是写死在 `TurnTailNodeView` 里的组件调用；弹窗内部没有可插槽位，它只拿到 `usage` 和文案函数 `t`。 | 想在弹窗**里面**加行，必须先给 Chat 加一个扩展点；纯动态插件无法直接往里面插内容。 |
| 弹窗里的 `tokenUsage` 由 `deriveTurnTokenUsage` 从本轮持久事件重放得到。它把整轮所有尝试累加，`routes` 只是去重后的路由列表，**没有「每条路由各用了多少 token」**。 | 带多路由的汇总 token 不能直接套某一张价目表；必须拿到每次尝试的用量和路由。 |
| 逐次路由也有缺口：现有折叠只在 `assistant/message` 上从 `message.source.provider/model` 取路由；`assistant/attempt` 的载荷没有路由，`llm/retry` 关闭尝试时也不传路由，所以失败或被重试的计费尝试没有路由归属，整轮 `routes` 也可能缺失。权威的请求路由在 `request/header.header.config.provider/model`；但 header 是会话级状态，同一路由复用时本轮事件里可能没有 header，Chat 当前的 turn-tail 匹配也不收集它。 | **不能只把 `deriveTurnTokenUsage` 的逐次记录原样导出就声称能处理重试。** 需要一个从会话开头读取 header 状态的逐次尝试投影（见 5.1）；缺权威路由时仍必须降级，不能猜。 |
| 现有 `deriveTurnTokenUsage` 只有在存在 `turn/start`、本轮每次已启动的模型尝试都报告了安全、精确的用量、总量自洽且轮次正常结束时才返回结果；否则整份用量不可用。`reasoningTokens` 是输出的一部分，不是独立计费桶；缓存读/写等可选桶只在每次尝试都上报时才出现。 | 费用必须沿用同一套「完整才算数」规则。缺缓存分桶、缺路由或统计矛盾时，不能拿部分数据硬算；推理 token 不能再加一遍。 |
| 当前运行时的 LLM 服务只声明了**图片的 token 计价**；token-meter 里的「route pricing」是 token 权重/图转文本的估算，不是货币价格。没有可复用的官方单价或货币元数据。 | 价目表必须由本功能自己提供并维护；不能假装运行时已经知道「多少钱」。 |
| Chat 的客户端插件通过 slot 扩展；轮次尾部已有 `conversation.chat.turnTail` 等列表槽位，但都不在用量弹窗内部。Chat 的设置偏好（如 `performanceUsage`）走 Host 的 volatile Config 与客户端 `ConfigForm` 镜像。 | 扩展点必须是 Chat 声明的新槽位；价格配置可以沿用已验证过的 volatile 配置/表单读取模式做热更新。 |
| 客户端 slot 渲染器会给每个条目加自己的 `div`/`span` 锚点（`display: contents`、`data-slot-item` 等）和错误边界，贡献者不能决定这些外层标签。 | 不能把「在现有 `<dl>` 里放列表槽位、让贡献者直接输出 `<dt>/<dd>`」当作合法且可访问的结构。新扩展点必须放在弹窗现有 `<dl>` 之外，再用样式对齐既有视觉。 |
| Session 投影的 `apply`/`view` 必须是由日志驱动的纯计算，状态会被缓存和 checkpoint；配置变化不会产生 Session 事件。 | **不要把按价目算出的金额放进持久化投影状态**，否则改价后缓存仍是旧钱数。价目相关的计算应留在渲染时的纯函数中。 |
| 「本轮用量」只在已完成且用量精确的轮次显示；详细模式才有它，简洁模式没有。 | 费用行自然继承这些门槛，不需要也不应该自己重做一套显示条件。 |

补充：Chat 包内本轮尾部数据由 [`turn-tail.ts`](C:/Users/Chnhuye/AppData/Local/npm-cache/_npx/61dd95c44a211f56/node_modules/@deepseek-ai/dsh-client-ui-chat/src/client/conversation-nodes/turn-tail.ts) 用 `deriveTurnTokenUsage` 计算；槽位声明和替换模型见 [`register-node-renderers.ts`](C:/Users/Chnhuye/AppData/Local/npm-cache/_npx/61dd95c44a211f56/node_modules/@deepseek-ai/dsh-client-ui-chat/src/client/chat/register-node-renderers.ts) 与 [`slots.ts`](C:/Users/Chnhuye/AppData/Local/npm-cache/_npx/61dd95c44a211f56/node_modules/@deepseek-ai/dsh-client-ui-chat/src/client/contract/slots.ts)。以上均是当前版本的实现依据，接口名称在实现时可以调整，但约束不变。

---

## 4. 总体方案

```text
Session 持久事件（全日志，而非仅本轮切片）
   ├─ Chat 现有轮次重放 ─────────────────►「本轮用量」弹窗（原有 tokenUsage、原有门槛）
   └─ dsh-token-meter 的 turnTokenAttempts 纯日志投影
            │  逐次尝试 { route, usage }；header 路由来自会话级状态
            │  wire view → 费用插件 useProjection('turnTokenAttempts')
            ▼
Chat 新槽位 conversation.chat.turnUsage.details，owner { turn, usage }
            ▼
费用插件 Client 半 ── 价目表（Host volatile Config → ConfigForm）
            │  纯函数 quote(该 turn 的 attempts, priceBook)
            ▼
        ≈ ¥0.xxxx ／ 暂无报价
```

### 4.1 组件职责

| 组件 | 类型 | 职责 | 是否感知费用 |
|---|---|---|---|
| `dsh-token-meter` | 现有内置插件，增量修改 | 新增 `turnTokenAttempts` 日志投影，给出逐次尝试的用量与来自 header 的路由；不写金额 | 否 |
| `dsh-client-ui-chat` | 现有内置 UI 插件，增量修改 | 在用量弹窗内声明列表槽位并把本轮 `{ turn, usage }` 传给贡献者 | 否，只多一个通用扩展点 |
| 费用插件 Host 半 | 新 bundle 的 Host 入口 | 校验并暴露价目配置；提供内置默认价目数据 | 是 |
| 费用插件 Client 半 | 新 bundle 的 Client 入口 | 通过会话的 `useProjection` 读取尝试、订阅价目、纯函数计算、渲染费用行与状态文案 | 是 |
| Session | 不修改 | 仍是 token 用量的唯一事实来源 | — |

**选这个切法的原因：** 金额回答需要「日志里的事实 × 当前价格配置」。两者变化频率、缓存规则、可复现性不同，必须分开。Chat 不需要变成一个计费系统；费用插件也不需要重新解析 Session 生命周期。

---

## 5. 详细设计

### 5.1 逐次尝试用量：新增纯日志投影

**只导出更细的聚合明细还不够。** 现有 `deriveTurnTokenUsage` 只在 `assistant/message` 上从 `message.source` 取路由；失败/重试尝试以 `assistant/attempt` 或 `llm/retry` 结算，拿不到 `message.source`。而权威路由在 `request/header` 的 `header.config.provider/model`，它又是会话级状态：同一路由复用时 header 可能记录在更早的轮次或更早的会话位置，本轮事件切片里没有它。Chat 的 turn-tail 定义当前不匹配 `request/header`，也不能仅靠把参数传全来补。

设计上，由 `dsh-token-meter` 新增一个从持久日志折叠出来的 **wire 投影 `turnTokenAttempts`**，专门为已打开的 Session 提供「每轮、每次尝试的 token 与路由事实」。它不读配置、不联网、不读墙钟，不含任何费率或金额。

```ts
// 提案类型，名称与 packing 在实现时统一
interface TurnTokenAttempt {
  readonly turn: number
  readonly step: number
  readonly route?: { readonly provider: string; readonly model: string }
  readonly usage: {
    readonly uncachedInputTokens: number
    readonly cacheReadTokens?: number
    readonly cacheWriteTokens?: number
    readonly outputTokens: number
    readonly reasoningTokens?: number
    readonly totalTokens: number
  }
}

interface TurnTokenAttemptsView {
  readonly byTurn: Readonly<Record<number, {
    readonly complete: boolean
    readonly attempts: readonly TurnTokenAttempt[]
  }>>
}
```

折叠规则：

- **从会话开头读取，不按轮切片启动**。`apply` 在整个日志上记住最近的 `request/header.header.config` 的 `provider/model`；每次尝试结算时记下当时的 header 路由。这样「上一轮留下的 header + 本轮重试」也能归属，单测必须覆盖该场景。
- **按真实尝试边界收集**：`step/start` 开尝试，`assistant/attempt`、`assistant/message`、`llm/retry`、`llm/retry-started`、`step/end`、`turn/start`、`turn/end` 的结算/重开关系与现有 `deriveTurnTokenUsage` 一致；最终消息替换同一次尝试的流式采样，重试另算。抽取共用的归一化/尝试边界规则，避免两套规则漂移；现有 `deriveTurnTokenUsage` 的行为与输出不变。
- **路由不猜**：优先使用该次请求前最近的 `request/header` 路由；若同一次尝试在 `assistant/message.source` 也有路由且与 header 不一致，标记歧义，不给出可报价记录。会话/分叉缺失 header 时 `route` 保持缺失。
- **完整性不降级**：`complete` 沿用现有的严格口径（turn 边界齐全、每次已启动尝试的 usage 安全且精确、总量自洽）；任何一项不成立就 `complete: false`，不输出看似可用的部分合计。单个尝试的可选桶或路由缺失不使 token 聚合失效，但后续费用判定会据此降级。
- **投影形状**：`stateVersion: 1`；`stateSchema`、`wire.viewSchema` 与 `wire.view` 纯函数；`view` 对未变化的结果复用引用。声明 `wire.summary: false`（并从摘要类型排除），**不要把这组随会话增长的数据塞进 Session 列表摘要**；只有打开该 Session 才通过会话标准 `useProjection('turnTokenAttempts')` 读取。
- **体量**：投影状态随尝试数线性增长（通常每轮个位数条，每条只是几个整数与短路由字符串）。这是可重建缓存而非新的持久事实；上线前用长会话测内存与载荷，若需压缩，可在不改契约的前提下只保留最近窗口并让更早轮次降级，而不是丢单个尝试制造错价。
- **不添加费率、金额或汇率**：token-meter 仍只关心 token 与路由。

### 5.2 Chat 内的新扩展点

在 Chat 内声明（提案名）：

```ts
name: 'conversation.chat.turnUsage.details'
kind: 'list'
scope: 'session'
owner: TurnUsageDetailsOwnerProps = {
  turn: number
  usage: TurnTokenUsage
}
```

具体位置与行为：

1. 该槽位声明为 Chat `turn-tail` 节点的子槽位，和现有 `conversation.chat.turnTail`、`conversation.chat.assistant-actions` 同一机制：有组件渲染、有生命周期，贡献者在卸载时自动移除。
2. `TurnUsagePanel` 在现有 `<dl>` **结束之后**、同一个弹窗内容容器内调用 `renderSlot('conversation.chat.turnUsage.details', owner)`，并用一个普通块级容器包住扩展区，使视觉上紧接在「输出」之后。无贡献者时该容器为空，页面不显示额外行。
3. `TurnTailNodeView` 把已有的 `data.turn`、`data.tokenUsage` 传给弹窗，再原样交给槽位 owner；它**不**传或计算逐次路由。槽位仍只在本轮 `tokenUsage` 已存在的路径上渲染，因此「原本不显示弹窗」的所有情况都不会出现费用行。
4. 槽位是**通用**的：未来其他明细项也能用，不叫 `cost`，不把价格语义塞进 Chat。真正的费用行、文案、样式全部属于费用插件。
5. 贡献者在扩展区渲染自己的标签/数值行；不做 `<dt>`/`<dd>` 结构，不声称与旧 `<dl>` 有定义列表关联。它沿用弹窗的可见标签、右对齐数值、字体与间距节奏（主题 token），并为读屏保留自然 DOM 顺序。
6. 贡献者用 session scope 标准 prop `useProjection('turnTokenAttempts')` 读取 5.1 的逐次尝试，再按 `owner.turn` 取出该轮记录，并与 `owner.usage` 的分桶合计交叉校验。Chat 和弹窗无需知道这个投影 key；投影缺失、未 complete 或合计不一致都走降级文案。

**为什么不用现有 `conversation.chat.turnTail`？** 它渲染在轮次底部操作行之前，不在「本轮用量」弹窗内。放在那里只能做另一个图标或标签，不能做到「在其中加入一项」。它可作为不改 Chat 时的降级方案，见第 6 节。

**为什么不能直接放进旧 `<dl>`？** 这不是排版偏好：slot 渲染器会给每个条目套上自己的 `div`/`span` 锚点（列表项还有逐项锚点，均只借 `display: contents` 不占布局），且槽位可能暂时未声明、条目可能崩溃出现崩溃占位。这些框架 DOM 都不属于 `<dl>` 允许的内容模型，贡献者也无法移除它们；直接嵌入会把无效嵌套和不确定的辅助技术语义带进本次唯一新增的 UI。把扩展区放在旧 `<dl>` 之后，只用 CSS 融入视觉，不改旧行的 `<dl>` 语义，也不依赖别人如何包裹贡献者。

### 5.3 价目表模型

V1 价目表是**按路由精确匹配的人民币静态单价表**，单位为「人民币元 / 百万 token」。所有单价用十进制字符串配置，避免 YAML/JSON 的二进制浮点误差。

```yaml
# 配置形态示意；以下金额全部是假想的演示值，绝非官方报价
- id: turn-cost
  name: '@local/dsh-turn-cost'
  config:
    useBuiltinBook: true
    routes:
      "deepseek-official/deepseek-flash":
        uncachedInputPerMillionCny: "2.00"
        cacheReadPerMillionCny: "0.50"
        cacheWritePerMillionCny: "2.00"
        outputPerMillionCny: "8.00"
        asOf: "2026-12-15"          # 价目生效/核对日期
        source: "官方公开价目"       # 可选文字说明
```

每条路由价目包含：

| 字段 | 必填 | 说明 |
|---|---|---|
| `uncachedInputPerMillionCny` | 是 | 未缓存输入单价；对应 `uncachedInputTokens` |
| `cacheReadPerMillionCny` | 是 | 缓存命中读取单价；对应 `cacheReadTokens` |
| `cacheWritePerMillionCny` | 是 | 缓存写入单价；明确免费也要写 `"0"` |
| `outputPerMillionCny` | 是 | 输出单价；已经覆盖其中的推理 token |
| `asOf` | 是 | `YYYY-MM-DD`，用于界面说明和发布核查 |
| `source` / `note` | 否 | 来源与备注，只展示，不参与计算 |

解析规则：

- **精确匹配** `${provider}/${model}`；V1 不做通配、前缀或「同系列模型用同价」推断。新增模型必须新增价目条目；未知路由一律无报价。
- 内置价目表随 bundle 发布，是静态数据不是硬编码公式；用户 `routes` 中同名路由**整条覆盖**内置条目，避免四个单价一半内置一半用户值。`useBuiltinBook: false` 可完全关闭内置条目。
- 默认价目只收录已核对过官方公开价、并在条目里写明 `asOf` 的路由。**本文不编造真实单价**；实现发布前要单独核对来源、生效日期与是否区分缓存读写。示例里的数字只用于说明结构。
- V1 只收人民币改写后的单价。如果某供应商只公布美元价，由维护者在录入时换算并在 `source`/`note` 中保留原文和换算依据；不做运行时汇率，不显示未经确认的换算值。
- 修改价目不需要 Session 事件：价目变化只影响之后的显示。V1 支持的是「按当前价目估算」；不承诺历史轮次保持当时价格。

**价目如何到客户端（单一有效价目表）。** 费用插件的 Host 条目（条目 id 即设置 namespace，例如 `turn-cost`）把整个价目字段及其 `routes` 放在一个 volatile 子树下。内置价目作为该字段的 schema 默认值/有效默认项；`dsh-settings` 只投影 volatile 字段，且投影的是插件运行时的 effective config。于是客户端用 `ctx.configForms.get('turn-cost')` 订阅到的 `value` 已经是「内置默认 + 用户覆盖」后的唯一有效价目表，**客户端不得再另拷一份内置表或再做一次合并**。`routes` 若用动态键的对象 schema 往返不稳，就改为 `[{ provider, model, ...rates }]` 的数组（仍是同一有效表契约），并在开工前用最小插件验证 value 读取、改价传播和无价降级。

**改价生效的前提。** volatile 字段加 HMR 时，Loader 才能就地提交配置变化而不重挂插件；`dsh-hmr` 文档说明只有 volatile 变化走就地提交，HMR 关闭或改动落在非 volatile 字段时仍要重新加载/重启。当前 `web` profile 有 `hmr` 活动，因此可以验收「仅改 volatile 价目后打开的弹窗重算」；这是**有条件的保证**，不能写成所有部署或所有配置修改都无需重启。V1 的编辑入口是 profile 配置/配置编辑器，不做专门的价目管理页面；配置校验失败时 Host 条目不激活、客户端读不到价目表，费用行显示「暂无报价」并记录诊断，不让弹窗崩掉。

### 5.4 计价算法与状态

对每次尝试独立求值，再相加：

```text
C(attempt) = (uncachedInputTokens × p_uncached
            + cacheReadTokens     × p_cacheRead
            + cacheWriteTokens    × p_cacheWrite
            + outputTokens        × p_output) / 1_000_000

C(turn) = Σ C(attempt)        // 对本轮每条通过校验的尝试求和
```

V1 不乘时段折扣、不查汇率；折扣与时段费率放入后续版本（见第 9 节），录入价目时如官方是分时价，需在 `note` 中如实写明，当前金额仍只是按所录单价的估算。

**完整性门槛**（在 Chat 已给出 `usage` 的前提下）：

1. `turnTokenAttempts.byTurn[owner.turn]` 必须存在且 `complete === true`，`attempts` 非空；把尝试的未缓存输入、输出、各缓存桶和总量与 `owner.usage` 交叉校验，无法证明一致就判 `insufficient`（用量信息不足）。降级说明用 `owner.usage` 里现有的分桶，不要求 `usage.routes`（它在重试轮次可能按现状缺失）。
2. 任一次尝试缺非空的 `provider`/`model`，或 `cacheReadTokens`、`cacheWriteTokens` 不是明确数值，也判 `insufficient`。不能把缺报的桶补成 0。
3. 每次尝试的路由都要在价目表中命中；只要有一条未命中，整行判为 `unpriced`（暂无报价），**不展示部分合计**，避免用户误以为那是全部费用。
4. 全部命中后，用精确十进制计算，得 `priced` 与金额。常规空轮次不会走到弹窗；若出现全为 0 的合法用量且价目完整，显示 0，而不是错误。

**数值精度**：单价解析为缩放整数，用 `BigInt` 做乘法与加法（或等价的精确十进制库），**不在中间步骤用二进制浮点再四舍五入**。只在最终显示时一次性四舍五入（half-up，正数远离零的常规约定）。

**显示规则（建议值，供评审确认）**：设未舍入的精确十进制金额为 `A ≥ 0`，只在显示时用 half-up。

1. 先算候选 `R4 = round_half_up(A, 4)`。若 `R4 < 1`：显示四位小数。若 `A > 0` 且 `R4 = 0.0000`，显示 `≈ < ¥0.0001`，不显示 `¥0.0000` 误导为零；`A = 0` 则显示 `≈ ¥0.0000`。
2. 若 `R4 ≥ 1`：对**原始精确值 A** 再 half-up 到两位小数显示。这样 `0.99995`（`R4 = 1.0000`）、`0.99996` 显示 `≈ ¥1.00`，而 `0.99994` 显示 `≈ ¥0.9999`；不会出现 `¥1.0000` 与两位规则冲突。判定基准是 `R4` 的量级，不是未舍入 A 的字面大小，也不是先按两位舍入再反推。
- 永远带 `≈` 与「预估」字样；标签明确写「人民币」，不仅放一个可能与日元混淆的 `¥`。
- 工具提示/无障碍说明写清：`按 <asOf> 价目估算，仅供参考，非账单`；若有 `note` 可附带。

**计算示例（数字全部为演示）：** 假设本轮就是截图里的 18,404 token：未缓存输入 18,197、缓存读取 0、缓存写入 0、输出 207；再用上表示意单价 2.00 / 0.50 / 2.00 / 8.00 元每百万 token：

```text
(18197 × 2.00 + 0 × 0.50 + 0 × 2.00 + 207 × 8.00) / 1_000_000
= 0.038050 元
≈ ¥0.0381
```

真实实现只使用用户/内置价目表；示例不是任何模型的真实报价。

### 5.5 UI 与状态

详细模式、完整用量、价目命中时，弹窗在「输出」之后多一行：

```text
┌────────────────────────────────────┐
│ 本轮用量                  18,404 tok │
│ ────────────────────────────────── │
│ 提供方 / 模型  deepseek-official/…  │
│ 缓存命中                     0%      │
│ 未缓存输入              18,197 tok   │
│ 缓存读取                    0 tok    │
│ 缓存写入                    0 tok    │
│ 输出                     207 tok    │
│ 预估费用（人民币）       ≈ ¥0.0381  │
└────────────────────────────────────┘
```

| 状态 | 何时 | 显示 |
|---|---|---|
| 有报价 | 完整明细 + 全部路由命中 | `预估费用（人民币）` / `≈ ¥x.xxxx` |
| 暂无报价 | 用量完整，但有路由未配置或配置无效 | `暂无报价`；说明中写缺少哪条路由的价目（不暴露任何密钥） |
| 无法估算 | 投影缺失/未完成/与已显示的 `usage` 不一致，或尝试缺路由、缓存分桶等必需字段 | `用量信息不足`；不展示猜测金额 |
| 不显示 | 原本就不显示弹窗的所有情况（用量不完整、简洁模式等） | 与现状一致 |

实现约束：

- 复用弹窗现有字号、间距、右对齐与主题 token；新增行位于旧 `<dl>` 之后的扩展容器，**不**复用其 `<dt>`/`<dd>` 结构，但视觉上与旧行对齐。只加一行，不改其他行，不在 DOM 里找别处的节点或样式。金额使用等宽数字样式避免跳动。
- 错误/不可用文案是低噪声的中性颜色，不用红色警报；它不是运行错误。说明通过可在悬停和键盘聚焦时看到的提示提供（不能只靠 `title` 悬停），并保证读屏可读。
- 中文与英文至少完整；所有可见文案走插件自己的 locale 命名空间，不硬编码在 JSX 里。
- 不新增点击动作、不打开第二层弹窗。表格本就窄，状态应短小，长路由说明放到提示/描述里。
- 不影响「本轮用量」展开/收起、焦点归还与 Escape 行为。

### 5.6 持久化、回放与卸载

- **不新增 Session 事件或日志字段**；新增的 `turnTokenAttempts` 是可从日志重建的投影 key（只含 token/路由事实，不含价格），不把金额写入数据库、日志或投影。
- 回放/分支得到相同 token 后，只要当前价目相同，显示的估算就相同；改价后历史轮次按新价目显示，并在说明里写明价目日期，不谎称当年价格。
- 费用插件卸载或报价缺失：槽位无贡献者 → 弹窗保持原样；不留下缓存金额、计时器、监听器或 DOM。`turnTokenAttempts` 属于 token-meter，不随费用插件卸载而注销；卸载 token-meter 则投影及其视图一起移除，不影响既有弹窗。
- 不在 V1 缓存或导出历史「实际费用记录」。若将来要账单级/历史账本，需要另外设计「何时锁定价格快照」，不能简单把当前金额塞进投影或日志。

---

## 6. 备选方案与取舍

| 方案 | 做法 | 优点 | 缺点 / 结论 |
|---|---|---|---|
| **A. 推荐**：Chat 新槽位 + 纯日志尝试投影 + 独立 bundle | 核心加通用扩展点与逐次尝试投影，费用在插件里 | 解耦、HMR 条件下可热改价、可单独卸载；重试路由可正确归属；以后其他用量明细也能用这个槽位 | 需要一次 Chat/token-meter 的上游修改与发布 |
| B. 仅动态插件，不加 Chat 改动 | 改在现有 `conversation.chat.turnTail` 放一个独立费用标签/自建弹层；用量需另设投影或接口取得 | 不动内置 Chat | 不在「本轮用量」弹窗**里面**；自建弹层重复实现定位/焦点/Escape/主题；现有尾部 owner 不带用量，插件还要新增读取面。适合作为排期折中，不满足原诉求 |
| C. 直接改 Chat 把费用写死 | 在 `TurnUsagePanel` 中直接算钱 | 改动集中、最快看到 | 价格与币种进入核心 UI，无法按用户配置独立卸载；不同供应商价格策略会污染 Chat。拒绝 |
| D. 把金额写进会话投影并送到 UI | Host 投影里直接返回 `¥x` | 客户端无需计算 | 投影缓存是日志驱动的；配置变价/时段变化不会自动使旧状态失效，必须造作废机制甚至重刷所有历史。拒绝：只投影 token/路由事实，价格在表现层求值 |
| E. 只按整轮聚合 token 计价 | 用现有 `TurnTokenUsage` 直接乘价 | 改动最小 | 多路由/重试混合价的轮次会错；缓存桶不完整时还会少算。只在「单一已知路由且桶齐全」时偶然正确，不能作为正式口径。拒绝 |

**如果评审不接受改核心包**，可先实施 B 作为临时版本，但须在验收标准里去掉「弹窗内」这一项；长期仍建议 A。

---

## 7. 影响面、分发与兼容性

### 7.1 核心包增量

| 包 | 改动 | 兼容性 |
|---|---|---|
| `@deepseek-ai/dsh-token-meter` | 新增 wire 投影 `turnTokenAttempts`（会话级 header 路由归属、逐次用量、`wire.summary: false`）；复用尝试归一化规则；新增类型、单测与 README 口径 | 现有 `deriveTurnTokenUsage` 签名和值不变；不改现有弹窗可观察的 token 数字；只新增投影 key |
| `@deepseek-ai/dsh-client-ui-chat` | 声明 `conversation.chat.turnUsage.details` 子槽位；把 `{ turn, usage }` 传给 `TurnUsagePanel`/槽位；源码、类型、README 与组件测试 | 无贡献者时渲染与现在一致；不依赖新投影 key；不影响其他槽位 |

### 7.2 新 bundle

- 清单：Host 入口（价目 Config schema、volatile 配置、内置价目数据）、Client 入口（注册槽位行、纯函数计价、locale）、`cordis.patch.yml`、插件展示元数据（标题/说明、图标、详情页按 DSH 插件要求补齐）。
- 名称工作名：本地用 `@local/dsh-turn-cost`；若上游接受可改为正式 `@deepseek-ai/...` 名称。包名不进入对外契约前先固定。
- Host 入口不联网、不注册工具/提示词/LLM 调用，不新增模型可见内容；不会触发额外 token 花费。
- 需要声明与编译时 DSH 版本的兼容范围（`engines.dsh`），避免未验证版本上静默加载错误 API。

### 7.3 分发前提（重要）

当前运行时是从 npm 安装的发行包，不是可提交的源码检出。直接把 `node_modules`/npm 缓存里的 Chat 包改掉会在下次安装、升级或缓存变化时丢失，不能当交付。实施路径应当是：

1. 在 DSH 源码仓完成两项核心增量（或提交上游合并），随可安装的包版本发布；本地开发验证时构建相应 Web 产物并刷新现有 `http://127.0.0.1:3080`，不另起替代服务。
2. 新 bundle 在 workspace 中开发，由用户的 profile 正式安装；不要手工改 profile 的入口清单。
3. 在升级说明里注明所需最低 DSH 版本；旧版 DSH 安装此 bundle 时应在加载阶段给出明确兼容性错误，而不是让用量弹窗崩掉。

### 7.4 性能与资源

- `turnTokenAttempts` 是 token-meter 的 Host 投影：每个事件一次增量 `apply`、每个事件后至多一次 wire `view` 比较，不是弹窗打开时重扫 Session；状态随尝试数线性增长，但不进 Session 列表摘要，只随打开的 Session 发送。上线前对长会话的载荷/内存做基准并设可接受上限。
- 费用行只在该轮弹窗打开时求值；O(尝试次数 + 路由数)，通常为个位数。价目表几百条以内不需要索引缓存。
- 不启动轮询、定时器、网络请求或额外 worker；费用行在弹窗打开时才挂载，纯函数求值 O(该轮尝试次数 + 路由数)，配置订阅随插件生命周期释放。

---

## 8. 测试与验收

### 8.1 测试矩阵

| 层次 | 场景 | 期望 |
|---|---|---|
| 尝试投影单测 | 单次尝试；同路由多步骤；一轮内多路由；同一步重试后成功；同一步重试用尽仍失败；失败但已报用量的尝试；流式采样被最终消息替换；**上一轮留下 header、本轮首次请求未重写 header**；header 在本轮内改变 | header 路由归属到每次尝试（含没有 `assistant/message` 的尝试）；分桶与现有聚合口径一致；`complete` 语义正确；现有 `deriveTurnTokenUsage` 零回归 |
| 路由/完整性单测 | header 从未出现；header 与 `assistant/message.source` 冲突；缺 `turn/end` 或 step 边界；尝试缺 usage、路由或缓存读/写桶；`totalTokens` 矛盾；负数/非整数/不安全整数 | 冲突/缺失路由不可报价；非法尝试或生命周期 → `complete:false` 或费用 `insufficient`；不产生猜测金额 |
| 投影机制测试 | stateSchema/wire schema 校验；新开、回放、checkpoint 后状态一致；wire 引用稳定；`wire.summary:false`；长会话状态大小 | 只含纯 JSON token/路由事实；重建与全量重放一致；不进 Session 列表摘要；不是新 Session 事件 |
| 计价单测 | 只有未缓存输入；缓存读；缓存写；输入+缓存读混合；大量输出；含推理 token（仅提示不重复计）；显式 0 价；未知路由；部分路由未定价；多条尝试；大整数；带小数的费率 | 公式正确、逐次求和、未定价不给部分和、推理不加倍 |
| 精度单测 | 高精度小数乘大 token、反复相加；`0.99994`、`0.99995`、`0.99996`、`1.004`、`0.000049`、`0.00005`、`0.0001`；大额与零值 | 用精确十进制求和，仅显示时 half-up；按四位候选 `R4` 判定位数（0.99995+ → ¥1.00，0.99994 → ¥0.9999）；极小正数不显示为 0；无浮点漂移 |
| 配置/热更新测试 | 未知字段、负数、非数字字符串、缺失必填项、无效日期、用户覆盖内置整条、关闭内置、修改费率、删除条目；嵌套 volatile 价目跨 Settings→ConfigForm 往返；当前 web profile 仅改 volatile 后的热更新；无 HMR 时重载 | 非法配置拒绝或降级诊断；客户端拿到唯一有效表（不重复合并内置）；HMR 条件满足时弹窗重算；不满足时按生命周期重载生效；删除条目后「暂无报价」 |
| 组件/交互 | 详细模式打开弹窗可见且位于「输出」后；无价/不足两种降级文案；中英文文案；提示可键盘聚焦；扩展区不在旧 `<dl>` 内且不破坏其语义；标签与数值可读；窄屏不溢出；明暗主题 | 行可读、可访问、无布局破坏；其他行和原行为不变；简洁模式不出现 |
| 集成/回归 | 安装 bundle 并新建/打开有已完成轮次的会话；禁用到卸载；对比现有聚合和弹窗所有旧字段；检查 Session 日志/事件未增多；检查 Session 列表摘要不含尝试投影 | 仅在详细模式弹窗多一行；原有数字逐项不变；费用插件卸载后行完全消失；无新 Session 事件、无额外请求 |
| 人工对账 | 用真实一轮的 usage 按官方价目手算或与提供方账单/控制台对照 | 在价目日期、缓存口径、折扣假设一致的条件下与手算一致；差异能由已知边界解释 |

注：真实提供方账单仍受舍入、赠送额度、折扣等影响，对账不作为 UI 金额精确到分的承诺；UI 只承诺按「当前价目 × 上报 token」的公式正确。

### 8.2 验收标准

- [ ] 详细模式下，在一个已配置价目的已完成轮次「本轮用量」弹窗中，「输出」下面出现一行人民币预估费用；金额与手算一致（按约定舍入与显示规则）。
- [ ] 一轮含多路由、重试、缓存读取/写入时，仍按每次尝试拆分计算并正确汇总（含没有 `assistant/message` 的失败/重试尝试，其路由由请求 header 归属）；`reasoningTokens` 未被重复计费。
- [ ] 未知路由不显示 0 或部分金额，明确显示「暂无报价」；缺少必要 token 分桶时显示「用量信息不足」。
- [ ] 在当前启用 HMR 的 `web` profile 中，仅修改 volatile 价目并保存后无需重启，已打开的弹窗按最新已接受价目重算；无 HMR 或非 volatile 改动重载后生效也被测试覆盖。每笔显示能说明所用价目的 `asOf`；历史轮次明确是当前价目估算。
- [ ] 简洁模式或原本不显示弹窗的情况不出现费用行；明细存在但价目未配置时显示「暂无报价」而非 0；现有「本轮用量」内容和显示门槛没有回归。
- [ ] 没有新增 Session 事件/日志字段、持久化金额或联网请求；新增投影只含 token/路由且可从日志重建、不进摘要；停用/卸载费用插件后 UI、监听器和样式均无残留。
- [ ] 版本兼容边界写进插件元数据与文档；实现经由正式包与 bundle 安装路径而非改 npm 缓存交付。

---

## 9. 风险、边界与后续（非 V1）

| 风险/未做 | 影响 | 缓解 / 去向 |
|---|---|---|
| 官方价目变化或价目录错 | 显示金额不准 | 条目必须带 `asOf` 与来源；只按官方公开价发布内置条目；用户可覆盖；界面标注估算与价目日期，不宣称账单 |
| 用户把预估值理解为实际扣费 | 信任问题 | 文案始终用「预估」和 `≈`，提示「非账单」；不进账单/预算逻辑 |
| 缓存桶或路由缺失被默默当 0 | 系统性低估 | 明确 `insufficient` / `unpriced` 状态；不输出部分合计；单测覆盖缺失场景 |
| 浮点/累计舍入误差 | 小额显示错误 | 精确十进制与 BigInt；只在显示时舍入一次；覆盖面测试 |
| 把价目/金额固化进投影缓存 | 改价后旧值不下线 | 投影只传递 token/路由事实；金额在客户端由当前价目和尝试纯函数求值，投影中没有任何费率或金额字段 |
| 逐次尝试的 header 路由归属错误或缺失 | 重试轮次错价或无法估算 | 投影从会话开头维护最近 `request/header`，尝试结算时取路由；消息路由冲突不猜；覆盖上一轮 header、无 header、重试等单测；缺失即降级 |
| 尝试投影随会话增长 | 大 Set/载荷变大，影响长会话 | `wire.summary:false` 不走列表摘要；只随打开的 Session 发送；上线前用长会话测状态和载荷并设可接受阈值；必要时只留最近窗口并让旧轮次降级 |
| 把 HMR 条件误写成所有部署都热更新 | 用户改配置后未立即生效的误报 | volatile 价目 + 当前 web profile 的 HMR 才承诺就地生效；无 HMR、非 volatile 或启动失败按重新加载/重启/降级处理，各有测试与文案 |
| 时段折扣、地区价、上下文分档、汇率 | V1 估算与账单有差距 | V1 明确是「按所录静态人民币单价估算」；需要时在价目模型中扩展，不临时硬编码 |
| 上游 Chat/槽位 API 演进 | 插件失配或弹窗崩 | 核心增量保持小且通用；bundle 声明兼容版本；贡献者在价格/数据异常时返回降级文本而不是抛错 |
| 将来要按历史时点价格重放 | 当前显示用最新价 | 属于「账单账本」需求，应单独设计价格快照锁定与存储，不伪装成 V1 功能 |

**P1 候选（不在本次实施与验收）**：生效期/时段折扣费率（按请求时间选价）、USD 等原币报价与汇率展示、专门的价格设置页面、会话累计/按日汇总预估、预算提醒、生成中的实时预估、历史价格快照与导出。这些都能复用「逐次尝试事实 + 不可变价目模型」的数据结构，但不能在第一版里偷偷加回来。

---

## 10. 实施顺序与工作量（粗略）

| 步骤 | 工作 | 参考工作量 |
|---|---|---:|
| 0 | 技术验证小样（先于核心改动）：最小动态 bundle 验证 volatile 价目经 Settings→ConfigForm 的读取/往返/更新、slot 真机渲染，以及投影 reader 可用 | 0.5 人日 |
| 1 | token-meter：`turnTokenAttempts` wire 投影（会话级 header 路由归属、状态/wire schema、summary 排除）与单测；确认现有聚合零回归 | 1–1.5 人日 |
| 2 | Chat：子槽位声明放在旧 `<dl>` 之外、传 `{turn, usage}`、源码/类型/README 与组件测试 | 0.5–1 人日 |
| 3 | 费用 bundle：Host volatile Config/内置价目、Client 纯函数与行组件、中英文/提示、配置与界面测试 | 1–2 人日 |
| 4 | 集成验证、真实价目核对与标注、打包/兼容性元数据、验收记录 | 0.5–1 人日 |

合计约 **3.5–6 人日**（v1.0 的 2.5–5 人日未计入重试路由归属新增的投影和技术验证小样；不含上游发布与等待时间）。实施前唯一的外部数据依赖是：按官方公开来源核对至少 `deepseek-official/deepseek-flash` 的四个单价与 `asOf`，或明确先以空价目表交付并让用户自行配置。

---

## 11. 请评审确认的决策

每项都给了推荐默认值；如无异议，可按默认值实施。

| 编号 | 待确认 | 推荐默认 | 备选 |
|---|---|---|---|
| D1 | 「预测」的语义 | **轮次完成后的费用估算**，不承诺调用前预测或实时跳动 | 若必须要调用前预测，需要单独设计输入 token 估算与最大输出预算，不属本方案 |
| D2 | 架构与分发 | **核心加通用槽位 + 纯日志尝试投影 + 独立费用 bundle** | 不改 Chat：只能在轮次尾部放独立标签，体验不等于「弹窗内」；或降低验收去掉失败/重试尝试的计价 |
| D3 | 位置与文案 | 「输出」之后，`预估费用（人民币）` / `≈ ¥x.xxxx` | 也可叫「预估花费」，但都应保留「预估」和「人民币」 |
| D4 | 价格模型 | V1 只做**按路由精确匹配的静态人民币单价**（元/百万 token，十进制字符串，可用户覆盖，带 `asOf`） | 若分时价/外币价是上线必需，需在实施前加入价目模型与对应用例，工期相应增加 |
| D5 | 无价/数据不足 | 明确显示**暂无报价 / 用量信息不足**；不显示部分金额或 0 | 隐藏该行；不推荐，因为用户无法分辨「免费」与「没配置/没上报」 |
| D6 | 显示精度 | 先 half-up 到四位得到 R4：R4<1 显示四位（极小非零显示 `< ¥0.0001`）；R4≥1 对原始值 half-up 两位 | 统一四位小数或按有效数字显示；关键是基准唯一并写进测试 |
| D7 | 默认价目 | 随 bundle 提供带日期和来源的内置价目；**无来源就不内置**；用户整条覆盖 | 只发空价目表，全部由用户填写 |
| D8 | 配置生效边界 | **V1 不做专用价目编辑页**；volatile 价目由 ConfigForm 读取，当前 web profile 的 HMR 下仅 volatile 改动可原地重算；其他环境或改动按重载/重启生效 | V1 增加最小价目编辑界面，接受度更直观但增加工量与校验 UX；非 volatile 改动不能原地生效 |

---

## 附录 A：核对依据（本机基线）

- Chat 用量弹窗实现：`@deepseek-ai/dsh-client-ui-chat@0.3.0-rc.2`，`src/client/chat/TurnUsagePanel.tsx`、`src/client/chat/TurnTailNodeView.tsx`。
- 轮次尾部数据与 token 折叠：`src/client/conversation-nodes/turn-tail.ts`；`@deepseek-ai/dsh-token-meter@0.3.0-rc.2`，`src/turn-usage.ts`、README 的「轮次 token 用量」相关说明。
- 槽位与子槽位机制：`@deepseek-ai/dsh-client-ui-chat` 的 `src/client/chat/register-node-renderers.ts`、`src/client/contract/slots.ts`；`@deepseek-ai/dsh-client-ui-slots` README。
- 槽位外层锚点：`@deepseek-ai/dsh-client-ui-renderer` 的 `src/client/scoped-slots.tsx`（每个 outlet/条目都包 `div` 或 `span`，`display: contents`）；贡献者无法移除这些包装。
- 运行时没有货币价格：`@deepseek-ai/dsh-llm@0.3.0-rc.2` 的 `src/types.ts`、`src/index.ts` 只含 image request pricing；`dsh-token-meter/src/route-pricing.ts` 只处理图片/文件的 token 投影。
- 重试路由缺口与 header 真实性：`@deepseek-ai/dsh-token-meter/src/turn-usage.ts` 只在 `assistant/message` 传入 `message.source` 路由；`@deepseek-ai/dsh-session/src/types.ts` 的 `assistant/attempt` 无路由、`request/header` 带 `header.config`；`@deepseek-ai/dsh-agent-loop/src/agent.ts` 的 `buildRequest` 在路由变化/首次请求时记录 header，复用时沿用会话里的最后一次。
- 投影语义与缓存约束：DSH 文档 `docs/subsystems/session-projection.zh.md` 及 `src/usage-projection.ts` 的纯 fold / wire view。
- 配置投影方式：`@deepseek-ai/dsh-client-ui-chat` 的 `src/chat-settings.ts`、`src/index.ts`（volatile Config）与 `src/client/apply.ts`（`configForms.get`）；`@deepseek-ai/dsh-settings` 的 `src/schema.ts`（volatile 子树投影）、`src/index.ts`（`describe` 的 value 是 effective config）；`@deepseek-ai/dsh-hmr` README（volatile 变化就地提交、HMR 关闭则重启）。
- 运行版本：运行时 `Runtime.getVersion` 返回 `0.3.0-rc.2`；当前 profile 为 `web`。
