# M1 领域契约

## 枚举

- Strength：`explicit` | `inferred` | `not_admitted`
- Decision：`accept` | `stop` | `ignore` | `unavailable`
- Report：`progress` | `waiting` | `ready` | `blocked` | `failed` | `dropped`
- Stage：`person/delivery` | `person/answer` | `person/review` | `person/blocked` | `person/failed` | `working/queued` | `idle` | `working` | `ended`
- teamMode：`off` | `lite` | `executor` | `full`
- Risk：`A` | `B` | `C` | `D`

## Ticket

```json
{
  "id": "t-...",
  "title": "one line",
  "origin": { "triggerId": "e-...", "threadKey": "github:o/r#1", "source": "github" },
  "mandate": { "policyVersion": "p-...", "strength": "explicit", "basis": "addressed",
    "scope": "repo", "matchedRules": [], "sender": "me", "source": "github", "acceptedAt": "..." },
  "execution": { "sessionId": "worker-...", "directory": null, "branch": null, "pr": null },
  "assignments": [{ "id": "a-...", "state": "pending", "createdAt": "..." }],
  "inputs": [],
  "subscriptions": ["github:o/r#1"],
  "review": { "tier": null, "card": null, "sampled": false, "decision": null },
  "evidence": [],
  "attention": null,
  "deliveryError": null,
  "humanSinceReport": false,
  "team": { "mode": "executor", "members": [], "phase": "planning" },
  "createdAt": "...",
  "ended": null
}
```

## Stage 计算

1. `ended` → `ended`
2. `deliveryError` → `person/delivery`
3. `attention` → `person/answer`
4. 最新 Report `ready` → `person/review`
5. `blocked`/`failed` 且人未回 → `person/blocked`/`person/failed`
6. 无 Assignment 或 pending → `working/queued`
7. `waiting` 或 Assignment ended → `idle`
8. 其余 → `working`

## 不变量

- Engine 唯一写入；命令一个事务。
- 同一事件只建一张票；同一 `decide` 返回同一结果。
- `ready` 不等于完成；有 PR 跟 PR，合并/关闭才结单。
- Mandate 建票后不可变；B9 重验本期出界。
