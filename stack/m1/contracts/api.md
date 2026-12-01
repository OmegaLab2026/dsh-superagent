# M1 事件信封与 API

## 事件信封

```json
{
  "id": "github:octocat/repo#1:comment:123",
  "source": "github",
  "actor": "octocat",
  "text": "@agent fix the failing test",
  "threadKey": "github:octocat/repo#1",
  "addressed": true,
  "human": true,
  "bot": false,
  "at": "2026-11-22T00:00:00.000Z",
  "meta": { "scope": "repo", "url": "https://..." }
}
```

- `id` 幂等键；同一 id 只接一次。
- `threadKey` 线程；同一线程的后续消息可直通/恢复。
- `addressed` 是否点名；`human` 是否人（bot 用 `bot: true`）。
- `meta` 只作上下文，不能改权限。

## API

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/events` | 事件进入 → disposition（accept/ignore/unavailable + reason + ticket） |
| GET | `/api/tickets?stage=&risk=` | 在途票与 stage |
| GET | `/api/tickets/:id` | 票详情 + decision card |
| POST | `/api/tickets/:id/decision` | `approve/reject/retry/stop/attach` |
| GET | `/api/decisions?thread=` | Decision 历史 |
| GET | `/api/review/queue` | 按风险与年龄排序 + WIP |
| POST | `/api/review/auto-accept` | `{enabled, rate}`；A 档自动/抽样 |
| GET | `/api/metrics` | 票/ready/决策/effect/escape/WIP |
| GET | `/api/health` | runtime/store/engine/effects |

错误：`{code, reason, detail?}`；写接口幂等键用事件 `id`。
