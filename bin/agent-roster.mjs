#!/usr/bin/env node
// agent-roster: one board for every Claude Code / Codex / Gemini / Antigravity terminal on this machine.
import fs from 'node:fs';
import http from 'node:http';
import { help, parseArgs } from '../src/args.mjs';
import { collect as collectLive, sources } from '../src/collect.mjs';
import { demoSessions } from '../src/demo.mjs';
import { focusSession } from '../src/focus.mjs';
import { Watcher, message, notify } from '../src/notify.mjs';
import { PAGE, emptyHelp, table } from '../src/render.mjs';

const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const fail = msg => { console.error(`agent-roster: ${msg}`); process.exit(1); };
process.stdout.on('error', e => { if (e.code === 'EPIPE') process.exit(0); throw e; });   // `agent-roster --json | head`

let opts;
try { opts = parseArgs(process.argv.slice(2)); } catch (e) { fail(e.message); }

const collect = () => (opts.demo ? demoSessions() : collectLive());
function collectOrExit() { try { return collect(); } catch (e) { return fail(e.message); } }
const tableOrHelp = rows => (rows.length || opts.demo ? table(rows) : emptyHelp(sources()));

const watcher = new Watcher();
function alert(rows) {
  const changed = watcher.changes(rows);
  if (changed.length) { const m = message(changed); notify(m.title, m.body); }
}

switch (opts.cmd) {
  case 'help': console.log(help(VERSION)); break;
  case 'version': console.log(VERSION); break;
  case 'json': console.log(JSON.stringify(collectOrExit(), null, 2)); break;
  case 'serve': serve(); break;
  case 'watch': watch(); break;
  case 'focus': focus(); break;
  default: console.log(tableOrHelp(collectOrExit()));
}

function focus() {
  if (opts.demo) { console.log(`Demo session ${opts.pid}: nothing to focus.`); return; }
  const row = collectOrExit().find(x => x.pid === opts.pid);
  const r = focusSession(row || { pid: opts.pid });   // not a known session: still try the tab of whatever runs as that pid
  if (!row && !r.ok) r.why = `no agent session with pid ${opts.pid} (the pids are in agent-roster --json)`;
  console.log(r.ok ? (r.note || `Focused ${r.app}${r.folder ? ' window ' + r.folder : ' tab ' + r.tty}`) : r.why);
  process.exitCode = r.ok ? 0 : 1;
}

function serve() {
  // One collection per second at most, however many browser tabs poll.
  let cache = { at: 0, rows: [] };
  const rowsNow = () => { if (Date.now() - cache.at > 1000) cache = { at: Date.now(), rows: collect() }; return cache.rows; };
  if (opts.notify) { try { alert(rowsNow()); } catch {} setInterval(() => { try { alert(rowsNow()); } catch {} }, opts.every * 1000); }
  const server = http.createServer((req, res) => {
    const send = (code, type, body) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(body); };
    // Only answer requests addressed to this machine by name, so a web page cannot reach the board through DNS rebinding.
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '')) return send(403, 'text/plain', 'forbidden');
    const u = new URL(req.url, 'http://localhost');
    try {
      if (u.pathname === '/api/sessions') return send(200, 'application/json', JSON.stringify(rowsNow()));
      // The custom header makes this a non-simple request: another site's page cannot send it without a CORS preflight, which is never granted.
      if (u.pathname === '/api/focus' && req.method === 'POST' && req.headers['x-roster'] === '1') {
        const row = rowsNow().find(x => x.pid === +u.searchParams.get('pid'));
        if (!row) return send(404, 'application/json', JSON.stringify({ ok: false, why: 'that session is no longer running' }));
        return send(200, 'application/json', JSON.stringify(opts.demo ? { ok: true, app: 'demo' } : focusSession(row)));
      }
      if (u.pathname === '/' && req.method === 'GET') return send(200, 'text/html; charset=utf-8', PAGE);
      send(404, 'text/plain', 'not found');
    } catch (e) { send(500, 'application/json', JSON.stringify({ ok: false, why: e.message })); }
  });
  server.on('error', e => fail(e.code === 'EADDRINUSE' ? `port ${opts.port} is already in use (try --serve <port>)` : e.message));
  server.listen(opts.port, '127.0.0.1', () => {
    console.log(`agent-roster board: http://127.0.0.1:${server.address().port}${opts.demo ? '  (demo sessions)' : ''}${opts.notify ? '  · alerts on' : ''}`);
  });
}

function watch() {
  const tty = process.stdout.isTTY;
  if (tty) process.stdout.write('\x1b[?1049h\x1b[?25l');   // alternate screen, cursor hidden: no flicker, scrollback untouched
  const quit = () => { if (tty) process.stdout.write('\x1b[?25h\x1b[?1049l'); process.exit(0); };
  process.on('SIGINT', quit); process.on('SIGTERM', quit);
  const draw = () => {
    let body;
    try {
      const rows = collect();
      if (opts.notify) alert(rows);
      body = tableOrHelp(rows) + `\n\n${tty ? '\x1b[2m' : ''}every ${opts.every}s · ctrl-c to quit${opts.notify ? ' · alerts on' : ''}${tty ? '\x1b[0m' : ''}`;
    } catch (e) { body = `agent-roster: ${e.message}`; }
    process.stdout.write(tty ? '\x1b[H' + body.split('\n').map(l => l + '\x1b[K').join('\n') + '\x1b[J' : body + '\n\n');
  };
  draw(); setInterval(draw, opts.every * 1000);
}
