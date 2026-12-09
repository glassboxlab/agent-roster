# agent-roster

**One board for every coding-agent terminal on your machine.** Ten Claude Code tabs, two Codex, an Antigravity window: which one is working, which one finished and is waiting for you, which one is stuck on a permission prompt. Click a card to jump to that tab.

[中文说明](./README_CN.md)

<p align="center"><img src="assets/demo.gif" alt="agent-roster web board: sessions grouped by needs approval, your turn, working and parked; clicking a card jumps to its terminal tab" width="768"></p>

```
$ agent-roster --demo
8 agent sessions · 3 waiting on you
⛔ needs approval   Claude  api-gateway              direct         ttys004  42s  approve: Edit
🟡 your turn       Codex   web-app                  direct         ttys006  2m   All 128 tests pass. Should I open the pul…
🟡 your turn       Claude  paper-draft              LiteLLM :4000  ttys008  6m   Section 4 is rewritten and the figures ar…
🟢 working         Claude  data-pipeline            direct         ttys010  1m   Bash pytest tests/ -x
🟢 working         Antigr… mobile-ui                direct         ttys012  3m   Converting the settings screen to the new…
🟢 working         Claude  infra-terraform          gateway.examp… ttys014  4m   Read modules/vpc/main.tf
💤 parked          Claude  docs-site                direct         ttys016  2h   The docs build is green and deployed to t…
💤 parked          Codex   cli-tool                 direct         ttys018  5h   Release 2.3.0 is tagged and the changelog…
```

- **Zero setup.** No hooks, no wrapper, nothing to install into your agents. It reads what the CLIs already write (`~/.claude/sessions`, transcripts, `~/.codex/sessions`, `~/.gemini/antigravity-cli`) and the process table.
- **Every launch path.** Sessions started through a proxy or wrapper (Headroom, LiteLLM, a gateway), a second account dir (`CLAUDE_CONFIG_DIR`, `~/.claude-work`), inside Cursor / VS Code terminals, Terminal.app, iTerm2 or tmux all show up. The route column tells you which proxy each one goes through.
- **Five states:** ⛔ needs approval · 🟡 your turn · 🟢 working · 💤 parked (idle 45 min+) · ⚪ running (agent without a readable transcript).
- **Jump to it.** Terminal.app and iTerm2 tabs are selected exactly (by tty); sessions in Cursor / VS Code bring that project window forward.
- **Zero dependencies**, Node 18+, macOS (Linux works without the focus feature).

## Use

```bash
npm install -g github:glassboxlab/agent-roster   # not on npm yet; or prefix any line below with npx github:glassboxlab/
agent-roster                     # table, the ones that need you first
agent-roster --watch --notify    # live, with a macOS notification when one needs you
agent-roster --serve             # web board at http://127.0.0.1:4320
agent-roster --json              # for scripts, status bars, dashboards
agent-roster focus <pid>         # bring that session's tab to the front
agent-roster --demo --serve      # try the board with made-up sessions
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
