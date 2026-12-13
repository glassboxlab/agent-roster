// The process table and what can be read from it: ancestry, children, the app hosting a terminal,
// a process's working folder and environment, and how a session reaches its model (direct or a proxy).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

/** Run a command, return its stdout. Never throws: a missing binary or a timeout gives ''. A non-zero exit
 *  still returns what was printed (`lsof` and `ps -p` exit 1 when one of several pids is gone). */
export function sh(cmd, args, { timeout = 4000 } = {}) {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', timeout, maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, LC_ALL: 'C' } });
  } catch (e) { return typeof e.stdout === 'string' ? e.stdout : ''; }
}

/** Run a command for its effect: true when it exits 0. */
export function shOk(cmd, args, { timeout = 5000 } = {}) {
  try { execFileSync(cmd, args, { timeout, stdio: 'ignore' }); return true; } catch { return false; }
}

export function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

const PS_LINE = /^\s*(\d+)\s+(\d+)\s+(\w{3} \w{3} [ \d]\d \d\d:\d\d:\d\d \d{4})\s+(\S+)\s(.*)$/;

/** Parse `ps -axo pid=,ppid=,lstart=,tty=,args=` into pid -> {ppid, start (ms), tty, args}. */
export function parsePs(out) {
  const t = new Map();
  for (const ln of out.split('\n')) {
    const m = ln.match(PS_LINE);
    if (m) t.set(+m[1], { ppid: +m[2], start: Date.parse(m[3]) || 0, tty: m[4] === '??' || m[4] === '?' ? '' : m[4], args: m[5].trim() });
  }
  return t;
}

/** Every process on the machine, from one `ps` call. */
export function processTable() {
  return parsePs(sh('ps', ['-axo', 'pid=,ppid=,lstart=,tty=,args=']));
}

/** Ancestors of pid, nearest first (launchd / init left out). */
export function ancestors(pid, table, max = 12) {
  const out = [];
  for (let p = table.get(pid)?.ppid, i = 0; p && p > 1 && i < max; p = table.get(p)?.ppid, i++) {
    const e = table.get(p);
    if (!e) break;
    out.push({ pid: p, ...e });
  }
  return out;
}

/** True if any ancestor (up to 8 levels) of pid has a command line matching re. */
export function parentsMatch(pid, table, re) {
  return ancestors(pid, table, 8).some(p => re.test(p.args));
}

/** Every process below pid in the tree. */
export function descendants(pid, table) {
  const kids = new Map();
  for (const [p, e] of table) { if (!kids.has(e.ppid)) kids.set(e.ppid, []); kids.get(e.ppid).push(p); }
  const out = [], todo = [...(kids.get(pid) || [])];
  while (todo.length && out.length < 500) {
    const p = todo.pop();
    out.push({ pid: p, ...table.get(p) });
    todo.push(...(kids.get(p) || []));
  }
  return out;
}

// Names as people know them, keyed by the folder name of the .app bundle.
const APP_NAMES = { iTerm: 'iTerm2', Code: 'VS Code', 'Visual Studio Code': 'VS Code', 'Code - Insiders': 'VS Code Insiders' };

/** The app that hosts a process's terminal (Terminal, iTerm2, Cursor, VS Code, tmux, ...), from its ancestors. */
export function hostOf(pid, table) {
  for (const p of ancestors(pid, table)) {
    const app = p.args.match(/\/([^/]+)\.app\/Contents\/MacOS\//);
    if (app) {
      const name = app[1].replace(/ Helper.*$/, '');
      if (!/^(Python|node|Electron|Ruby)$/i.test(name)) return { name: APP_NAMES[name] || name, path: p.args.slice(0, p.args.indexOf('.app/') + 4) };
    }
    if (/^(\S*\/)?tmux\b/.test(p.args)) return { name: 'tmux', path: '' };
  }
  return { name: '', path: '' };
}

/** pid -> working folder, for several pids at once (lsof on macOS, /proc on Linux). */
export function cwdOf(pids) {
  const m = new Map();
  if (!pids.length) return m;
  if (process.platform === 'linux') {
    for (const p of pids) { try { m.set(p, fs.readlinkSync(`/proc/${p}/cwd`)); } catch {} }
    if (m.size === pids.length) return m;
  }
  let pid = 0;
  for (const ln of sh('lsof', ['-a', '-d', 'cwd', '-Fpn', '-p', pids.join(',')]).split('\n')) {
    if (ln[0] === 'p') pid = +ln.slice(1);
    else if (ln[0] === 'n' && pid && !m.has(pid)) m.set(pid, ln.slice(1));
  }
  return m;
}

/** pid -> command line followed by its environment, for several pids at once. */
export function envOf(pids) {
  const m = new Map();
  if (!pids.length) return m;
  if (process.platform === 'linux') {
    for (const p of pids) { try { m.set(p, fs.readFileSync(`/proc/${p}/environ`, 'utf8').replace(/\0/g, ' ')); } catch {} }
    return m;
  }
  for (const ln of sh('ps', ['-E', '-ww', '-o', 'pid=,command=', '-p', pids.join(',')]).split('\n')) {
    const x = ln.match(/^\s*(\d+)\s(.*)$/);
    if (x) m.set(+x[1], x[2]);
  }
  return m;
}

const PORTS = new Map();   // port -> {name, at}
/** Name of the local proxy listening on a port: "Headroom" when its command line mentions headroom. Cached for a minute. */
export function proxyName(port, now = Date.now()) {
  const hit = PORTS.get(port);
  if (hit && now - hit.at < 60e3) return hit.name;
  const pid = (sh('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t']).split('\n')[0] || '').trim();
  const args = pid ? sh('ps', ['-ww', '-o', 'args=', '-p', pid]) : '';
  const name = /headroom/i.test(args) ? 'Headroom' : /litellm/i.test(args) ? 'LiteLLM' : 'local proxy';
  PORTS.set(port, { name, at: now });
  return name;
}

/** How a process reaches its model: wrapper parents (e.g. `headroom wrap`) and a base-URL variable. */
export function routeOf(pid, table, envText, key = 'ANTHROPIC_BASE_URL') {
  const viaHeadroom = parentsMatch(pid, table, /\bheadroom\b/);
  const text = envText ?? envOf([pid]).get(pid) ?? '';
  const url = (text.match(new RegExp(`${key}"?[=:]\\s*"?([^\\s"]+)`)) || [])[1] || '';
  let label = 'direct';
  const port = (url.match(/^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):(\d+)/) || [])[1];
  if (port) label = (viaHeadroom ? 'Headroom' : proxyName(port)) + ' :' + port;
  else if (/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])/.test(url)) label = viaHeadroom ? 'Headroom' : 'local proxy';
  else if (url) { try { label = new URL(url).hostname.replace(/^api\./, ''); } catch { label = 'custom URL'; } }
  else if (viaHeadroom) label = 'Headroom';
  return { label, url, viaHeadroom };
}

// How each CLI shows up in `ps`: its own binary name, or a node/bun script inside its npm package.
const PACKAGE = { claude: /@anthropic-ai\/claude-code\//, codex: /@openai\/codex\//, gemini: /@google\/gemini-cli\//, agy: /\/antigravity-cli\// };
// Subcommands and flags that mean "not an interactive session" (one-shot runs, servers, setup).
const NOT_SESSION = {
  claude: { first: ['mcp', 'doctor', 'update', 'install', 'setup-token', 'config', 'migrate-installer', 'plugin'], any: ['-p', '--print'] },
  codex: { first: ['exec', 'e', 'login', 'logout', 'mcp', 'mcp-server', 'app-server', 'proto', 'completion', 'apply', 'a', 'debug', 'sandbox', 'cloud'], any: ['app-server', 'mcp-server', 'exec-server', 'proto'] },
  gemini: { first: ['mcp', 'extensions'], any: ['-p', '--prompt'] },
  agy: { first: ['mcp'], any: [] },
};
const ANY_SKIP = ['--version', '-V', '--help', '-h'];

/** Which agent CLI a command line runs (one of `bins`), or ''. */
export function binOf(args, bins) {
  const a = String(args || '').split(/\s+/), exe = path.basename(a[0] || '');
  if (bins.includes(exe)) return exe;
  if (/^(node|bun|nodejs)$/.test(exe)) {
    const script = a.slice(1).find(x => !x.startsWith('-')) || '';
    return bins.find(b => path.basename(script) === b || path.basename(script) === `${b}.js` || PACKAGE[b]?.test(script)) || '';
  }
  return '';
}

/** Interactive terminal processes of the given agent CLIs (headless one-shots, servers and helper children left out). */
export function cliProcs(table, bins) {
  const found = [];
  for (const [pid, p] of table) {
    const bin = binOf(p.args, bins);
    if (!bin || !p.tty) continue;
    const a = p.args.split(/\s+/), exeAt = /^(node|bun|nodejs)$/.test(path.basename(a[0])) ? a.findIndex((x, i) => i > 0 && !x.startsWith('-')) : 0;
    const rest = a.slice(exeAt + 1), skip = NOT_SESSION[bin] || { first: [], any: [] };
    if (skip.first.includes(rest[0]) || rest.some(x => skip.any.includes(x) || ANY_SKIP.includes(x))) continue;
    if (binOf(table.get(p.ppid)?.args, bins) === bin) continue;   // the native child of an npm launcher, or a relaunch
    found.push({ pid, bin, tty: p.tty, start: p.start || 0 });
  }
  return found;
}
