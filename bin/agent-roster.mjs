#!/usr/bin/env node
// agent-roster: one board for every Claude Code / Codex / Gemini terminal on this machine.
import http from 'node:http';
import { collect as collectLive } from '../src/collect.mjs';
import { demoSessions } from '../src/demo.mjs';
import { focusSession, notify } from '../src/focus.mjs';
import { table, PAGE, LABEL } from '../src/render.mjs';

const argv = process.argv.slice(2);
const flag = f => argv.includes(f);
const val = (f, d) => { const i = argv.indexOf(f); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('-') ? argv[i + 1] : d; };

const DEMO = argv.includes('--demo');
const collect = () => (DEMO ? demoSessions() : collectLive());

const HELP = `agent-roster — see every coding-agent terminal at once

  agent-roster              table of all sessions, the ones waiting on you first
  agent-roster --watch      redraw every 2s (add --notify for a macOS alert when one needs you)
  agent-roster --json       machine-readable list
  agent-roster --serve [port]   web board on http://127.0.0.1:4320 (click a card to jump to its tab)
  agent-roster --demo       use made-up sessions (with any of the above)
  agent-roster focus <pid>  bring that session's Terminal/iTerm2 tab (or its Cursor/VS Code window) to the front

States: needs approval · your turn · working · parked (idle 45m+)
Finds Claude Code (every account dir, direct or via a proxy like Headroom), Codex CLI and Gemini/Antigravity CLI.`;

// Alert once each time a session moves into a state that needs you.
const seen = new Map();
function alertChanges(rows) {
  for (const r of rows) {
    const prev = seen.get(r.pid);
    if (prev && prev !== r.state && (r.state === 'approval' || r.state === 'your-turn')) notify(`${r.name}: ${LABEL[r.state]}`, r.reply || r.pending || r.cwd);
    seen.set(r.pid, r.state);
  }
}

if (flag('-h') || flag('--help')) console.log(HELP);
else if (argv[0] === 'focus') {
  const row = collect().find(x => x.pid === +argv[1]) || { pid: +argv[1] };
  const r = focusSession(row);
  console.log(r.ok ? `Focused ${r.app}${r.folder ? ' window ' + r.folder : ' tab ' + r.tty}` : r.why);
  process.exit(r.ok ? 0 : 1);
} else if (flag('--json')) console.log(JSON.stringify(collect(), null, 2));
else if (flag('--serve')) {
  const port = +val('--serve', 4320);
  if (!Number.isInteger(port) || port < 0 || port > 65535) { console.error(`agent-roster: invalid port "${val('--serve', '')}"`); process.exit(1); }
  http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const send = (code, type, body) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
    // Only answer requests addressed to this machine by name, so a web page cannot reach the board through DNS rebinding.
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '')) return send(403, 'text/plain', 'forbidden');
    if (u.pathname === '/api/sessions') { const rows = collect(); if (flag('--notify')) alertChanges(rows); return send(200, 'application/json', JSON.stringify(rows)); }
    if (u.pathname === '/api/focus' && req.method === 'POST' && req.headers['x-roster'] === '1' && DEMO) return send(200, 'application/json', '{"ok":true,"app":"demo"}');
    if (u.pathname === '/api/focus' && req.method === 'POST' && req.headers['x-roster'] === '1') return send(200, 'application/json', JSON.stringify(focusSession(collect().find(x => x.pid === +u.searchParams.get('pid')) || { pid: +u.searchParams.get('pid') })));
    if (u.pathname === '/') return send(200, 'text/html; charset=utf-8', PAGE);
    send(404, 'text/plain', 'not found');
  }).on('error', e => { console.error(e.code === 'EADDRINUSE' ? `agent-roster: port ${port} is already in use (try --serve <port>)` : `agent-roster: ${e.message}`); process.exit(1); })
    .listen(port, '127.0.0.1', () => console.log(`agent-roster board: http://127.0.0.1:${port}`));
} else if (flag('--watch')) {
  const draw = () => { const rows = collect(); if (flag('--notify')) alertChanges(rows); process.stdout.write('\x1b[2J\x1b[H' + table(rows) + '\n'); };
  draw(); setInterval(draw, +val('--every', 2) * 1000);
} else console.log(table(collect()));
