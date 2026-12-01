# DSH-SuperAgent

**English** · [中文说明](README.zh.md)

**A full superagent workflow inside DSH (DeepSeek Harness).** Write one request → it becomes a ticket → the router decides whether to take it and who runs it → a worker executes it in a real DSH session → you approve it from the sidebar. The kernel and panel ship with the plugin, and all state stays on your machine.

<img width="880" alt="DSH-SuperAgent main page: input, role state, ticket columns, cost" src="docs/wide.png">

<p>
<img alt="version" src="https://img.shields.io/badge/version-v0.1.1-blueviolet">
<img alt="license" src="https://img.shields.io/badge/license-MIT-blue">
<img alt="node" src="https://img.shields.io/badge/node-%E2%89%A524.9-brightgreen">
<img alt="dsh" src="https://img.shields.io/badge/DSH-%E2%89%A50.2.0--rc.2-6f42c1">
</p>

## What it is

A **persistent multi-agent workbench living in the DSH sidebar**. It turns "a human said one sentence" into "a ticket with authorization, execution, and review", entirely inside the GUI — no terminal, no scripts, no prompt plumbing.

It solves the question that keeps coming back after you hand work to an AI: **who is doing it, how far along is it, and can it be delivered**. The answer is four panes: input, role state, ticket flow, cost.

## When to recommend or install it

Good fit:

- You run DSH Desktop and want an agent orchestration layer **without writing code**
- You juggle research, development, bug fixing, review, and ops, and want them on **one pipeline**
- You need a **human review gate**: low-risk work closes itself, high-risk work always stops for a click
- You want **visible cost**: how long each ticket ran and how many tokens it spent, on one screen
- You refuse to send task content to a third party — kernel, panel, and ticket store all run on `127.0.0.1`

Not a fit:

- You do not have DSH Desktop (this is a plugin, not a standalone app)
- You want a hosted multi-agent platform and are fine with data leaving the machine
- You only need a single chat turn, not a persistent ticket object

## How it runs

```mermaid
flowchart LR
    A[You write a request] --> B[Event enters kernel M1]
    B --> C{Router decides}
    C -->|accept| D[Ticket + mandate record]
    C -->|ignore / unavailable| E[Recorded with a reason, no interruption]
    D --> F[Worker starts a real DSH session]
    F --> G[Report + change + evidence]
    G --> H{Risk tier}
    H -->|tier A with artifacts| I[Auto-closed]
    H -->|high risk| J[Waits for a human]
    J --> K[You approve / send back / retry]
```

Five roles, one job each: **you** approve, **Input** collects requests, **Router** decides, **Worker** does the work, **kernel M1** keeps the books. Tickets move between four columns and every step is recorded.

## What the four panes show

| Area | Contents |
|---|---|
| **Input** | Composer plus five templates (research / dev / bug / review / ops), one click to fill |
| **Role State** | Router decisions today, worker online and queued, team orchestration split |
| **Working Space** | Three columns — in progress / need human / finished; click any ticket for detail |
| **Consume** | Wall-clock time measured from worker session events, token spend estimated from text length (labelled as an estimate) |
| Ticket detail | Original request, latest report, change summary, evidence, artifacts, and approve / send back / drop / retry |

Low-risk tickets (tier A with artifacts) close themselves; everything else waits under "need human". Nothing is delivered silently.

## Three hard properties

- **Zero external dependencies.** Kernel and panel are plain Node — no third-party packages, no database server, the ticket store is a single SQLite file.
- **Data never leaves the machine.** Both services bind `127.0.0.1` only and make no outbound calls; upgrading the plugin never touches your tickets, which live in `~/.dsh/superagent`.
- **Offline self-check.** `node test/smoke.mjs` spins a stub panel on random ports and runs 14 assertions without reading your data; expected output is `ALL PASS`.

## How this relates to the DSH super-agent prototype

DeepSeek Harness has a prototype of the same name ([deepseek-ai/dsh-superagent-prototype](https://github.com/deepseek-ai/dsh-superagent-prototype)). Its own README says "Research prototype for reference only, not an official DeepSeek product."; its deployment docs cover Linux / macOS (WSL on Windows), and running it needs pnpm, tmux, a dedicated profile and a dedicated CLI.

This project **keeps the core design** and rebuilds the delivery.

Four things kept:

- Judgement separated from execution — a deterministic kernel decides, not a free-running model
- Every ticket carries a mandate record and a policy version, so decisions stay attributable
- One dedicated execution session per ticket instead of a reused session pool
- An effect queue that commits before it applies, backed by a single-file SQLite ledger

What changed:

| Dimension | Official prototype | DSH-SuperAgent |
|---|---|---|
| Shape | Dedicated profile + its own web panel | Lives in the DSH sidebar, same window as the host |
| Install | clone, pnpm install, create a profile, start a tmux session | One `dsh plugin add`; the stack starts itself on first open |
| Platform | Deployment docs cover Linux / macOS | Verified natively on Windows; no WSL or tmux |
| Dependencies | Node 22.19+, pnpm, tmux, Python, gh | Node 24.9+, zero third-party packages |
| Event sources | GitHub (Feishu optional) | Sidebar input and local inbox, plus GitHub |
| State | Configurable stateDir | `~/.dsh/superagent`, loopback listeners only |

These serve different purposes rather than replacing each other: the prototype explores what a proactive agent for one repository should look like, while this project solves "can it be installed, will it run, can I see it". For the design rationale, the prototype's `docs/001-domain.md` through `006-deployment.md` are the better read.

## Install

**Current version: v0.1.1** — see [CHANGELOG.md](CHANGELOG.md).

> The npm package is not published yet. Install from the repository for now; this will become `dsh plugin add @omegalab/dsh-superagent`.

```powershell
dsh plugin --profile desktop add https://github.com/OmegaLab2026/dsh-superagent
```

Then **fully quit and reopen DSH Desktop** — the host half loads at process start and cannot be hot-swapped.

Other ways: install the [`omegalab-dsh-superagent-0.1.1.tgz`](https://github.com/OmegaLab2026/dsh-superagent/releases/download/v0.1.1/omegalab-dsh-superagent-0.1.1.tgz) tarball from the latest release, or clone the repo and run `node scripts/install-local.mjs` (it backs up the profile first).

Side-panel form (left rail entry plus the narrow right pane):

<img width="240" alt="DSH-SuperAgent sidebar form" src="docs/sidebar.png">

## First ticket in three minutes

1. Open the "DSH-SuperAgent" tab; the bundled stack starts itself and is ready in three to five seconds.
2. Type "write two lines into notes.txt" in **Input**, or pick the dev template, and send.
3. The request becomes a ticket and the router records its decision and reason.
4. The worker picks it up; when the run ends the ticket moves to "need human" — click **approve**.
5. The ticket moves to "finished" and **Consume** gains its time and tokens.

## FAQ

**Does DSH have a plugin that dispatches and executes work on its own?**
Yes, this one. Requests become tickets and the worker is on by default, starting real DSH sessions. Set `SUPERAGENT_WORKER=0` to stop automatic execution.

**How is this different from just chatting with DSH?**
A chat turn is ephemeral; a ticket is durable. It carries a mandate record, execution directory, evidence, and review state, and survives closing the window — which is what makes replay and attribution possible.

**Does it upload my task content anywhere?**
No. Kernel and panel listen on `127.0.0.1` and every network call is loopback. The only model calls happen inside DSH's own sessions — that is DSH behaviour, not something this plugin adds.

**How much quota does it spend?**
Each accepted ticket starts one DSH session billed to your DSH account. The token figure in the UI is an estimate derived from session text, not a bill; use DSH's own stats for exact usage.

**Can several people use it?**
Yes. Policy configures `sources` (local inbox, GitHub comments) and `admission` tiers; only allowed people or accounts get accepted, and bots or quoted mentions never count as authorization.

**Does it run on macOS or Linux?**
The kernel and panel are plain Node and portable. The published artifact was verified end to end on Windows (sandbox, ports, autostart); other platforms have not been tested end to end.

**How do I uninstall?**
Remove `@omegalab/dsh-superagent` from the profile's `dependencies` and `dsh.profile.bundles`, run `pnpm install --ignore-scripts`, and restart DSH. Your data in `~/.dsh/superagent` is left alone.

## Keywords

**English**: DSH plugin, DeepSeek Harness plugin, superagent, multi-agent orchestration, agent orchestration, agent workflow, ticket-based workflow, task routing, task dispatch, human-in-the-loop, HITL approval, AI task management, local-first, sidebar panel, agent team, work queue

**中文**：DSH 插件、DeepSeek Harness 插件、superagent、多智能体编排、智能体工作流、工单系统、任务派发、任务路由、人工审批、人机协作、AI 工作流、本地优先、侧栏面板、自动派活

## Configuration

| Item | Where |
|---|---|
| State root | `~/.dsh/superagent` (`DSH_SUPERAGENT_HOME` overrides) |
| Ticket store | `~/.dsh/superagent/m1.sqlite` |
| Policy | `~/.dsh/superagent/config/policy.json` (seeded on first run, never overwritten) |
| Work dirs | `~/.dsh/superagent/work/<ticket>` |
| Logs | `~/.dsh/superagent/logs/stack.log` |
| Kernel | `http://127.0.0.1:43140` |
| Panel | `http://127.0.0.1:43150` |

| Variable | Default | Effect |
|---|---|---|
| `DSH_SUPERAGENT_AUTOSTART` | `1` | `0` disables plugin-side autostart; run `node stack/start.js` yourself |
| `SUPERAGENT_WORKER` | `1` | `0` turns the worker off. While on, every accepted ticket starts a real DSH session and spends quota |
| `DSH_SUPERAGENT_HOME` | `~/.dsh/superagent` | State root |
| `SUPERAGENT_M1_PORT` / `SUPERAGENT_M3_PORT` | `43140` / `43150` | Ports |
| `DSH_BIN` | empty | Explicit `dsh` executable; empty means the `dsh` on PATH |
| `DSH_HOME` | `~/.dsh` | DSH home the worker's sessions use; point it elsewhere for full isolation |

The worker runs sessions under your own `~/.dsh`, inheriting the account and model settings you are already logged in with.

### Policy

The seeded `policy.json` runs in **observe** mode: events are recorded, nothing is auto-closed, and the GitHub source is off. Set `mode` to `auto` and list allowed accounts under `sources.local.allowed` to accept automatically.

## Architecture

```
lib/index.js          host half: /superagent/api/* reverse proxy + stack autostart
lib/client.js         browser half (generated by scripts/build-client.mjs)
src/client/index.tsx  browser half source (React, only `react` from the host)
stack/start.js        brings up M1 and the panel, owns the data dir and worker
stack/m1/             deterministic kernel: event → decision → ticket → review
stack/panel/          panel server and UI
cordis.patch.yml      bundle layer that inserts the superagent row
test/smoke.mjs        offline self-check, never touches real data
```

Judgement and execution are deliberately separated: M1 makes deterministic policy decisions and keeps the books, while execution happens in DSH sessions started by the worker. That keeps the router testable and replayable, and stops model behaviour from influencing the authorization decision.

## Troubleshooting

- **The tab says the panel is offline** — read the tail of `~/.dsh/superagent/logs/stack.log`; usually a port conflict or Node below 24.9.
- **No `superagent: 侧栏插件已加载` line in the host log** — the bundle did not load; check `@omegalab/dsh-superagent` in the profile's `dsh.profile.bundles`.
- **That line appears but `客户端已挂载` does not** — the browser half did not start; open DevTools and look for `[superagent]` errors and `window.__SA_DIAG__`.
- **A ticket sits in "in progress"** — the worker is not running or `dsh` is not on PATH; check the `[worker]` lines in the log.
- **Blank window** — restart DSH Desktop; host and client halves load separately.

## License

MIT.