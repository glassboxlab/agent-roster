# agent-roster

**One board for every coding-agent terminal on your machine.** Ten Claude Code tabs, two Codex, an Antigravity window: which one is working, which one finished and is waiting for you, which one is stuck on a permission prompt. Click a card to jump to that tab.

[中文说明](./README_CN.md)

<p align="center"><img src="assets/demo.gif" alt="agent-roster web board: sessions grouped by needs approval, your turn, working and parked; clicking a card jumps to its terminal tab" width="768"></p>

```
$ agent-roster --demo
8 agent sessions · 3 waiting on you
⛔ needs approval Claude  api-gateway            direct         ttys004  42s  approve: Edit
🟡 your turn      Codex   web-app                direct         ttys006  2m   All 128 tests pass. Should I open the pu…
🟡 your turn      Claude  paper-draft            LiteLLM :4000  ttys008  6m   Section 4 is rewritten and the figures a…
🟢 working        Claude  data-pipeline          direct         ttys010  1m   Bash pytest tests/ -x
🟢 working        Antigr… mobile-ui              direct         ttys012  3m   Converting the settings screen to the ne…
🟢 working        Claude  infra-terraform        gateway.examp… ttys014  4m   Read modules/vpc/main.tf
💤 parked         Claude  docs-site              direct         ttys016  1h   The docs build is green and deployed to …
💤 parked         Codex   cli-tool               direct         ttys018  5h   Release 2.3.0 is tagged and the changelo…
```

- **Zero setup.** No hooks, no wrapper, nothing to install into your agents. It reads what the CLIs already write (`~/.claude/sessions`, transcripts, `~/.codex/sessions`, `~/.gemini/antigravity-cli`) and the process table.
- **Every launch path.** Sessions started through a proxy or wrapper (Headroom, LiteLLM, a gateway), a second account dir (`CLAUDE_CONFIG_DIR`, `~/.claude-work`), inside Cursor / VS Code terminals, Terminal.app, iTerm2 or tmux all show up. The route column tells you which proxy each one goes through.
- **Five states:** ⛔ needs approval · 🟡 your turn · 🟢 working · 💤 parked (your turn for 45 min+) · ⚪ running (an agent whose state cannot be read, such as Gemini CLI).
- **Jump to it.** Terminal.app and iTerm2 tabs are selected exactly (by tty); tmux panes are selected, then the terminal tab of the attached client; sessions in Cursor / VS Code bring that project window forward; other terminal apps are brought to the front.
- **Alerts.** `--notify` posts a desktop notification when a session moves into needs approval or your turn (once per change, not for sessions that were already waiting).
- **Zero dependencies**, Node 18+, macOS and Linux. Jumping to a tab needs macOS, except for tmux panes.

## Use

```bash
npm install -g @glassboxlab/agent-roster   # or prefix any line below with npx @glassboxlab/
agent-roster                     # table, the ones that need you first
agent-roster --watch --notify    # live, with a desktop notification when one needs you
agent-roster --serve             # web board at http://127.0.0.1:4320
agent-roster --serve 5000 --notify
agent-roster --json              # for scripts, status bars, dashboards
agent-roster focus <pid>         # bring that session's tab to the front
agent-roster --demo --serve      # try the board with made-up sessions
```

`--every <seconds>` sets the refresh rate of `--watch` and of `--notify` checks (default 2). Extra Claude config dirs are found automatically when named `~/.claude-*`; otherwise set `AGENT_ROSTER_CLAUDE_DIRS=/path/a:/path/b`.

If nothing is running, `agent-roster` lists the folders it looked in and which of them exist.

## How states are worked out

| Agent | Source | Working / your turn | Needs approval |
|---|---|---|---|
| Claude Code | `~/.claude/sessions/<pid>.json` + transcript tail (and subagent transcripts) | session `status` (busy / idle) | see below |
| Codex CLI | the rollout in `~/.codex/sessions` that this process created or resumed | `task_started` / `task_complete` | an `*_approval_request` event, or a shell call with no child process (see below) |
| Antigravity CLI | the `brain/<id>` folder the process holds open | last step is a finished model reply | not exposed by the CLI yet |
| Gemini CLI | process table only | shown as running | not exposed |

Neither Claude Code nor current Codex writes "a permission prompt is open" anywhere, so needs approval is inferred from a tool call that has no result yet:

- **Shell commands** (Claude `Bash`, Codex `shell`/`exec_command`): open for 6 s and no child process has started since the call was made. A command that is running has a shell process; one waiting for a yes does not. Long builds and test runs are therefore not mistaken for prompts.
- **Edits, writes and other instant tools:** open for 5 s.
- **MCP and unknown tools:** open for 30 s, as some take a while on their own.
- **Never:** subagents (`Task`/`Agent`), web fetch and search, which legitimately run for minutes. A subagent's own pending tool call is checked in its transcript instead.
- `ExitPlanMode` waiting is needs approval; `AskUserQuestion` waiting is your turn, with the question shown.

These are heuristics with time thresholds, so a prompt shows up a few seconds after it appears, and an MCP tool that runs for more than 30 s can briefly read as needs approval.

## Troubleshooting

- **A session is missing.** Claude Code sessions come from `sessions/<pid>.json` in each config dir; if you use another dir, set `AGENT_ROSTER_CLAUDE_DIRS`. Codex, Gemini and Antigravity are found by process name, and only processes attached to a terminal count (`codex exec`, `claude -p` and app servers are left out).
- **Clicking a card does nothing.** The first jump asks macOS to let your terminal (or node) control Terminal.app or iTerm2; allow it in System Settings > Privacy & Security > Automation. Apps that are not installed are never scripted.
- **Windows** is not supported (the process table is read with `ps` and `lsof`).

## Privacy

Everything stays on your machine. Nothing is sent anywhere. The web board binds to 127.0.0.1, refuses requests whose Host is not `localhost`/`127.0.0.1` (DNS rebinding), and the focus endpoint requires a custom header, so other web pages cannot trigger it.

## Development

```bash
npm test     # node --test, no dependencies
```

The code is split by source: `src/proc.mjs` (process table, routes, hosts), `src/claude.mjs`, `src/codex.mjs`, `src/antigravity.mjs`, `src/collect.mjs` (merges and sorts), `src/render.mjs` (table and web board), `src/focus.mjs`, `src/notify.mjs`.

## License

MIT
