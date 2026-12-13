// Collects every running coding-agent terminal session on this machine:
// Claude Code (any account, direct or through a proxy such as Headroom), Codex CLI, Gemini CLI and Antigravity CLI.
// Pure Node, no dependencies. macOS and Linux (ps, lsof or /proc); Windows is not supported.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cliProcs, cwdOf, descendants, envOf, hostOf, processTable, routeOf } from './proc.mjs';
import { claudeConfigDirs, claudeSessions } from './claude.mjs';
import { codexInfos } from './codex.mjs';
import { agyInfo } from './antigravity.mjs';

export { alive, cliProcs, hostOf, parentsMatch, processTable, proxyName, routeOf } from './proc.mjs';
export { claudeSessions, claudeState, claudeTranscriptInfo } from './claude.mjs';
export { codexInfo } from './codex.mjs';
export { agyInfo } from './antigravity.mjs';
export { tailLines } from './util.mjs';

const AGENT_OF_BIN = { codex: 'codex', gemini: 'gemini', agy: 'antigravity', claude: 'claude' };
const BASE_URL_KEY = { codex: 'OPENAI_BASE_URL', gemini: 'GOOGLE_GEMINI_BASE_URL', agy: 'CLOUD_CODE_URL', claude: 'ANTHROPIC_BASE_URL' };

/** Codex, Gemini and Antigravity terminals, plus Claude processes that left no sessions/<pid>.json (older versions). */
export function otherSessions(table, now = Date.now(), { knownPids = new Set(), env, codexRoot } = {}) {
  const procs = cliProcs(table, ['codex', 'gemini', 'agy', 'claude']).filter(p => !knownPids.has(p.pid));
  if (!procs.length) return [];
  const cwds = cwdOf(procs.map(p => p.pid));
  env ??= envOf(procs.map(p => p.pid));
  const codex = codexInfos(procs.filter(p => p.bin === 'codex').map(p => ({ pid: p.pid, cwd: cwds.get(p.pid) || '', start: p.start, childStarts: descendants(p.pid, table).map(c => c.start) })), { now, ...(codexRoot ? { root: codexRoot } : {}) });
  return procs.map(p => {
    const cwd = cwds.get(p.pid) || '', host = hostOf(p.pid, table);
    const info = p.bin === 'codex' ? codex.get(p.pid)
      : p.bin === 'agy' ? agyInfo(p.pid, now)
      : { state: 'unknown', reply: '', ask: '', since: p.start || 0, id: '' };   // Gemini CLI and untracked Claude: running, state not readable
    return {
      agent: AGENT_OF_BIN[p.bin], pid: p.pid, id: info.id || String(p.pid), name: path.basename(cwd) || p.bin, cwd,
      kind: 'interactive', tty: p.tty, host: host.name, hostPath: host.path,
      raw: info.state, state: info.state, since: info.since || 0, startedAt: p.start || 0,
      route: routeOf(p.pid, table, env.get(p.pid) || '', BASE_URL_KEY[p.bin]).label, account: '',
      reply: info.reply || '', ask: info.ask || '', tool: '', pending: info.pending || '',
    };
  });
}

const ORDER = { approval: 0, 'your-turn': 1, working: 2, unknown: 3, parked: 4 };

/** Sort: needs approval, your turn, working, running, parked; most recent change first within a group. */
export const byUrgency = (a, b) => (ORDER[a.state] ?? 3) - (ORDER[b.state] ?? 3) || (b.since || 0) - (a.since || 0);

/** Every agent session, the ones that need you first. */
export function collect({ now = Date.now(), table = processTable(), claudeDirs, codexRoot } = {}) {
  if (process.platform === 'win32') throw new Error('agent-roster reads the process table with ps and lsof, so it runs on macOS and Linux only.');
  if (!table.size) throw new Error('could not read the process table (is `ps` on your PATH?)');
  const tracked = new Set();   // pids with a sessions/<pid>.json: Claude Code reports these itself
  for (const dir of claudeDirs || claudeConfigDirs()) {
    try { for (const f of fs.readdirSync(path.join(dir, 'sessions'))) { const pid = parseInt(f, 10); if (pid) tracked.add(pid); } } catch {}
  }
  const env = envOf([...tracked].filter(p => table.has(p)));
  const claude = claudeSessions(table, now, { env, ...(claudeDirs ? { dirs: claudeDirs } : {}) });
  const others = otherSessions(table, now, { knownPids: tracked, codexRoot });
  return [...claude, ...others].sort(byUrgency);
}

/** Where agent-roster looks, and whether each place exists: for the "nothing found" message. */
export function sources(home = os.homedir()) {
  const has = p => fs.existsSync(p);
  return [
    ...claudeConfigDirs(home).map(d => ({ agent: 'Claude Code', path: path.join(d, 'sessions'), found: has(path.join(d, 'sessions')) })),
    { agent: 'Codex CLI', path: path.join(home, '.codex', 'sessions'), found: has(path.join(home, '.codex', 'sessions')) },
    { agent: 'Antigravity CLI', path: path.join(home, '.gemini', 'antigravity-cli'), found: has(path.join(home, '.gemini', 'antigravity-cli')) },
  ];
}
