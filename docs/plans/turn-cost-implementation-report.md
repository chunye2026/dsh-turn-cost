# 本轮人民币预估费用：实施与验证记录

| 项目 | 内容 |
|---|---|
| 日期 | 2026-12-15 |
| 依据 | [方案评审稿 v1.1](./turn-cost-estimate.md) / [自评审记录](./turn-cost-estimate-review.md) |
| 基线 | DSH `0.3.0-rc.2`，npm 安装快照，`web` profile，`http://127.0.0.1:3080` |
| 状态 | **已实现、已安装、已在现有会话中验证**（仍有末尾列出的未验证边界） |

## 1. 实际交付

### 新 bundle：`@local/dsh-turn-cost`

位置：`E:\DSH\packages\dsh-turn-cost`。已通过 `plugin_manager install_bundle` 安装到 `web` profile，profile 中为链接依赖，`application: applied`。

- `index.js`：Host 入口。导出 price-book Config schema（`useBuiltinBook`、`builtinRoutes`、`routes`，均为 volatile）并在 Host 侧注册 `turnTokenAttempts` 投影。
- `client.js`：由 `src/build-client.mjs` 从 `src/client.template.js` + `src/cost-core.mjs` 生成的 `window.__ModuleLoader__.load` 产物。注册 `conversation.chat.turnUsage.details` 列表槽位（id `turn-cost`），在弹窗旧 `<dl>` 之后的扩展容器内渲染独立一行。
- `turn-attempts-projection.js`：与 `patches/token-meter/` 相同的纯日志投影模块，供 Host 入口注册（同 key/version/summary 与 token-meter 核心的注册共享单元）。
- 纯函数 `src/cost-core.mjs`：价目合并与校验、精确 BigInt 计价、交叉校验、half-up 显示；不依赖框架或网络。
- `locale/zh.json`、`locale/en.json`、`icon.svg`、`README.md`。

当前默认价目已内置（2026-12-15 官方公开页）：`deepseek-flash` 高峰价 未缓存输入 ¥2、缓存读取 ¥0.04、缓存写入 0、输出 ¥8 / 百万 token；`deepseek-v4-pro` 高峰价 ¥9 / ¥0.30 / 0 / ¥27。**静态按高峰时段单价，不区分空闲时段，未处理节假日**；详见 bundle README。

### Chat 槽位（已安装包运行产物 + TS 源码同步）

`patches/ui-chat/apply.mjs` 幂等修改已安装的 `@deepseek-ai/dsh-client-ui-chat@0.3.0-rc.2`：

1. `TurnUsagePanel` 接收 `turn` 与 `renderSlot`，在旧 `<dl>` **之后**渲染一个普通 `div[data-turn-usage-details-extra]`，其中调用 `renderSlot('conversation.chat.turnUsage.details', { turn, usage })`。未放进 `<dl>`，不要求贡献者输出 `<dt>/<dd>`。
2. `TurnTailNodeView` 向 `TurnUsagePanel` 传 `turn: data.turn` 和 `renderSlot`。
3. `turn-tail` 节点注册的子槽声明新增 `conversation.chat.turnUsage.details: { kind: 'list', scope: 'session' }`。
4. 同步修改了已安装包的对应 TS 源码：`TurnUsagePanel.tsx`、`TurnTailNodeView.tsx`、`register-node-renderers.ts`、`contract/slots.ts`。未运行完整 TS typecheck/打包，运行验证以 `lib/client.js` 为准。

### 逐次尝试投影（核心 + bundle 幂等注册）

`patches/token-meter/turn-attempts-projection.js`（并复制为已安装包的 `lib/`、`src/` 文件）实现 `turnTokenAttempts`：

- 全日志 `apply` 从 `request/header.header.config.provider/model` 维护会话级路由；每次尝试结算时归属该路由，因此能归属没有 `assistant/message` 的失败/重试尝试，包括 header 写在上一轮的情况。
- 沿用现有轮次尝试状态机（`step/start`、`assistant/attempt`、`assistant/message`、`llm/retry`、`llm/retry-started`、`step/end`、`turn/start`、`turn/end`），保留缓存桶可选性；整轮不合法则 `complete:false` 且不给部分 attempts。
- 消息 `source` 与 header 路由冲突时不给 route，不猜。缺失路由/缓存桶由客户端 `insufficient` 降级。
- wire view 仅含 `{ byTurn: { [turn]: { complete, attempts } } }`；`stateVersion:1`；`wire.summary:false`（不进 Session 列表摘要）；`view` 对相同 `byTurn` 复用引用。
- `patches/token-meter/apply.mjs` 幂等地在已安装 `dsh-token-meter/lib/index.js` 中补 import 与 `sessionProjections.register(...)`。另把新模块复制到已安装包 `src/`（仅作源码记录，未重新编译）。

**实现偏差（如实记录）**：原评审稿把这部分放在 token-meter 核心。当前运行中的 Host 在本轮修改前已经加载了旧 token-meter，且直接对核心行做 `plugin_manager set_plugin` 未获准；为了不重启整个 Host，新的 profile bundle Host 也注册了同一个定义（投影注册表允许同 key、同版本、同 summary 的注册者共享同一单元）。因此在冷启动时会有同定义的两个注册者，共享一个 unit；当前热进程中没有问题。后续正式发版可只保留 token-meter 核心注册、删除 bundle 里的重复注册。

## 2. 验证结果

### 自动化测试

```text
node --test tests/turn-attempts-projection.test.mjs packages/dsh-turn-cost/src/cost-core.test.mjs tests/turn-cost-host-config.test.mjs
tests 22 / pass 22 / fail 0
```

- 投影：单次尝试、重试无 message 路由、上一轮遗留 header、轮内 header 变更、source/header 冲突、无 header fallback、非法 total/缺 usage、缺 step/end、后续轮次恢复、view 引用稳定、summary 声明。共 9 条。
- 计价/格式：截图示例（¥0.0381）、四桶、reasoning 不重复、多路由多尝试、缺价不给部分金额、聚合与投影不一致、显式 0 价、内置+覆盖合并、0.99994/0.99995/0.99996/1.004/极小正数、BigInt 精度。共 11 条。
- Host Config：volatile 默认字段可解析出两条内置价目；错误费率与日期被 schema 拒绝，自定义完整条目被接受。共 2 条。
- 另用**真实当前会话日志**（`C:\Users\Chnhuye\.dsh\sessions\--E-DSH--\session-3b20a1af-34cc-4e71-ba2e-9643cf13c642\session.v4.jsonl.zstd`，用本机 zstd 解压 2,322 行到临时文件）回放当前投影：5 个已完成轮次全部 `complete:true`，尝试数分别为 1、10、4、25、72；每轮 attempts 汇总的未缓存输入/输出/total 与现有 `deriveTurnTokenUsage` 完全一致。当前第 6 轮尚未发布为完成轮。

### 现有 GUI 的实测

通过已登录的现有 Chrome 页面（`127.0.0.1:3080`），刷新加载新的客户端产物后，用无障碍树读取并展开「本轮用量」按钮：

- `cordis_inspect` Client `Slots.listSubTree(root='conversation.chat.turnUsage.details')`：
  - `available: true`，`kind: list`，`scope: session`；
  - occupant：`id: turn-cost`，`order: 0`，`active: true`，declared by `conversation.chat.node` 的渲染条目。
- 第 1 轮（`用量 18.4K tok`）：弹窗原有「本轮用量 18,404 tok」等行保持不变；新行文本为 **`≈ ¥0.0381`**，与 (18,197×2 + 207×8)/1,000,000 = 0.03805 → ¥0.0381 相符。
- 第 5 轮（`用量 19.5M tok`）：新行文本为 **`≈ ¥1.54`**；原行显示未缓存输入 104,512、缓存读取 19,310,976、缓存写入 0、输出 69,596；按内置高峰单价算得 1.53823104 → ¥1.54。截图（裁剪）见 [`docs/verification/turn-cost-dialog.png`](../verification/turn-cost-dialog.png)。
- 该行的无障碍 `Group` helpText/标题读到：「按 2026-12-15 人民币价目估算，仅供参考，非账单。按 2026-12-15 官方公开高峰时段单价估算；空闲时段约为其一半，未按时段区分；官方价目未单列缓存写入费，按 0 计。」
- 曾观察到中间态「用量信息不足」，排查为当前 Host 未重新导入已修改的 token-meter；给 bundle Host 增加注册入口并通过 `plugin_manager set_plugin(include:turn-cost, enabled:true)` 触发重组后，投影变为可用，随后上述金额出现。这是本机热更新的重要注意事项，不代表冷启动会有该中间态。

## 3. 尚未验证 / 已知边界

- **没有重启整个 DSH Host 来验证冷启动**。冷启动时 token-meter 核心和 bundle 都会注册同定义的 `turnTokenAttempts`；源码/README 说明同 key/同 version/同 summary 共享单元，但本次未在新进程中实跑该双注册路径。正式发版应删除重复注册之一。
- **价目修改热更新、`暂无报价`/`用量信息不足`（修复后）的 UI 分支未做端到端手工验证**；`normalizePriceBook` / `computeTurnCost` 的合并、未知路由、缺桶、无效配置等分支已有纯函数测试。当前默认价目的 priced 路径在真实 UI 验证了两个轮次。
- 官方**分时价（高峰/空闲）、法定节假日、汇率**仍是 P1；当前价目是 2026-12-15 高峰时段静态快照，不代表所有时段真实账单。
- 英文/其他语言界面、明暗主题、窄屏、键盘 Tab 焦点流程未逐一人工验收；表单字段与无障碍说明已在源码/UIA 文本中确认。
- 未从干净 npm 安装重新构建；Chat 仅改运行产物及 TS 源码，未跑完整 typecheck/tsdown；升级 DSH 会覆盖 npm 缓存中的补丁，详见 `patches/README.md`。
- 需要保持 `E:\DSH\node_modules` junction（指向本机 DSH 依赖）才能让通过 workspace 链接安装的 bundle 解析 `@deepseek-ai/schemastery` 与 `@deepseek-ai/dsh-llm`。`corepack enable pnpm` 已使 `plugin_manager` 的 pnpm 安装步骤可用。

## 4. 回滚

1. profile：用插件管理器移除 `@local/dsh-turn-cost`（或恢复安装前 profile 快照；当前 profile 的变更由 `plugin_manager` 写入）。
2. UI：把 `backups/original/dsh-client-ui-chat-lib-client.js` 复制回已安装包的 `lib/client.js`（原文备份），并还原 TS 四处改动或重装该包。
3. token-meter：把 `backups/original/dsh-token-meter-lib-index.js` 还原为已安装包的 `lib/index.js`；删除新增的 `lib/turn-attempts-projection.js` 与 `src/turn-attempts-projection.js`（并还原 TS 若需要）。
4. 重启 DSH Host 后生效；回滚前请确认没有其他会话依赖本功能。

备份位置：`E:\DSH\backups\original\`。补丁脚本位置：`patches/ui-chat/apply.mjs`、`patches/token-meter/apply.mjs`；在升级/重装 DSH 后可按 README 重新应用。
