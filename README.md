# DSH 本轮人民币预估费用（本地实现）

本工作区是在本机 DSH `0.3.0-rc.2` 上实现的「本轮用量」弹窗费用估算功能。

## 目录

| 路径 | 内容 |
|---|---|
| [`packages/dsh-turn-cost/`](packages/dsh-turn-cost/) | 已安装到 `web` profile 的动态 bundle：Host volatile 价目配置、Client 费用行、纯函数计价、投影模块 |
| [`patches/`](patches/) | 对已安装 `dsh-token-meter` 与 `dsh-client-ui-chat` 运行产物的幂等补丁及说明 |
| [`tests/turn-attempts-projection.test.mjs`](tests/turn-attempts-projection.test.mjs) | 逐次尝试投影单测 |
| [`packages/dsh-turn-cost/src/cost-core.test.mjs`](packages/dsh-turn-cost/src/cost-core.test.mjs) | 计价/舍入/合并单测 |
| [`docs/plans/turn-cost-estimate.md`](docs/plans/turn-cost-estimate.md) | 方案评审稿（含自评审后修订 v1.1） |
| [`docs/plans/turn-cost-estimate-review.md`](docs/plans/turn-cost-estimate-review.md) | 自评审记录 |
| [`docs/plans/turn-cost-implementation-report.md`](docs/plans/turn-cost-implementation-report.md) | 实施、验证结果、已知边界和回滚 |
| [`docs/verification/turn-cost-dialog.png`](docs/verification/turn-cost-dialog.png) | 实际弹窗中的费用行截图（裁剪） |
| [`backups/original/`](backups/original/) | 修改前的核心运行产物备份 |

## 验证

```powershell
node --test E:\DSH\tests\turn-attempts-projection.test.mjs E:\DSH\packages\dsh-turn-cost\src\cost-core.test.mjs E:\DSH\tests\turn-cost-host-config.test.mjs
node E:\DSH\packages\dsh-turn-cost\src\build-client.mjs   # 修改 src/client.template.js 或 src/cost-core.mjs 后重建 client.js
```

## 关键限制

- 你当前会话的 DSH 是通过 npm 安装的快照，核心补丁直接落在该安装的 `lib/` 中并在运行进程生效；**升级/重装 DSH 会覆盖它们**，见补丁说明。
- 默认价目是 2026-12-15 官方公开**高峰时段静态单价**；不区分空闲/高峰、不含节假日与汇率（方案 P1）。
- 本机开发链接布局依赖 `E:\DSH\node_modules` junction 与已启用的 corepack pnpm；详见各 README 与实施记录。
