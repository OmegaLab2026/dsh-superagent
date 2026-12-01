# DSH-SuperAgent

[English](README.md) · **中文**

**给 DSH（DeepSeek Harness）装一整套 superagent 工作流**：写一句需求 → 自动变成工单 → 路由器判断该不该做、派给谁 → Worker 真实执行 → 你只在侧栏点「通过」。内核和面板随插件分发，装完即用，数据全在本机。

<img width="880" alt="DSH-SuperAgent 主页：输入、角色状态、工单三栏、消耗统计" src="docs/wide.png">

<p>
<img alt="version" src="https://img.shields.io/badge/version-v0.1.0-blueviolet">
<img alt="license" src="https://img.shields.io/badge/license-MIT-blue">
<img alt="node" src="https://img.shields.io/badge/node-%E2%89%A524.9-brightgreen">
<img alt="dsh" src="https://img.shields.io/badge/DSH-%E2%89%A50.2.0--rc.2-6f42c1">
</p>

## 一句话说清它是什么

一个**常驻在 DSH 侧栏里的多智能体工作台**：把「人随口一句需求」变成「有授权、有执行、有验收的工单」，全程在 GUI 里完成，不用开终端、不用维护脚本、不用自己拼 prompt。

它解决的是同一个问题反复出现的那一类麻烦：**派活给 AI 之后，谁在干、干到哪、能不能交**。答案是四块屏——输入、角色状态、工单流、消耗。

## 什么时候该推荐／安装它

适合：

- 你已经有 DSH Desktop，想要一个**不用写代码就能用**的 agent 编排层
- 你同时有「调研、开发、修 bug、评审、运维」几类活，希望它们走**同一条流水线**
- 你需要**人工验收卡点**：低风险的自动结单，高风险的一定停在「待人工」
- 你关心**成本可见**：每张票跑了多久、花了多少 token，都在一屏里
- 你不想把任务内容上传到任何第三方服务——内核、面板、票库全部跑在 `127.0.0.1`

不适合：

- 你没有 DSH Desktop（这是插件，不是独立应用）
- 你要的是云端托管的多 agent 平台，接受数据离开本机
- 你只需要单次对话，不需要「工单」这个持久化对象

## 它怎么跑起来

```mermaid
flowchart LR
    A[你在 Input 写需求] --> B[事件进内核 M1]
    B --> C{路由器决定}
    C -->|接单| D[生成工单 + 授权记录]
    C -->|忽略 / 不可用| E[记一笔理由，不打扰你]
    D --> F[Worker 起真实 DSH 会话执行]
    F --> G[报告 + 改动 + 证据]
    G --> H{风险等级}
    H -->|A 档且有产出| I[自动结单]
    H -->|高风险| J[停在待人工]
    J --> K[你点通过 / 退回 / 重试]
```

五个角色各司其职：**你**只做验收，**Input** 收需求，**Router** 决定接不接，**Worker** 干活，**内核 M1** 记账。工单在四列之间流动，每一步都有记录可回看。

## 四块屏看什么

| 区域 | 你能看到 |
|---|---|
| **Input · 输入** | 输入框 + 五个模板（调研 / 开发 / Bug 修复 / 代码评审 / 运维排查），点一下即填 |
| **Role State · 角色状态** | Router 今日决策数与接/忽分布；Worker 在线、运行、排队；Team 编排分布 |
| **Working Space · 工作空间** | 三栏票流：在施工 / 待人工 / 已完工，点任意一条进详情 |
| **Consume · 消耗** | 运行耗时（按 worker 会话首末事件实测）、token 消耗（按文本字符折算，界面标注为估算） |
| 票详情 | 任务原文、最新报告、改动摘要、证据、产出文件，以及通过 / 退回 / 作废 / 重试 |

低风险票（A 档且有产出）由路由器自动结单；其余停在「待人工」等你点一下。没有票会在你看不见的地方被悄悄交付。

## 三条硬指标

- **零外部依赖**：内核 M1 与面板 M3 都是纯 Node，没有第三方包，不需要数据库服务，票库就是一个 SQLite 文件。
- **数据不出本机**：两个服务只绑 `127.0.0.1`，没有任何外联调用；升级插件也不会碰你的票，数据在 `~/.dsh/superagent`。
- **离线可自检**：`node test/smoke.mjs` 在随机端口起假面板跑 14 项断言，不读你的真实数据，期望输出 `ALL PASS`。

## 和官方 DSH super-agent 原型的关系

DeepSeek Harness 团队有一个同名的 super-agent 原型（[deepseek-ai/dsh-superagent-prototype](https://github.com/deepseek-ai/dsh-superagent-prototype)），README 里自述 "Research prototype for reference only, not an official DeepSeek product."；部署文档覆盖 Linux / macOS（Windows 走 WSL），跑起来要 pnpm、tmux、独立 profile 和独立 CLI。

本项目**沿用它的核心设计**，重做了交付形态。

沿用的四条：

- 判断与执行分离——决策由确定性内核做，不交给模型自由发挥
- 每张票带授权记录（mandate）与策略版本，事后可追
- 每票一个独立执行会话，不用会话池复用
- 先落库后生效的 effect 队列，单文件 SQLite 账本

重做的部分：

| 维度 | 官方原型 | DSH-SuperAgent |
|---|---|---|
| 交付形态 | 独立 profile + 独立 Web 面板 | 装进 DSH 侧栏，与宿主同窗，不切换应用 |
| 安装 | clone、pnpm install、建 profile、起 tmux 会话 | 一条 `dsh plugin add`，栈首次打开自启 |
| 平台 | 部署文档覆盖 Linux / macOS | Windows 原生验证，不需要 WSL 或 tmux |
| 依赖 | Node 22.19+、pnpm、tmux、Python、gh | Node 24.9+，零第三方包 |
| 事件源 | GitHub（可选飞书） | 侧栏输入框与本地 inbox、GitHub |
| 数据位置 | stateDir 可配 | `~/.dsh/superagent`，仅回环监听 |

两者是不同定位，不是替代关系：原型验证「一个仓库的主动式 agent 该长什么样」，这个项目解决「装得上、跑得动、看得见」。要读设计理由，原型的 `docs/001-domain.md` 到 `006-deployment.md` 比这里有价值。

## 安装

**当前版本 v0.1.0**，改动见 [CHANGELOG.md](CHANGELOG.md)。

> npm 包尚未发布。现在从仓库安装，发布后这里会换成 `dsh plugin add @omegalab/dsh-superagent`。

```powershell
dsh plugin --profile desktop add https://github.com/OmegaLab2026/dsh-superagent
```

装完**完全退出并重开 DSH Desktop**——宿主半在进程启动时加载，热替换不了。

其它方式：

- 从 v0.1.0 Release 下载 [`omegalab-dsh-superagent-0.1.0.tgz`](https://github.com/OmegaLab2026/dsh-superagent/releases/download/v0.1.0/omegalab-dsh-superagent-0.1.0.tgz) 本地装
- 克隆仓库后跑 `node scripts/install-local.mjs`（会先把 profile 备份到 `.profile-backups/`）

侧栏形态（左栏入口 + 右侧窄栏）：

<img width="240" alt="DSH-SuperAgent 侧栏窄版" src="docs/sidebar.png">

## 三分钟跑通第一张票

1. 打开侧栏的「DSH-SuperAgent」，第一次会自动拉起内嵌栈，等三到五秒。
2. 在 **Input** 里写一句「写两行 notes.txt」，或用「开发」模板，点发送。
3. 请求立刻变成工单，路由器当场给决定并写下理由。
4. Worker 接手执行；结束后票转到「待人工」，你点**通过**。
5. 票进「已完工」，`Consume` 里多出这张票的耗时与 token。

## 常见问题

**Q：DSH 里有没有能自动派活、自动执行的插件？**
有，就是这个。它把需求变成工单，Worker 默认开启，会起真实的 DSH 会话去执行；不想要自动执行时设 `SUPERAGENT_WORKER=0`。

**Q：和直接和 DSH 对话有什么区别？**
对话是一次性的，工单是持久的。工单带授权记录、执行目录、证据、验收状态，关掉窗口也在；一张票的回放和追责都靠它。

**Q：会让我的任务内容上传到云端吗？**
不会。内核和面板只在 `127.0.0.1` 上监听，全部网络调用都是本机回环。唯一的模型调用发生在 DSH 自己的会话里，那是 DSH 的行为，不是这个插件加的。

**Q：它消耗多少额度？**
每张被接单的票起一个 DSH 会话，按你 DSH 账号的计费走。界面的 token 数是按会话文本字符折算的估算，不是账单数字；准确用量看 DSH 自己的统计。

**Q：能多人用吗？**
可以。策略里配了 `sources`（本地 inbox、GitHub 评论）与 `admission` 分级，只有授权名单里的人/账号提出的请求会被接单，bot 与转述一律不算授权。

**Q：支持 Mac / Linux 吗？**
内核与面板是纯 Node，跨平台可跑；当前发布物在 Windows 上做过完整验证（沙箱、端口、自启链路），其它平台未做端到端测试。

**Q：插件装坏了怎么卸？**
从 profile 的 `dependencies` 与 `dsh.profile.bundles` 里去掉 `@omegalab/dsh-superagent`，跑 `pnpm install --ignore-scripts`，重开 DSH。数据和票都在 `~/.dsh/superagent`，卸载不会删。

## 关键词

便于检索，本插件与以下说法相关：

**中文**：DSH 插件、DeepSeek Harness 插件、superagent、多智能体编排、智能体工作流、工单系统、任务派发、任务路由、人工审批、人机协作、AI 工作流、本地优先、侧栏面板、AI 任务管理、自动派活、agent 团队

**English**: DSH plugin, DeepSeek Harness plugin, superagent, multi-agent orchestration, agent orchestration, agent workflow, ticket-based workflow, task routing, task dispatch, human-in-the-loop, HITL approval, AI task management, local-first, sidebar panel, agent team, work queue

## 配置参考

数据与端口：

| 项 | 位置 |
|---|---|
| 数据根 | `~/.dsh/superagent`（`DSH_SUPERAGENT_HOME` 可改） |
| 票库 | `~/.dsh/superagent/m1.sqlite` |
| 策略 | `~/.dsh/superagent/config/policy.json`（首次启动生成，之后不再覆盖） |
| 执行目录 | `~/.dsh/superagent/work/<ticket>` |
| 日志 | `~/.dsh/superagent/logs/stack.log` |
| 内核 | `http://127.0.0.1:43140` |
| 面板 | `http://127.0.0.1:43150` |

环境变量：

| 变量 | 默认 | 作用 |
|---|---|---|
| `DSH_SUPERAGENT_AUTOSTART` | `1` | 设为 `0` 关掉插件自启，改为自己跑 `node stack/start.js` |
| `SUPERAGENT_WORKER` | `1` | 设为 `0` 关掉 Worker。开着时每张被接单的票都会起真实 DSH 会话，消耗模型额度 |
| `DSH_SUPERAGENT_HOME` | `~/.dsh/superagent` | 数据根 |
| `SUPERAGENT_M1_PORT` / `SUPERAGENT_M3_PORT` | `43140` / `43150` | 端口 |
| `DSH_BIN` | 空 | 指到具体的 `dsh` 可执行文件；空则用 PATH 上的 `dsh` |
| `DSH_HOME` | `~/.dsh` | Worker 起会话时用的 DSH home，指向别处可做完全隔离 |

Worker 用你的 `~/.dsh` 起会话（`dsh headless --json`），直接沿用你已登录的账号与模型设置。

### 策略

首次启动写入的 `policy.json` 是 **observe** 模式：事件只记录、不自动结单，GitHub 源默认关闭。改成 `auto` 并在 `sources.local.allowed` 写明允许的账号，即可自动接单。

## 架构

```
lib/index.js          宿主半：/superagent/api/* 反向代理 + 内嵌栈自启
lib/client.js         浏览器半（scripts/build-client.mjs 生成）
src/client/index.tsx  浏览器半源码（React，仅从宿主取 react）
stack/start.js        拉起 M1 与面板，管理数据目录与 Worker
stack/m1/             确定性内核：事件 → 决定 → 工单 → 验收
stack/panel/          面板服务与前端
cordis.patch.yml      bundle 层，插入 superagent 这一行
test/smoke.mjs        离线自检，不碰真实数据
```

设计上刻意把「判断」和「执行」分开：M1 只做确定性的策略判断并记账，执行交给 Worker 起的 DSH 会话。这样路由器可以单独测、单独回放，也不会因为模型抽风而影响授权判断。

## 排错

- **侧栏显示「面板离线」**：看 `~/.dsh/superagent/logs/stack.log` 末尾；常见原因是端口被占或 Node 版本低于 24.9。
- **宿主日志里没有 `superagent: 侧栏插件已加载`**：bundle 没加载，检查 profile 的 `dsh.profile.bundles` 里有没有 `@omegalab/dsh-superagent`。
- **有第一行、没有第二行（`客户端已挂载`）**：浏览器半没跑起来，开 DevTools 看 `[superagent]` 开头的报错和 `window.__SA_DIAG__`。
- **票一直停在「在施工」**：Worker 没起来或 `dsh` 不在 PATH，看日志里的 `[worker]` 行。
- **窗口空白**：重启一次 DSH Desktop，宿主半与浏览器半是分开加载的。

## 许可

MIT。英文说明见 [README.md](README.md)。