# agent-roster

**One board for every coding-agent terminal on your machine.** Ten Claude Code tabs, two Codex, an Antigravity window: which one is working, which one finished and is waiting for you, which one is stuck on a permission prompt. Click a card to jump to that tab.

[中文说明](./README_CN.md)

```
$ agent-roster
12 agent sessions · 5 waiting on you
⛔ needs approval  Claude  api-server         Headroom :8787 ttys005  40s  approve: Edit
🟡 your turn       Claude  water-research     direct         ttys010  11m  The code bugs are fixed, all the analyses…
🟡 your turn       Codex   web                direct         ttys012  3m   All 128 tests pass…
🟢 working         Claude  zooa               Headroom :8787 ttys013  2m   Bash nice -n 10 python run.py
💤 parked          Antigr… cloud-dashboard    Headroom :8787 ttys028  11h  Done! Each repo idea now has…
```

- **Zero setup.** No hooks, no wrapper, nothing to install into your agents. It reads what the CLIs already write (`~/.claude/sessions`, transcripts, `~/.codex/sessions`, `~/.gemini/antigravity-cli`) and the process table.
- **Every launch path.** Sessions started through a proxy or wrapper (Headroom, LiteLLM, a gateway), a second account dir (`CLAUDE_CONFIG_DIR`, `~/.claude-work`), inside Cursor / VS Code terminals, Terminal.app, iTerm2 or tmux all show up. The route column tells you which proxy each one goes through.
- **Five states:** ⛔ needs approval · 🟡 your turn · 🟢 working · 💤 parked (idle 45 min+) · ⚪ running (agent without a readable transcript).
- **Jump to it.** Terminal.app and iTerm2 tabs are selected exactly (by tty); sessions in Cursor / VS Code bring that project window forward.
- **Zero dependencies**, Node 18+, macOS (Linux works without the focus feature).

## Use

```bash
npx agent-roster                 # table, the ones that need you first
npx agent-roster --watch --notify   # live, with a macOS notification when one needs you
npx agent-roster --serve         # web board at http://127.0.0.1:4320
npx agent-roster --json          # for scripts, status bars, dashboards
npx agent-roster focus <pid>     # bring that session's tab to the front
```

Extra Claude config dirs: they are found automatically when named `~/.claude-*`; otherwise set `AGENT_ROSTER_CLAUDE_DIRS=/path/a:/path/b`.

## How states are worked out

| Agent | Source | Working / your turn | Needs approval |
|---|---|---|---|
| Claude Code | `~/.claude/sessions/<pid>.json` + transcript tail | session `status` (busy / idle) | a non-shell tool call with no result for 8 s while busy |
| Codex CLI | newest rollout for the folder in `~/.codex/sessions` | `task_started` / `task_complete` | `*_approval_request` event |
| Antigravity CLI | the `brain/<id>` folder the process holds open | last step is a finished model reply | not exposed by the CLI yet |

The approval guess for Claude is a heuristic: it ignores Bash, agents and web calls, which can legitimately run for minutes.

## Privacy

Everything stays on your machine. The web board binds to 127.0.0.1 and the focus endpoint requires a custom header, so other web pages cannot trigger it.

## License

MIT
