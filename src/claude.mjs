// Claude Code sessions: every account dir's sessions/<pid>.json (status busy/idle), the transcript tail
// (last reply, open tool calls) and the process tree (is the tool actually running, or waiting for a yes?).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { alive, descendants, hostOf, routeOf } from './proc.mjs';
import { PARKED_AFTER_MS, json, oneLine, tailLines } from './util.mjs';

// Tools that can run for minutes without anyone being asked anything. An open call to one is never read as a prompt.
const LONG_RUNNING = /^(Task|Agent|WebFetch|WebSearch|Monitor|Workflow|TaskOutput|BashOutput|KillShell|Sleep)$/;
// Tools that finish in milliseconds once allowed: an open call older than a few seconds is a permission prompt.
const INSTANT = /^(Edit|MultiEdit|Write|NotebookEdit|Read|Glob|Grep|LS|TodoWrite|Skill|SlashCommand)$/;
// Tools that run a shell command as a child process of claude.
const SHELL = /^(Bash|PowerShell)$/;

// How long an open call must sit before it reads as a prompt. Auto mode's permission classifier can take a
// few seconds on its own, so even instant tools get some slack.
export const WAIT_MS = { instant: 5000, shell: 6000, other: 30000 };
const CLOCK_SLACK_MS = 2000;   // ps start times are whole seconds

/** What a Claude transcript says about the session: last thing Claude said, last tool, open tool call, last ask. */
export function claudeTranscriptInfo(lines, { sidechain = false } = {}) {
  let reply = null, tool = null, ask = null;
  const open = new Map();
  for (const ln of lines) {
    if (!ln.includes('"type":"user"') && !ln.includes('"type":"assistant"')) continue;
    const d = json(ln);
    if (!d || (d.isSidechain && !sidechain)) continue;
    const t = Date.parse(d.timestamp || '') || 0, content = d.message?.content;
    if (d.type === 'assistant' && Array.isArray(content)) {
      for (const c of content) {
        if (c?.type === 'text' && c.text?.trim()) reply = { t, text: oneLine(c.text, 220) };
        if (c?.type === 'tool_use') {
          const i = c.input || {};
          const detail = c.name === 'AskUserQuestion' ? i.questions?.[0]?.question || i.question
            : i.description || i.command || i.file_path || i.notebook_path || i.pattern || i.url || i.query || i.prompt;
          tool = { t, name: c.name, detail: oneLine(detail || '', c.name === 'AskUserQuestion' ? 220 : 80) };
          open.set(c.id, tool);
        }
      }
    } else if (d.type === 'user') {
      if (Array.isArray(content)) for (const c of content) if (c?.type === 'tool_result') open.delete(c.tool_use_id);
      const text = typeof content === 'string' ? content : Array.isArray(content) ? content.filter(c => c?.type === 'text').map(c => c.text).join(' ') : '';
      const s = text.trim();
      if (s && !d.isMeta && !d.isCompactSummary && !/^This session is being continued from a previous conversation/.test(s) &&
          !/^<(command|local-command|system-reminder|task-notification|bash-|user-memory)/.test(s) && !/^\[Request interrupted/.test(s)) {
        ask = { t, text: oneLine(text, 160) };
        reply = null;
        open.clear();   // a new prompt means nothing from before it is still waiting
      }
    }
  }
  const pending = [...open.values()].pop() || null;
  return { reply, tool, ask, pending };
}

/** Is an open tool call most likely sitting on a permission prompt?
 *  `childStarts`: start times (ms) of claude's child processes, when known. A shell tool that has been open for a
 *  few seconds with no child process started since the call has not started running: it is waiting for a yes. */
export function looksBlocked(p, now, childStarts = null) {
  if (!p || LONG_RUNNING.test(p.name)) return false;
  const age = now - p.t;
  if (SHELL.test(p.name)) {
    if (!childStarts) return false;   // no process info: never guess, shells can run for an hour
    return age > WAIT_MS.shell && !childStarts.some(s => s >= p.t - CLOCK_SLACK_MS);
  }
  if (INSTANT.test(p.name)) return age > WAIT_MS.instant;
  return age > WAIT_MS.other;   // MCP and unknown tools can take a while: wait much longer before calling it a prompt
}

/** Turn status + transcript facts into one of: approval, your-turn, working, parked (or the raw status).
 *  ctx.childStarts: see looksBlocked. ctx.startedAt: when this claude process started; open calls older than that
 *  are left over from a crashed earlier run and mean nothing. */
export function claudeState(raw, info, now = Date.now(), statusSince = 0, ctx = {}) {
  if (/wait|permission|block|input/i.test(raw)) return 'approval';
  const p = info.pending && info.pending.t >= (ctx.startedAt || 0) - CLOCK_SLACK_MS ? info.pending : null;
  const busy = raw === 'busy' || raw === 'shell';
  if (p && (busy || raw === 'idle') && !LONG_RUNNING.test(p.name)) {
    if (p.name === 'AskUserQuestion') return 'your-turn';   // Claude asked a multiple-choice question
    if (p.name === 'ExitPlanMode') return 'approval';        // a plan is waiting to be accepted
    // A turn never ends with a tool call still open, so "idle" with one open means the prompt is up.
    if (raw === 'idle' || looksBlocked(p, now, ctx.childStarts)) return 'approval';
  }
  if (busy) return 'working';
  if (raw === 'idle') return now - (statusSince || now) > PARKED_AFTER_MS ? 'parked' : 'your-turn';
  return raw || 'unknown';
}

/** Claude config dirs: ~/.claude, $CLAUDE_CONFIG_DIR, $AGENT_ROSTER_CLAUDE_DIRS and any ~/.claude-* with a sessions folder. */
export function claudeConfigDirs(home = os.homedir(), env = process.env) {
  const dirs = new Set([path.join(home, '.claude')]);
  if (env.CLAUDE_CONFIG_DIR) dirs.add(env.CLAUDE_CONFIG_DIR);
  for (const extra of (env.AGENT_ROSTER_CLAUDE_DIRS || '').split(path.delimiter).filter(Boolean)) dirs.add(extra);
  try { for (const n of fs.readdirSync(home)) if (/^\.claude[-_.]/.test(n) && fs.existsSync(path.join(home, n, 'sessions'))) dirs.add(path.join(home, n)); } catch {}
  return [...dirs];
}

const slug = cwd => cwd.replace(/[^A-Za-z0-9]/g, '-');

/** The transcript for a session: projects/<slugged cwd>/<id>.jsonl, else any project folder that has <id>.jsonl
 *  (very long paths are shortened, and a session can move folders). */
export function transcriptPath(dir, sessionId, cwd) {
  if (!sessionId) return '';
  const direct = cwd ? path.join(dir, 'projects', slug(cwd), sessionId + '.jsonl') : '';
  if (direct && fs.existsSync(direct)) return direct;
  try {
    for (const p of fs.readdirSync(path.join(dir, 'projects'))) {
      const f = path.join(dir, 'projects', p, sessionId + '.jsonl');
      if (fs.existsSync(f)) return f;
    }
  } catch {}
  return '';
}

// Parsed transcript tails, reused while the file is unchanged (--watch and --serve poll every few seconds).
const INFO = new Map();
function infoFor(file, opts) {
  let st; try { st = fs.statSync(file); } catch { return {}; }
  const key = file + (opts?.sidechain ? '#s' : ''), hit = INFO.get(key);
  if (hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) return hit.info;
  const info = claudeTranscriptInfo(tailLines(file), opts);
  INFO.set(key, { size: st.size, mtimeMs: st.mtimeMs, info });
  return info;
}

/** A subagent of this session that is stuck on a permission prompt (they run in-process, so their shell
 *  commands are claude's children too). Only subagent transcripts written during the current busy spell count. */
export function blockedSubagent(transcript, since, now, childStarts) {
  const dir = transcript.replace(/\.jsonl$/, '') + path.sep + 'subagents';
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith('.jsonl')).map(f => path.join(dir, f)); } catch { return null; }
  const recent = files.map(f => { try { return { f, m: fs.statSync(f).mtimeMs }; } catch { return null; } })
    .filter(x => x && x.m >= since - CLOCK_SLACK_MS).sort((a, b) => b.m - a.m).slice(0, 6);
  for (const { f } of recent) {
    const p = infoFor(f, { sidechain: true }).pending;
    if (p && p.t >= since - CLOCK_SLACK_MS && (p.name === 'ExitPlanMode' || looksBlocked(p, now, childStarts))) return p;
  }
  return null;
}

/** Same process as when the session file was written? (A dead session's pid can be reused by something else.) */
export function sameProcess(d, proc) {
  if (!proc || !proc.start || !d.startedAt) return true;   // not in the table (race) or no times: trust alive()
  return proc.start <= d.startedAt + CLOCK_SLACK_MS;        // a process that started after the session did is a reused pid
}

export function claudeSessions(table, now = Date.now(), { dirs = claudeConfigDirs(), env = new Map(), home = os.homedir() } = {}) {
  const out = [];
  for (const dir of dirs) {
    let files = [];
    try { files = fs.readdirSync(path.join(dir, 'sessions')).filter(f => f.endsWith('.json')); } catch { continue; }
    for (const f of files) {
      let d; try { d = JSON.parse(fs.readFileSync(path.join(dir, 'sessions', f), 'utf8')); } catch { continue; }
      if (!d?.pid || d.entrypoint === 'sdk-cli' || !alive(d.pid) || !sameProcess(d, table.get(d.pid))) continue;
      const tr = transcriptPath(dir, d.sessionId, d.cwd);
      const info = tr ? infoFor(tr) : {};
      const raw = d.status || 'unknown';
      const childStarts = table.size ? descendants(d.pid, table).map(c => c.start) : null;
      const ctx = { childStarts, startedAt: d.startedAt || 0 };
      let state = claudeState(raw, info, now, d.statusUpdatedAt, ctx), pending = info.pending?.name || '', since = d.statusUpdatedAt || d.startedAt || 0;
      if (state === 'working' && tr && (!info.pending || LONG_RUNNING.test(info.pending.name))) {
        const sub = blockedSubagent(tr, d.statusUpdatedAt || d.startedAt || 0, now, childStarts);
        if (sub) { state = 'approval'; pending = `${sub.name} (subagent)`; since = sub.t; }
      } else if (state === 'approval' && info.pending) since = info.pending.t;
      const question = info.pending?.name === 'AskUserQuestion' && state === 'your-turn' ? info.pending.detail : '';
      const host = hostOf(d.pid, table);
      out.push({
        agent: 'claude', pid: d.pid, id: d.sessionId, name: d.name || path.basename(d.cwd || ''), cwd: d.cwd,
        kind: d.kind === 'bg' ? 'background' : (d.kind || 'interactive'), tty: table.get(d.pid)?.tty || '',
        host: host.name, hostPath: host.path,
        raw, state, since,
        startedAt: d.startedAt || 0, route: routeOf(d.pid, table, env.get(d.pid)).label, account: dir === path.join(home, '.claude') ? '' : path.basename(dir),
        reply: question || info.reply?.text || '', ask: info.ask?.text || '', tool: info.tool ? `${info.tool.name} ${info.tool.detail}`.trim() : '',
        pending: state === 'approval' || question ? pending : '',
      });
    }
  }
  return out;
}
