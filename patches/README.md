# DSH 0.3.0-rc.2 核心运行产物补丁

这些补丁只针对本机 npm 安装快照的 `@deepseek-ai/dsh-token-meter@0.3.0-rc.2` 与 `@deepseek-ai/dsh-client-ui-chat@0.3.0-rc.2`。没有源码检出或打包工具链，因此当前通过已编译运行产物（以及 Chat 的 TS 源码）生效；升级/重装 DSH 会丢失这些修改。

## 文件

| 文件 | 用途 |
|---|---|
| `token-meter/turn-attempts-projection.js` | 新 `turnTokenAttempts` 纯日志投影的源（ESM）；同时会复制到已安装包的 `lib/` 与 `src/` |
| `token-meter/apply.mjs` | 幂等补丁：复制模块，给已安装的 `token-meter/lib/index.js` 补 import 与 `sessionProjections.register(...)` |
| `ui-chat/apply.mjs` | 幂等补丁：在 Chat 的 `lib/client.js` 中加入旧的用量弹窗之后的新槽位、`turn/usage/renderSlot` 传参，并验证整文件可被 Acorn 解析。同时需手动保留已同步的 TS 源码改动（见下） |

## 应用

环境需从 DSH profile 启动的 shell 中拿 `DSH_INSTALL_DIR`（本机为 `C:\Users\Chnhuye\AppData\Local\npm-cache\_npx\61dd95c44a211f56\node_modules\@deepseek-ai\dsh`）；脚本也可回退到本机快照的绝对路径。

```powershell
node E:\DSH\patches\token-meter\apply.mjs
node E:\DSH\patches\ui-chat\apply.mjs
```

`apply.mjs` 重复运行是幂等的；若上游版本文本已变化，脚本在写入前检查锚点并拒绝修改。Chat 补丁会先解析修改后的完整脚本再写盘。

同时在已安装 Chat 包中同步了 TS 源码（不会被当前运行使用，仅保持可读性/未来重建依据）：
`src/client/chat/TurnUsagePanel.tsx`、`TurnTailNodeView.tsx`、`src/client/chat/register-node-renderers.ts`、`src/client/contract/slots.ts`。未跑 typecheck/重新打包，运行验证以编译产物为准。

## 注意

- `@local/dsh-turn-cost` 的 Host 入口也会注册同定义的投影，便于在旧 Host 进程不重启时通过 `plugin_manager set_plugin(include:turn-cost, enabled:true)` 触发 profile 重组后立即使用；冷启动时两个注册者共享同 key 同版本同 summary 的 unit。正式发版应只留一个注册者。
- 当前 workspace 有一个 `node_modules` junction 指向 DSH 安装的依赖。bundle 通过 workspace 链接安装后，Host 的 `@deepseek-ai/schemastery` / `@deepseek-ai/dsh-llm` 解析依赖此 junction；否则请把依赖发布/安装到 bundle 的包目录。
- 原始文件备份在 `E:\DSH\backups\original\`。回滚方式见[实施与验证记录](../docs/plans/turn-cost-implementation-report.md#4-回滚)。
