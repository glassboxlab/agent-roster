---
name: agent-roster
description: Lists every coding-agent terminal session running on this machine (Claude Code in any account or through a proxy, Codex CLI, Antigravity/Gemini CLI) with its state (needs approval, your turn, working, parked), its last reply and its folder, and can bring a session's terminal tab to the front. Use when the user asks which agents are running, which one is waiting on them, what their other sessions are doing, or to switch to a given session.
---

# agent-roster

Run `node <this folder>/bin/agent-roster.mjs --json` and read the array. Each row has:
`agent`, `name`, `cwd`, `state` (`approval` | `your-turn` | `working` | `parked` | `unknown`), `since` (ms), `route` (direct / Headroom :port / gateway host), `host` (Terminal, iTerm2, Cursor, ...), `tty`, `reply` (last thing the agent said), `ask` (last user message), `tool`, `pending` (tool waiting for approval; `AskUserQuestion` when Claude asked a multiple-choice question, with the question in `reply`), `account` (non-default Claude config dir), `pid`.

- Report the sessions that need the user first (`approval`, then `your-turn`), one line each: name, state, how long, the gist of `reply`.
- Do not list the session you are running in as something the user needs to answer.
- To switch to a session: `node <this folder>/bin/agent-roster.mjs focus <pid>`. This changes what is on the user's screen, so only do it when asked.
