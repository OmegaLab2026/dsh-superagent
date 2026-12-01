# DSH-SuperAgent

把 superagent 放进 DSH 侧栏：写下一句需求，它变成一张工单，Router 当场判断要不要做、交给谁，你只管审批。内核（M1）和面板（M3）随插件一起分发，装完即用。

<img width="880" alt="DSH-SuperAgent 主页" src="docs/wide.png">

## 能做什么

| 区域 | 作用 |
|---|---|
| **Input** | 输入框加五个模板（调研 / 开发 / Bug / 评审 / 运维），点模板即填 |
| **Role State** | Router 今日决策数、Worker 在线与排队、Team 编排分布 |
| **Working Space** | 三栏票流：在施工 / 待人工 / 已完工，点任意一条进详情 |
| **Consume** | 运行耗时（按 worker 会话首末事件实测）与 Token 消耗（按文本字符折算，标注为估算） |
| 票详情 | 任务原文、最新报告、改动摘要、证据、产出文件，以及通过 / 退回 / 作废 / 重试 |

低风险票（A 档且有产出）由 Router 自动结单；其余停在「待人工」等你点一下。

## 要注意什么

- **执行票会消耗模型额度。** Worker 默认是开的：票一旦被接单，就会起一个真实的 DSH 会话去干。不想花额度时设 `SUPERAGENT_WORKER=0`。
- **需要 Node ≥ 24.9。** 内核用 `node:sqlite`，低于这个版本起不来。
- **需要 `dsh` 在 PATH 上。** 装了 DSH Desktop 本来就有；没有的话 Worker 起不来，票会停在原地并留下一条失败报告。
- 面板与内核占 `43140` / `43150`，被别的程序占用时要先改端口。

## 安装

> npm 包尚未发布。当前从仓库安装，发布后这里会换成 `dsh plugin add @omegalab/dsh-superagent`。

```powershell
dsh plugin --profile desktop add https://github.com/OmegaLab2026/dsh-superagent
```

装完**完全退出并重开 DSH Desktop**——宿主半是进程启动时加载的，热替换不了。

也可以下 `omegalab-dsh-superagent-0.1.0.tgz` 本地装，或把仓库克隆下来跑 `node scripts/install-local.mjs`（会自动备份 profile 到 `.profile-backups/`）。

侧栏形态（左栏入口 + 右侧窄栏）：

<img width="240" alt="侧栏形态" src="docs/sidebar.png">

## 一次完整的流程

1. 在 **Input** 里写一条请求，或在模板里挑一个，点发送。
2. 请求成为一张票，Router 当场给决定：接单、忽略、还是不可用，并写下理由。
3. 接单的票进 **Working Space**，出现在「在施工」，Worker 随即起一个 DSH 会话执行它。
4. 跑完转到「待人工」，你点通过或退回。
5. 通过后进「已完工」，`Consume` 里累计这一票的耗时与 token。

第一次打开侧栏时，插件会自启内嵌栈，等三到五秒面板就绪。

## 数据与端口

| 项 | 位置 |
|---|---|
| 数据根 | `~/.dsh/superagent`（可用 `DSH_SUPERAGENT_HOME` 改） |
| 票库 | `~/.dsh/superagent/m1.sqlite` |
| 策略 | `~/.dsh/superagent/config/policy.json`（首次启动生成，之后不再覆盖） |
| 执行目录 | `~/.dsh/superagent/work/<ticket>` |
| 日志 | `~/.dsh/superagent/logs/stack.log` |
| 内核 | `http://127.0.0.1:43140` |
| 面板 | `http://127.0.0.1:43150` |

两个服务都只绑 `127.0.0.1`，局域网和公网连不进来。升级插件不会碰你的票——数据全在家目录，不在包里。

## 开关与环境变量

| 变量 | 默认 | 作用 |
|---|---|---|
| `DSH_SUPERAGENT_AUTOSTART` | `1` | 设为 `0` 关掉插件自启，改为自己跑 `node stack/start.js` |
| `SUPERAGENT_WORKER` | `1` | 设为 `0` 关掉 Worker。开着时每张被接单的票都会起一个真实 DSH 会话，消耗模型额度 |
| `DSH_SUPERAGENT_HOME` | `~/.dsh/superagent` | 数据根 |
| `SUPERAGENT_M1_PORT` / `SUPERAGENT_M3_PORT` | `43140` / `43150` | 端口 |
| `DSH_BIN` | 空 | 指到具体的 `dsh` 可执行文件；空则用 PATH 上的 `dsh` |

Worker 用你的 `~/.dsh` 起会话（`dsh headless --json`），所以直接沿用你已登录的账号与模型设置；`dsh` 从 PATH 解析，装了 DSH Desktop 本来就在那里。想让它完全独立，设 `DSH_HOME` 指向另一个目录。

## 策略

首次启动写入的 `policy.json` 是 **observe** 模式：所有事件只记录、不自动接单，GitHub 源默认关闭。要自动接单，把 `mode` 改成 `auto`，并在 `sources.local.allowed` 里写允许的账号，改完重启栈生效。

## 目录结构

```
lib/index.js          宿主半：/superagent/api/* 反向代理 + 内嵌栈自启
lib/client.js         浏览器半（由 scripts/build-client.mjs 生成）
src/client/index.tsx  浏览器半源码
stack/start.js        拉起 M1 与面板，管理数据目录
stack/m1/             确定性内核：事件 → 决定 → 工单 → 验收
stack/panel/          面板服务与前端
cordis.patch.yml      bundle 层，插入 superagent 这一行
test/smoke.mjs        离线自检，不碰真实数据
```

## 自检

```powershell
node test/smoke.mjs      # 期望 ALL PASS
node stack/start.js      # 手动起栈，Ctrl+C 停
```

`test/smoke.mjs` 会在随机端口上起一个假面板，只验证代理转发、离线降级和客户端注册，不读写你的票库。

## 排错

- **侧栏显示「面板离线」**：看 `~/.dsh/superagent/logs/stack.log` 末尾；常见原因是端口被占或 Node 版本低于 24.9。
- **宿主日志里没有 `superagent: 侧栏插件已加载`**：bundle 没加载，检查 profile 的 `dsh.profile.bundles` 里有没有 `@omegalab/dsh-superagent`。
- **有第一行、没有第二行（`客户端已挂载`）**：浏览器半没跑起来，开 DevTools 看 `[superagent]` 开头的报错和 `window.__SA_DIAG__`。
- **窗口打不开或一直是空白**：重启一次 DSH Desktop。宿主半和浏览器半是分开加载的，两边版本不一致时会这样。

## 许可

MIT。英文说明见 [README.en.md](README.en.md)。