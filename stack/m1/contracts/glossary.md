# 术语表（E5 契约）

| 术语 | 中文 | 说明 |
|---|---|---|
| Trigger | 触发 | 一个不可变事件 |
| Thread | 线程 | 同一来源的时间序列 |
| Decision | 决定 | accept / stop / ignore / unavailable |
| Mandate | 授权 | 建票时的 Policy 版本、范围、强度、命中规则 |
| Ticket | 工单 | 一张被授权的工作 |
| Assignment | 派工 | 票与一次执行绑定的记录 |
| Report | 报告 | progress / waiting / ready / blocked / failed / dropped |
| Stage | 阶段 | person/*、working/queued、idle、working |
| Subscription | 订阅 | 票与线程的上下文关系 |
| Channel | 渠道 | 回复写回来源的出口 |
| Review tier | 验收档 | A 低风险 / B 中风险 / C 高风险 / D 不合格 |
| Decision card | 决策卡 | 一屏验收卡片 |
| escape rate | 漏放率 | 自动/抽样通过后被发现问题的比例 |
| WIP | 在审上限 | ready 队列的软上限 |
| teamMode | 团队模式 | off / lite / executor / full |
| owner | 票主 | 持有票、唯一回报 ready 的角色 |
