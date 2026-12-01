# M1 契约

- 版本：v1.0（2026-11-22）
- 状态：冻结（票 14）；接口文件单写者
- 接缝：HTTP API 为主 + Engine 进程内 + `inbox/state` 兼容；外部 1 + 内部 2，不接受第四种入口

## 模块

| 模块 | 职责 | 对外 |
|---|---|---|
| `domain` | 枚举、ID、stage 计算 | 无 |
| `store` | SQLite 八表、事务、仓储 | 无 |
| `auth` | gate / 准入表 / 规则 / Mandate / Policy 版本 | 无 |
| `engine` | 事件 → Decision → Ticket；report/attach/stop/retry/pause | 进程内 |
| `effects` | 6 类持久 effect、退避、health | 无 |
| `outbox` | 消息收据、顺序、丢弃 | 无 |
| `acceptance` | A/B/C/D、decision card、抽样、WIP、escape rate | 无 |
| `api` | HTTP 管理接口 | 唯一外部接缝 |
| `migration` | 35 票台账导入、兼容适配 | 无 |

## 不变量

1. Engine 是 Trigger / Thread / Decision / Ticket 的唯一写入方。
2. 每个命令一个事务；effect 在事务内入队，提交后执行。
3. 同一事件两次 `receive` 只建一张票；同一 `decide` 返回同一结果。
4. 授权只在 `decide` 里判一次；评论正文只是输入。
5. Mandate 建票后不可变；本阶段不做恢复前重验（B9 出界）。
6. 票的 stage 由票自身状态计算，不跟随 Executor Session。
7. `ready` 不等于完成：有 PR 跟 PR，合并/关闭才结单。

## 本阶段出界

B8 Eval 超时、B9 重验、C4 完整执行变量、A4 Correlation、E2 六页签、F6 飞书、F7 多机、G6 全量接收、G7 飞书事件、D2 Prompt 版本、J4 并发/迁移边界测试。
