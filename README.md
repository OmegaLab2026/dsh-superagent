# DSH-SuperAgent

把 superagent 放进 DSH 侧栏。内核（M1）、面板（M3）和侧栏界面一起打包，装完就能下任务、看派活、做审批。数据落在家目录，升级插件不碰你的票。

![侧栏](docs/sidebar.png)

## 装上之后

1. 在 DSH 的插件市场里装 `@omegalab/dsh-superagent`，重开 DSH Desktop。
2. 左侧栏 / 右侧栏出现「DSH-SuperAgent」。第一次打开会自启内嵌栈，等三到五秒面板就绪。
3. 在 **Input** 里写一条请求，或在模板里挑一个（调研 / 开发 / Bug / 评审 / 运维），点发送。
4. 这条请求成为一张票，Router 当场给出决定：接单、忽略、还是不可用。接单的票出现在 **Working Space**。
5. 票跑完停在 **待人工**，你点通过或退回；低风险票（A 档且有产出）由 Router 自动结单。

侧栏四块：Input 输入、Role state 角色状态、Working Space 票流、Consume 消耗。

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

## 开关与环境变量

| 变量 | 默认 | 作用 |
|---|---|---|
| `DSH_SUPERAGENT_AUTOSTART` | `1` | 设为 `0` 关掉插件自启，改为自己跑 `node stack/start.js` |
| `SUPERAGENT_WORKER` | `0` | 设为 `1` 才启动 Worker 真正执行票；执行会消耗模型额度，所以默认关 |
| `DSH_SUPERAGENT_HOME` | `~/.dsh/superagent` | 数据根 |
| `SUPERAGENT_M1_PORT` / `SUPERAGENT_M3_PORT` | `43140` / `43150` | 端口 |
| `DSH_BIN` | 空 | 指到具体的 `dsh` 可执行文件；空则用 PATH 上的 `dsh` |

Worker 打开后，每个票会起一个真实的 DSH session（`dsh headless --json`）。`dsh` 从 PATH 解析，DSH Desktop 装好之后本来就在那里。

## 策略

首次启动写入的 `policy.json` 是 **observe** 模式：所有事件只记录、不自动接单，GitHub 源默认关闭。要自动接单，把 `mode` 改成 `auto`，并在 `sources.local.allowed` 里写上允许的账号。改完重启栈生效。

## 自检

```powershell
node test/smoke.mjs      # 代理转发、离线 502、客户端注册与降级
node stack/start.js      # 手动起栈，Ctrl+C 停
```

`test/smoke.mjs` 期望 `ALL PASS`。它会在随机端口上起一个假面板，不碰你的真数据。

## 排错

- 侧栏显示「面板离线」：看 `~/.dsh/superagent/logs/stack.log` 末尾；常见原因是端口被占或 Node 版本低于 24.9。
- 宿主日志里没有 `superagent: 侧栏插件已加载`：bundle 没加载，检查 profile 的 `dsh.profile.bundles` 里有没有 `@omegalab/dsh-superagent`。
- 有第一行、没有第二行（`客户端已挂载`）：浏览器半没跑起来，开 DevTools 看 `[superagent]` 开头的报错和 `window.__SA_DIAG__`。

## 许可

MIT。英文说明见 [README.en.md](README.en.md)。