# 「本轮用量」人民币预估费用方案：自评审记录

| 项目 | 内容 |
|---|---|
| 被评审文档 | [方案评审稿 v1.0](./turn-cost-estimate.md)，2026-12-15 |
| 本轮结论对应版本 | 已按本记录修订的 [方案评审稿 v1.1](./turn-cost-estimate.md) |
| 评审日期 | 2026-12-15 |
| 基线 | 本机 DSH `0.3.0-rc.2`、`web` profile |
| 方法 | 逐条对照本机安装的源码与文档；另做一次独立评审代理交叉复核；只读检查，期间未安装插件、未修改 profile |
| 结论 | **修订后通过，进入技术验证小样，再进入实现**。v1.0 的核心架构成立，但有 1 个会破坏「重试正确计价」承诺的数据缺口和 3 个需要收紧的接口/生效条件；v1.1 已修订，仍有多项实现前必须用最小动态 bundle 实测的假设（第 4 节） |

## 1. 结论先行

方案方向值得做：按每次模型尝试的精确 token 分桶计价、缺失价目时拒绝给部分金额、价格与 Session 日志分离、以独立 bundle 提供展示，这些原则经过核对成立。没有发现比「Chat 新槽位 + token-meter 的纯日志尝试投影 + 独立费用 bundle」更简单且同样正确的替代路径。

但 v1.0 **不能直接按原文进入实现验收**：它在「多路由、重试可正确汇总」上过度承诺；把价目内置数据到客户端的通路、volatile 配置热更新的适用条件、弹窗槽位的 DOM/无障碍可行性写成了既定能力。前一项是数据来源问题，后三项是设计与验收边界问题。v1.1 已分别引入 `turnTokenAttempts` 投影、明确 ConfigForm 有效值路径、限定 HMR 生效条件，并把槽位移出旧 `<dl>`。

**放行条件：**先花约 0.5 人日做技术验证小样（volatile 价目经 Settings→ConfigForm 往返及更新、动态 bundle 的客户端 `useProjection`、slot 在弹窗扩展区的渲染）。小样通过后按 v1.1 第 10 节实施；真实单价与来源核对是发布前依赖，不阻塞方案方向。

## 2. 发现与处置

| 编号 | 级别 | 发现 | 证据 | v1.1 处置 / 状态 |
|---|---|---|---|---|
| F1 | **重要**：会把重试判成无法计价 | v1.0 的「逐次尝试明细」只从现有 `deriveTurnTokenUsage` 导出。该折叠只在 `assistant/message` 从 `message.source` 取路由；`assistant/attempt` 的载荷只有 turn/step/stream，`llm/retry` 结算时 `closeOpen()` 也不带路由。因此有上报 usage 的失败/重试尝试 route 为空，整轮 `routes` 也可能缺失。只在 Chat 层把聚合函数改细，修不了这个缺口。 | `dsh-token-meter/src/turn-usage.ts:226-260`、`:239-249`；`dsh-session/src/types.ts:350-355`；`dsh-agent-loop/src/agent.ts:653-673`；`dsh-client-ui-chat/src/client/conversation-nodes/turn-tail.ts:150-161`。权威路由在 `request/header.header.config`（types.ts:390-395），但 header 是会话级状态，复用时未必落在本轮或本轮 chat 的匹配列表内。 | **已修订（设计）**：取消「导出聚合明细」作为主要数据来源，改为 token-meter 新增 wire 投影 `turnTokenAttempts`，从会话开头维护最近 header 路由并给每次尝试归属；Chat 的 owner 不再携带 attempts，费用插件用 `useProjection` 读取并与已显示 usage 交叉校验。补充上一轮遗留 header、同一步重试、全失败重试、header 冲突/缺失的测试。**实现测试通过前不得对外宣称重试必可计价。** |
| F2 | **重要**：内置价目到客户端的路径没闭环 | v1.0 说 Host 提供内置价目、Client 响应式读取，但没说明内置表如何到客户端；Settings 只投影活动条目的 volatile 字段，并经 effective config 输出值。客户端若自行再带一份内置表，还有重复合并/版本不一致的风险。`ui-chat` 只证明了标量 volatile 的用法，嵌套 `routes` 的动态键、热更新未实测。 | `dsh-settings/src/index.ts:304-334`（只投影 volatile 表单、value 来自 effectiveConfig）；`dsh-settings/src/schema.ts:37-46`（volatile 子树保留）；`dsh-client-ui-chat/src/client/apply.ts:163` 的 `configForms.get` 用法是标量偏好。 | **已修订（待实测）**：把整个价目表放在一个 volatile 字段下，内置默认作为 Host Config 默认值，Settings 的 `value` 是唯一有效价目表，Client 不再二次合并；若动态键不往返就改数组条目。将最小插件验证列为步骤 0，未通过不动核心包。 |
| F3 | **重要**：热更新被写成无条件保证 | v1.0 以「改价无需重启」为验收项，但 V1 没有价目编辑页面，只说从 profile 配置/配置编辑器编辑。实际只有 volatile 字段变化且 HMR 行使 Loader 就地提交；HMR 关闭、非 volatile 改动、Host 条目启动失败时会重载/重启或不可用。 | `dsh-hmr/README.zh.md:27`（禁用 HMR 则重启后生效）、`:59`（仅 volatile 变化由 Loader 就地提交）；`dsh-settings/src/index.ts:310,388-391` 只允许 volatile 字段；本会话插件清单显示当前 `web` profile 的 `hmr` 活动。 | **已限定（文档/验收）**：当前 `web` profile 且仅改 volatile 时验收「保存后弹窗重算」；其他环境或改动按正常生命周期重载/重启。V1 不提供专用价目编辑页，列为 D8。 |
| F4 | **重要**：列表槽位放进现有 `<dl>` 不合法 | v1.0 打算把新 slot 渲染在「输出」之后、旧 `<dl>` 内，让贡献者输出 `<dt>/<dd>`。slot 渲染器会为每个 outlet 和条目加自己的 `div`/`span` 锚点（`display: contents`、`data-slot-item`、错误边界／崩溃占位），贡献者无法去掉；它们不属于 `<dl>` 允许的内容模型，不能承诺定义列表语义。 | `dsh-client-ui-renderer/src/client/scoped-slots.tsx:1397-1443`（outlet 锚点）、`:1538-1565`（列表条目锚点）；`dsh-client-ui-chat/src/client/chat/TurnUsagePanel.tsx:52-104`（现有 dialog 与 `<dl>`）；slot 的卸载/崩溃状态也会改变 DOM。 | **已修订（UI 设计）**：槽位保留，但渲染在现有 `<dl>` 结束之后、同一弹窗内的普通扩展容器里；只用样式对齐既有视觉，插件输出自己的可见标签/数值行，不用 `<dt>/<dd>`；补充扩展区 DOM 合法性与回归测试。 |
| F5 | **建议**：舍入的位数阈值有歧义 | v1.0 同时规定精确金额 `< ¥1` 四位、`≥ ¥1` 两位，且只在显示时舍入。`0.99996` 按精确值属于 `<¥1`，四位 half-up 得 `1.0000`，与「≥¥1 用两位」相撞，验收用例会有两种解释。 | v1.0 §5.4 的显示规则；四舍五入进位边界。 | **已修订**：先求四位 half-up 候选 `R4`；`R4<1` 显示四位（极小非零 `<¥0.0001`），`R4≥1` 再对原始精确值 half-up 到两位。加入 `0.99994 / 0.99995 / 0.99996 / 1.004 / 0.000049 / 0.00005` 等边界测试。 |

## 3. 核对后保留的设计

以下判断经源码/文档核对或推导后成立，v1.1 未改变：

- **弹窗内没有现成扩展点**；动态插件不能直接插入弹窗，必须给 Chat 增加新 slot。该 slot 只有在原有 `tokenUsage` 存在、详细模式下才会渲染。
- **聚合用量不足以计价**：`TurnTokenUsage` 只有整轮总数与去重 `routes`，没有逐路由 token；按整轮聚合乘价对多路由/重试会错。
- **金额绝不能放进日志驱动的投影并以缓存值返回**：配置/时段变化不产生 Session 事件，投影 view 不重算；正确分工是投影给 token/路由事实，价格在客户端用当前价目求值。
- **精确分母**：`reasoningTokens` 已包含在 `outputTokens` 中，不能再加一次；缓存读、缓存写、未缓存输入是互不重叠的桶；缺失桶不得补 0。
- **保守降级**：任一路由未定价不出部分合计，缺路由/桶/生命周期证据不出金额；价目为 0 必须显式配置。
- **合同边界**：仍然只承诺按当前价目和 provider 上报 token 计算的参考值，不是账单；V1 不含时段折扣、汇率、历史价格快照、预算或实时预测。
- **方案 A 优于仅改现有 `turnTail` 的降级方案**：后者不在「本轮用量」弹窗内，且现有 owner 不带用量；只适合作为不改核心时的临时折中。

## 4. 尚未验证的假设与放行门槛

| 编号 | 待验证 | 验证方式 | 失败时 |
|---|---|---|---|
| U1 | 动态 bundle 的 Host Config 中嵌套 `routes` 价目可作为 volatile 子树被 Settings 投影；客户端的 `configForms.get` 能收到 effective value，修改后能刷新；不激活/无 namespace 时能降级 | 最小动态 bundle 与真实 Settings 镜像做往返测试，覆盖内置默认、覆盖、改价、删除条目 | 改价目为数组条目或扁平字段；仍不行则先改为只读通道，不改变「唯一有效表」契约；必要时缩小 V1 范围 |
| U2 | 新子槽位可从 `TurnUsagePanel`（portaled dialog）渲染并收到 session 标准 `useProjection`；宿主内边界的组件更新与卸载正确 | 先在最小 Chat 改动上做类型检查/组件渲染测试 | 调整槽位声明位置/传参方式；不退回旧 `<dl>` 内嵌套 |
| U3 | 本机真实价目：`deepseek-official/deepseek-flash` 的四个单价、是否有不同的缓存写入计费、核对日期与来源 | 以官方公开价目手录并记录 `asOf`/URL，发布前复核 | 未核对的路由不内置，显示「暂无报价」，不猜价 |
| U4 | 长会话下 `turnTokenAttempts` 的 wire 载荷/内存可接受，`summary:false` 确实不带进 Session 列表 | 长会话回放基准与投影测试 | 仅保留最近窗口并让更早轮次降级，或只按已打开轮次提供 |
| U5 | HMR 就地更新的完整链路（profile 文件、Settings mirror、订阅组件）在本次 `web` profile 实跑成立 | 启动后改一条假价目并观察弹窗；再在 HMR 关闭时验证重载路径 | 把验收降为保存后重载生效；不再做无条件热更新声明 |

本评审**没有**把「最小动态 bundle 可行」当作已验证事实；U1、U2 失败会改变实现细节但不必改变数据分工。

## 5. 修订后的工作量与建议

- 新增 `turnTokenAttempts` 投影及路由归属测试、0.5 人日技术验证小样后，估算由 v1.0 的 2.5–5 人日修正为 **3.5–6 人日**（不含上游发布等待与真实价目核对）。
- 决策清单由 D1–D7 增为 **D1–D8**：D2 更新为包含纯日志尝试投影；D6 明确舍入判定；新增 D8（价目编辑与配置生效边界）。
- 建议顺序：技术验证小样 → 投影及单测 → Chat 槽位 → 费用 bundle → 集成验收。在投影与算价单测未绿前，不开始真实 UI 的验收结论。
- **最终意见：修订后通过。** 这是方案层面的通过；实现阶段仍需用测试证明 F1 的重试路由归属、F2 的有效价目传递与 F4 的新槽位渲染。

## 6. 证据索引（本机安装包路径）

- `C:\Users\Chnhuye\AppData\Local\npm-cache\_npx\61dd95c44a211f56\node_modules\@deepseek-ai\dsh-token-meter\src\turn-usage.ts`
- `C:\Users\Chnhuye\AppData\Local\npm-cache\_npx\61dd95c44a211f56\node_modules\@deepseek-ai\dsh-session\src\types.ts`
- `C:\Users\Chnhuye\AppData\Local\npm-cache\_npx\61dd95c44a211f56\node_modules\@deepseek-ai\dsh-agent-loop\src\agent.ts`
- `C:\Users\Chnhuye\AppData\Local\npm-cache\_npx\61dd95c44a211f56\node_modules\@deepseek-ai\dsh-client-ui-chat\src\client\chat\TurnUsagePanel.tsx`
- `C:\Users\Chnhuye\AppData\Local\npm-cache\_npx\61dd95c44a211f56\node_modules\@deepseek-ai\dsh-client-ui-chat\src\client\conversation-nodes\turn-tail.ts`
- `C:\Users\Chnhuye\AppData\Local\npm-cache\_npx\61dd95c44a211f56\node_modules\@deepseek-ai\dsh-client-ui-renderer\src\client\scoped-slots.tsx`
- `C:\Users\Chnhuye\AppData\Local\npm-cache\_npx\61dd95c44a211f56\node_modules\@deepseek-ai\dsh-settings\src\index.ts`
- `C:\Users\Chnhuye\AppData\Local\npm-cache\_npx\61dd95c44a211f56\node_modules\@deepseek-ai\dsh-settings\src\schema.ts`
- `C:\Users\Chnhuye\AppData\Local\npm-cache\_npx\61dd95c44a211f56\node_modules\@deepseek-ai\dsh-hmr\README.zh.md`
- `C:\Users\Chnhuye\AppData\Local\npm-cache\_npx\61dd95c44a211f56\node_modules\@deepseek-ai\dsh\docs\subsystems\session-projection.zh.md`
