// Collects every running coding-agent terminal session on this machine:
// Claude Code (any account, direct or through a proxy such as Headroom), Codex CLI, Gemini/Antigravity CLI.
// Pure Node, no dependencies. macOS and Linux (ps/lsof); Windows is not supported.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const HOME = os.homedir();
const APPROVAL_AFTER_MS = 8000;      // a tool call with no result this long while "busy" is most likely a permission prompt
const PARKED_AFTER_MS = 45 * 60e3;   // "your turn" this long becomes "parked"

function sh(cmd, args, timeout = 4000) {
  try { return execFileSync(cmd, args, { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'ignore'] }); }
  catch { return ''; }
}

export function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

/** pid -> {ppid, tty, args} for every process (one `ps` call). */
export function processTable() {
  const out = sh('ps', ['-axo', 'pid=,ppid=,tty=,args=']);
  const t = new Map();
  for (const ln of out.split('\n')) {
    const m = ln.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/);
    if (m) t.set(+m[1], { ppid: +m[2], tty: m[3] === '??' || m[3] === '?' ? '' : m[3], args: m[4] });
  }
  return t;
}

/** True if any ancestor (up to 8 levels) of pid has a command line matching re. */
export function parentsMatch(pid, table, re) {
  for (let p = table.get(pid)?.ppid, i = 0; p && p > 1 && i < 8; p = table.get(p)?.ppid, i++) if (re.test(table.get(p)?.args || '')) return true;
  return false;
}

const PORTS = new Map();
/** Name of the local proxy listening on a port: "Headroom" when its command line mentions headroom. */
export function proxyName(port) {
  if (!PORTS.has(port)) {
    const pid = (sh('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t']).split('\n')[0] || '').trim();
    const args = pid ? sh('ps', ['-o', 'args=', '-p', pid]) : '';
    PORTS.set(port, /headroom/i.test(args) ? 'Headroom' : 'local proxy');
  }
  return PORTS.get(port);
}

/** The app that hosts a process's terminal (Terminal, iTerm2, Cursor, Code, tmux, ...), from its ancestors. */
export function hostOf(pid, table) {
  for (let p = table.get(pid)?.ppid, i = 0; p && p > 1 && i < 12; p = table.get(p)?.ppid, i++) {
    const a = table.get(p)?.args || '';
    const app = a.match(/\/([^/]+)\.app\/Contents\/MacOS\//);
    if (app && !/^(Python|node|Electron|Ruby)$/i.test(app[1].replace(/ Helper.*$/, ""))) return { name: app[1].replace(/ Helper.*$/, ''), path: a.slice(0, a.indexOf('.app/') + 4) };
    if (/^(\S*\/)?tmux/.test(a)) return { name: 'tmux', path: '' };
  }
  return { name: '', path: '' };
}

/** How a Claude process reaches the model: its parents (e.g. `headroom wrap`) and ANTHROPIC_BASE_URL. */
export function routeOf(pid, table, envText) {
  const viaHeadroom = parentsMatch(pid, table, /\bheadroom\b/);
  const url = ((envText ?? sh('ps', ['-E', '-o', 'command=', '-p', String(pid)])).match(/ANTHROPIC_BASE_URL=(\S+)/) || [])[1] || '';
  let label = 'direct';
  const port = (url.match(/^https?:\/\/(?:127\.0\.0\.1|localhost):(\d+)/) || [])[1];
  if (port) label = (viaHeadroom ? 'Headroom' : proxyName(port)) + ' :' + port;
  else if (/^https?:\/\/(127\.0\.0\.1|localhost)/.test(url)) label = viaHeadroom ? 'Headroom' : 'local proxy';
  else if (url) { try { label = new URL(url).hostname.replace(/^api\./, ''); } catch { label = 'custom URL'; } }
  else if (viaHeadroom) label = 'Headroom';
  return { label, url, viaHeadroom };
}

/** Last `bytes` of a file as complete lines. */
export function tailLines(file, bytes = 400_000) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size, start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    const lines = buf.toString('utf8').split('\n');
    if (start > 0) lines.shift();
    return lines.filter(Boolean);
  } catch { return []; } finally { if (fd !== undefined) fs.closeSync(fd); }
}

const oneLine = (s, n = 160) => String(s || '').replace(/<[^>]{1,40}>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

/** What a Claude transcript says about the session: last thing Claude said, last tool, open tool call, last ask. */
export function claudeTranscriptInfo(lines) {
  let reply = null, tool = null, ask = null, open = new Map();
  for (const ln of lines) {
    if (!ln.includes('"type":"user"') && !ln.includes('"type":"assistant"')) continue;
    let d; try { d = JSON.parse(ln); } catch { continue; }
    if (d.isSidechain) continue;
    const t = Date.parse(d.timestamp || '') || 0, content = d.message?.content;
    if (d.type === 'assistant' && Array.isArray(content)) {
      for (const c of content) {
        if (c?.type === 'text' && c.text?.trim()) reply = { t, text: oneLine(c.text, 220) };
        if (c?.type === 'tool_use') { tool = { t, name: c.name, detail: oneLine(c.input?.description || c.input?.command || c.input?.file_path || c.input?.pattern || '', 80) }; open.set(c.id, tool); }
      }
    } else if (d.type === 'user') {
      if (Array.isArray(content)) for (const c of content) if (c?.type === 'tool_result') open.delete(c.tool_use_id);
      const text = typeof content === 'string' ? content : Array.isArray(content) ? content.filter(c => c?.type === 'text').map(c => c.text).join(' ') : '';
      if (text && !d.isMeta && !d.isCompactSummary && !/^This session is being continued from a previous conversation/.test(text.trim()) && !/^<(command|local-command|system-reminder|task-notification)/.test(text.trim())) { ask = { t, text: oneLine(text, 160) }; reply = null; }
    }
  }
  const pending = [...open.values()].pop() || null;
  return { reply, tool, ask, pending };
}

function claudeConfigDirs() {
  const dirs = new Set([path.join(HOME, '.claude')]);
  if (process.env.CLAUDE_CONFIG_DIR) dirs.add(process.env.CLAUDE_CONFIG_DIR);
  for (const extra of (process.env.AGENT_ROSTER_CLAUDE_DIRS || '').split(':').filter(Boolean)) dirs.add(extra);
  try { for (const n of fs.readdirSync(HOME)) if (/^\.claude[-_.]/.test(n) && fs.existsSync(path.join(HOME, n, 'sessions'))) dirs.add(path.join(HOME, n)); } catch {}
  return [...dirs];
}

const slug = cwd => cwd.replace(/[^A-Za-z0-9]/g, '-');

/** Turn raw agent status + transcript facts into one of: working, approval, your-turn, parked, starting. */
export function claudeState(raw, info, now = Date.now(), statusSince = 0) {
  if (/wait|permission|block|input/i.test(raw)) return 'approval';
  if (raw === 'busy' || raw === 'shell') {
    const p = info.pending;
    if (p && now - p.t > APPROVAL_AFTER_MS && !/^(Bash|Task|Agent|WebFetch|WebSearch|Monitor|Workflow)$/.test(p.name)) return 'approval';
    return 'working';
  }
  if (raw === 'idle') return now - (statusSince || now) > PARKED_AFTER_MS ? 'parked' : 'your-turn';
  return raw || 'unknown';
}

export function claudeSessions(table, now = Date.now()) {
  const out = [];
  for (const dir of claudeConfigDirs()) {
    let files = [];
    try { files = fs.readdirSync(path.join(dir, 'sessions')).filter(f => f.endsWith('.json')); } catch { continue; }
    for (const f of files) {
      let d; try { d = JSON.parse(fs.readFileSync(path.join(dir, 'sessions', f), 'utf8')); } catch { continue; }
      if (!d.pid || !alive(d.pid) || d.entrypoint === 'sdk-cli') continue;
      const tr = d.sessionId && d.cwd ? path.join(dir, 'projects', slug(d.cwd), d.sessionId + '.jsonl') : '';
      const info = tr && fs.existsSync(tr) ? claudeTranscriptInfo(tailLines(tr)) : {};
      const raw = d.status || 'unknown';
      out.push({
        agent: 'claude', pid: d.pid, id: d.sessionId, name: d.name || path.basename(d.cwd || ''), cwd: d.cwd,
        kind: d.kind === 'bg' ? 'background' : (d.kind || 'interactive'), tty: table.get(d.pid)?.tty || '',
        host: hostOf(d.pid, table).name, hostPath: hostOf(d.pid, table).path,
        raw, state: claudeState(raw, info, now, d.statusUpdatedAt), since: d.statusUpdatedAt || d.startedAt || 0,
        startedAt: d.startedAt || 0, route: routeOf(d.pid, table).label, account: dir === path.join(HOME, '.claude') ? '' : path.basename(dir),
        reply: info.reply?.text || '', ask: info.ask?.text || '', tool: info.tool ? `${info.tool.name} ${info.tool.detail}`.trim() : '',
        pending: info.pending?.name || '',
      });
    }
  }
  return out;
}

function cwdOf(pids) {
  if (!pids.length) return new Map();
  const out = sh('lsof', ['-a', '-d', 'cwd', '-Fpn', '-p', pids.join(',')]);
  const m = new Map(); let pid = 0;
  for (const ln of out.split('\n')) { if (ln[0] === 'p') pid = +ln.slice(1); else if (ln[0] === 'n' && pid) m.set(pid, ln.slice(1)); }
  return m;
}

const SKIP_ARGS = new Set(['-p', 'exec', 'usage', '--version', 'mcp', 'mcp-server', 'app-server', 'login', 'proto']);

/** Interactive processes whose executable basename is `bin` (headless one-shots left out). */
export function cliProcs(table, bins) {
  const found = [];
  for (const [pid, p] of table) {
    const a = p.args.split(/\s+/), exe = path.basename(a[0] || '');
    let bin = bins.includes(exe) ? exe : '';
    if (!bin && /node|bun/.test(exe) && a[1]) bin = bins.find(b => path.basename(a[1]) === b || a[1].includes(`/${b}/`)) || '';
    if (!bin || a.slice(1).some(x => SKIP_ARGS.has(x)) || !p.tty) continue;
    if (bins.includes(path.basename(table.get(p.ppid)?.args.split(/\s+/)[0] || ''))) continue;   // child of the same CLI
    found.push({ pid, bin, tty: p.tty });
  }
  return found;
}

/** Latest Codex rollout for a working folder -> state + last agent message. */
export function codexInfo(cwd, now = Date.now(), root = path.join(HOME, '.codex', 'sessions')) {
  const files = [];
  const walk = (d, depth) => { let e = []; try { e = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const x of e) { const p = path.join(d, x.name); if (x.isDirectory() && depth < 3) walk(p, depth + 1); else if (x.name.endsWith('.jsonl')) files.push(p); } };
  walk(root, 0);
  files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  for (const f of files.slice(0, 40)) {
    const lines = tailLines(f, 300_000);
    const head = (() => { try { return JSON.parse(fs.readFileSync(f, 'utf8').split('\n', 1)[0]); } catch { return {}; } })();
    if (head?.payload?.cwd && head.payload.cwd !== cwd) continue;
    let state = 'your-turn', reply = '', ask = '', t = fs.statSync(f).mtimeMs;
    for (const ln of lines) {
      let d; try { d = JSON.parse(ln); } catch { continue; }
      const ty = d.payload?.type;
      if (ty === 'task_started') state = 'working';
      else if (ty === 'task_complete' || ty === 'turn_aborted') state = 'your-turn';
      else if (/approval_request/.test(ty || '')) state = 'approval';
      else if (ty === 'exec_command_begin' || ty === 'patch_apply_begin') { if (state === 'approval') state = 'working'; }
      else if (ty === 'agent_message') reply = oneLine(d.payload.message, 220);
      else if (ty === 'user_message') { ask = oneLine(d.payload.message, 160); reply = ''; }
    }
    if (state === 'your-turn' && now - t > PARKED_AFTER_MS) state = 'parked';
    return { state, reply, ask, since: t, id: head?.payload?.id || path.basename(f) };
  }
  return { state: 'your-turn', reply: '', ask: '', since: 0, id: '' };
}

/** Antigravity CLI: the brain/<id> folder the process holds open -> state + last reply from its transcript. */
export function agyInfo(pid, now = Date.now()) {
  const id = (sh('lsof', ['-p', String(pid), '-Fn']).match(/antigravity-cli\/brain\/([0-9a-f-]{36})/) || [])[1];
  const f = id && path.join(HOME, '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs', 'transcript.jsonl');
  if (!f || !fs.existsSync(f)) return { state: 'unknown', reply: '', ask: '', since: 0, id: '' };
  let last = null, reply = '', ask = '';
  for (const ln of tailLines(f, 300_000)) {
    let d; try { d = JSON.parse(ln); } catch { continue; }
    if (d.type === 'SYSTEM_MESSAGE' || d.type === 'CHECKPOINT') continue;
    last = d;
    if (d.type === 'PLANNER_RESPONSE' && d.content) reply = oneLine(d.content, 220);
    if (d.type === 'USER_INPUT') { ask = oneLine(String(d.content || '').replace(/<ADDITIONAL_METADATA>[\s\S]*/, ''), 160); reply = ''; }
  }
  const mtime = fs.statSync(f).mtimeMs;
  let state = 'working';
  if (last && last.type === 'PLANNER_RESPONSE' && last.status !== 'RUNNING' && now - mtime > 3000) state = 'your-turn';
  else if (last && /ERROR|CANCELED/.test(last.status || '') && now - mtime > 3000) state = 'your-turn';
  else if (now - mtime > 10 * 60e3) state = 'your-turn';   // nothing written for 10 min: not working any more
  if (state === 'your-turn' && now - mtime > PARKED_AFTER_MS) state = 'parked';
  return { state, reply, ask, since: mtime, id };
}

export function otherSessions(table, now = Date.now()) {
  const procs = cliProcs(table, ['codex', 'gemini', 'agy']);
  const cwds = cwdOf(procs.map(p => p.pid));
  return procs.map(p => {
    const cwd = cwds.get(p.pid) || '';
    const base = { agent: p.bin === 'agy' ? 'antigravity' : p.bin, pid: p.pid, name: path.basename(cwd) || p.bin, cwd, kind: 'interactive', tty: p.tty, host: hostOf(p.pid, table).name, hostPath: hostOf(p.pid, table).path, route: 'direct', account: '', tool: '', pending: '' };
    const envText = sh('ps', ['-E', '-o', 'command=', '-p', String(p.pid)]);
    const key = p.bin === 'codex' ? 'OPENAI_BASE_URL' : p.bin === 'agy' ? 'CLOUD_CODE_URL' : 'GOOGLE_GEMINI_BASE_URL';
    const port = (envText.match(new RegExp(key + '=https?://(?:127\\.0\\.0\\.1|localhost):(\\d+)')) || [])[1];
    if (parentsMatch(p.pid, table, /\bheadroom\b/)) base.route = 'Headroom' + (port ? ' :' + port : '');
    else if (port) base.route = proxyName(port) + ' :' + port;
    if (p.bin === 'codex') { const c = codexInfo(cwd, now); return { ...base, id: c.id, raw: c.state, state: c.state, since: c.since, startedAt: 0, reply: c.reply, ask: c.ask }; }
    const g = p.bin === 'agy' ? agyInfo(p.pid, now) : { state: 'unknown', reply: '', ask: '', since: 0, id: '' };
    return { ...base, id: g.id || String(p.pid), raw: g.state, state: g.state, since: g.since, startedAt: 0, reply: g.reply, ask: g.ask };
  });
}

const ORDER = { approval: 0, 'your-turn': 1, working: 2, unknown: 3, parked: 4 };

/** Every agent session, the ones that need you first. */
export function collect({ now = Date.now() } = {}) {
  const table = processTable();
  const all = [...claudeSessions(table, now), ...otherSessions(table, now)];
  return all.sort((a, b) => (ORDER[a.state] ?? 3) - (ORDER[b.state] ?? 3) || (b.since || 0) - (a.since || 0));
}
