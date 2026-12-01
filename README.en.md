# DSH-SuperAgent

Superagent in the DSH sidebar: the kernel (M1), the panel (M3) and the client UI ship in one package, so the tab works right after install. State lives in your home directory, so upgrading the plugin never touches your tickets.

## After installing

1. Install `@omegalab/dsh-superagent` from the DSH plugin market and restart DSH Desktop.
2. A "DSH-SuperAgent" entry appears in the left rail and the right sidebar. Open it; the bundled stack starts itself on the first request.
3. Write a request in **Input**, or pick a template (research / dev / bug / review / ops).
4. The request becomes a ticket and the router decides on the spot: accept, ignore, or unavailable. Accepted tickets show up in **Working Space**.
5. Finished tickets wait under **need human**; approve or send back. Low-risk tickets with artifacts are auto-closed.

## Layout

| Item | Where |
|---|---|
| State root | `~/.dsh/superagent` (`DSH_SUPERAGENT_HOME` overrides) |
| Ticket store | `~/.dsh/superagent/m1.sqlite` |
| Policy | `~/.dsh/superagent/config/policy.json` (seeded on first run, never overwritten) |
| Work dirs | `~/.dsh/superagent/work/<ticket>` |
| Logs | `~/.dsh/superagent/logs/stack.log` |
| Kernel | `http://127.0.0.1:43140` |
| Panel | `http://127.0.0.1:43150` |

## Switches

| Variable | Default | Effect |
|---|---|---|
| `DSH_SUPERAGENT_AUTOSTART` | `1` | `0` disables plugin-side autostart; run `node stack/start.js` yourself |
| `SUPERAGENT_WORKER` | `0` | `1` starts the worker that actually executes tickets — it spends model quota, hence off by default |
| `DSH_SUPERAGENT_HOME` | `~/.dsh/superagent` | State root |
| `SUPERAGENT_M1_PORT` / `SUPERAGENT_M3_PORT` | `43140` / `43150` | Ports |
| `DSH_BIN` | empty | Explicit `dsh` executable; empty means the `dsh` on PATH |

With the worker on, each ticket runs a real DSH session through `dsh headless --json`.

## Policy

The seeded `policy.json` runs in **observe** mode: events are recorded, nothing is accepted automatically, and the GitHub source is off. Set `mode` to `auto` and list allowed accounts under `sources.local.allowed` to change that.

## Checks

```powershell
node test/smoke.mjs
node stack/start.js
```

`test/smoke.mjs` is expected to print `ALL PASS`. It spins a stub panel on a random port and never touches your data.

## License

MIT.