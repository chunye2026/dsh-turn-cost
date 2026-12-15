# 本轮费用估算 · `@local/dsh-turn-cost`

在详细模式的「本轮用量」弹窗里，在「输出」下方增加一行：

```text
预估费用（人民币）                ≈ ¥0.0381
```

- 按**每次模型尝试**的 `provider/model` 路由与四类精确 token（未缓存输入、缓存读取、缓存写入、输出）计费，重试和一轮内多路由也分别计算。
- 金额使用 BigInt 精确十进制运算；`reasoningTokens` 已含在输出里，不会重复计费。
- 缺失必要数据或价目时显示「用量信息不足 / 暂无报价」，不显示 0 或部分合计。
- 只是参考估算，**不是账单**。

## 当前默认价目（2026-12-15）

默认价目来自 [DeepSeek 官方模型与价格](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)（当天读取）。V1 是静态价目，**默认采用高峰时段单价**：

| 模型（provider: `deepseek-official`） | 未缓存输入 / 百万 tok | 缓存读取 / 百万 tok | 缓存写入 / 百万 tok | 输出 / 百万 tok |
|---|---:|---:|---:|---:|
| `deepseek-flash` | ¥2 | ¥0.04 | 0（官方未单列） | ¥8 |
| `deepseek-v4-pro` | ¥9 | ¥0.30 | 0（官方未单列） | ¥27 |

**重要限制：**官方价目区分高峰与空闲时段（空闲约为高峰一半）。本版未按请求时间区分时段，也没有节假日日历，因此空闲时段或节假日的估算可能偏高；该说明也放在费用行的提示/无障碍说明里。分时价与汇率是方案的 P1，不在本次实现范围。

## 配置

Host 条目的 Config 暴露三个 volatile 字段：`useBuiltinBook`（默认 `true`）、`builtinRoutes`（默认内置表）、`routes`（用户追加/覆盖）。`routes` 中相同 `provider/model` 的条目会整条替换内置条目；`useBuiltinBook: false` 可关闭内置表。可以在 profile 配置中覆盖，例如：

```yaml
- id: turn-cost
  name: '@local/dsh-turn-cost'
  config:
    routes:
      - provider: deepseek-official
        model: deepseek-flash
        uncachedInputPerMillionCny: "1.5"
        cacheReadPerMillionCny: "0.03"
        cacheWritePerMillionCny: "0"
        outputPerMillionCny: "6"
        asOf: "2026-12-15"
        source: "示例：手工录入的价目"
```

四条费率必须是人民币元/百万 token 的十进制字符串（最多 12 位小数，不接受负值/科学计数）；`asOf` 为 `YYYY-MM-DD`。`source`/`note` 可选，只用于说明。价目值由 Host 的有效 Config 单项提供给客户端，客户端不再带第二份内置表。字段是 volatile：当前 `web` profile 的 HMR 开启时，只改这些字段可以由 Loader 就地提交；无 HMR 或改普通配置时按重载/重启生效。V1 没有专门的价目管理页面。

## 依赖与安装

这个目录是本机 DSH `0.3.0-rc.2` 的本地实现包，不是从 npm 发布的成品。它依赖：

1. Chat 的 `conversation.chat.turnUsage.details` 槽位（工作区 `patches/ui-chat/apply.mjs`，对已安装的 `@deepseek-ai/dsh-client-ui-chat` 打补丁）。
2. `turnTokenAttempts` 纯日志投影（工作区 `patches/token-meter/`，`@deepseek-ai/dsh-token-meter` 核心补丁；本 bundle 的 Host 入口也以同 key、同 stateVersion、同 wire.summary 幂等注册同一个模块，方便已启动的 Host 通过 HMR 立即使用）。
3. 动态客户端使用的 `react` / `react-dom` 由 DSH 的 `window.__ModuleLoader__` 提供；Host 的 `@deepseek-ai/schemastery` 与投影依赖由工作区 `node_modules` junction 指向当前 DSH 安装的依赖（本机开发链接布局需要它）。

在当前环境安装（`plugin_manager` 的 `install_bundle`，目标为本目录绝对路径）后，启用 `turn-cost` 行。它只读 Session 事件和配置，不联网、不调用模型、不注册工具、不写 Session 日志。

## 开发与测试

```powershell
# 构建纯 JS 客户端产物（src/client.template.js + src/cost-core.mjs → client.js）
node E:\DSH\packages\dsh-turn-cost\src\build-client.mjs

# 纯函数 + 投影单测（在 0.3.0-rc.2 的快照上）
node --test E:\DSH\tests\turn-attempts-projection.test.mjs E:\DSH\packages\dsh-turn-cost\src\cost-core.test.mjs E:\DSH\tests\turn-cost-host-config.test.mjs
```

已知实现边界见 [`docs/plans/turn-cost-implementation-report.md`](../../docs/plans/turn-cost-implementation-report.md)。该文件同时记录与评审稿的偏差、验证结果和回滚方式。
