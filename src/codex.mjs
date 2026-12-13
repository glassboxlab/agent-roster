// Codex CLI sessions: match each `codex` terminal process to its rollout in ~/.codex/sessions/YYYY/MM/DD,
// then read the rollout tail for the state and the last messages. Handles both the older event format
// (event_msg agent_message / user_message) and the newer one (item_completed AgentMessage / UserMessage).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PARKED_AFTER_MS, firstLine, json, oneLine, tailLines } from './util.mjs';

const CLOCK_SLACK_MS = 2000;
const SHELL_CALL = /^(shell|local_shell|local_shell_call|shell_command|exec_command|container\.exec)$/;   // run a command as a child process
const INSTANT_CALL = /^apply_patch$/;        // applied in-process right away once allowed
const WAIT_MS = 6000;

/** Every rollout file under root: [{file, mtimeMs}], newest first. */
export function listRollouts(root) {
  const files = [];
  const walk = (d, depth) => {
    let e = []; try { e = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const x of e) {
      const p = path.join(d, x.name);
      if (x.isDirectory() && depth < 3) walk(p, depth + 1);
      else if (x.name.endsWith('.jsonl')) { try { files.push({ file: p, mtimeMs: fs.statSync(p).mtimeMs }); } catch {} }
    }
  };
  walk(root, 0);
  return files.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

// session_meta of each rollout: written once at the top, so it is cached for good.
const META = new Map();
/** {cwd, id, created (ms), headless} from a rollout's first line. */
export function rolloutMeta(file) {
  if (META.has(file)) return META.get(file);
  const p = json(firstLine(file))?.payload || {};
  const meta = {
    cwd: p.cwd || '', id: p.id || p.session_id || '',
    created: Date.parse(p.timestamp || '') || 0,
    headless: p.source === 'exec' || /exec/.test(p.originator || ''),
    parent: p.parent_thread_id || '',   // a subagent / reviewer thread of another session
  };
  if (meta.cwd || meta.id) META.set(file, meta);
  return meta;
}

/** Pair codex processes ({pid, cwd, start}) with rollouts ([{file, mtimeMs, ...meta}], newest first).
 *  A process owns the newest rollout for its folder that it created (created after it started); failing that,
 *  one it resumed (written to since it started). A process with neither has not been sent anything yet. */
export function matchRollouts(procs, rollouts) {
  const claimed = new Set(), out = new Map();
  const byStart = [...procs].sort((a, b) => (b.start || 0) - (a.start || 0));
  const candidates = p => rollouts.filter(r => !claimed.has(r.file) && !r.headless && !r.parent && r.cwd === p.cwd);
  for (const p of byStart) {
    const mine = candidates(p).filter(r => r.created && r.created >= (p.start || 0) - CLOCK_SLACK_MS).sort((a, b) => b.created - a.created);
    for (const r of mine) claimed.add(r.file);   // everything this process created is its own, not an older process's
    if (mine[0]) out.set(p.pid, mine[0]);
  }
  for (const p of byStart) {
    if (out.has(p.pid)) continue;
    const resumed = candidates(p).find(r => r.mtimeMs >= (p.start || 0) - CLOCK_SLACK_MS);
    if (resumed) { claimed.add(resumed.file); out.set(p.pid, resumed); }
  }
  return out;
}

const textOf = content => Array.isArray(content) ? content.map(c => c?.text || '').join(' ') : typeof content === 'string' ? content : '';

/** State and last messages from rollout lines. `childStarts`: start times of the codex process's descendants,
 *  used to tell a command that is running from one waiting for approval (newer Codex does not log the request). */
export function codexState(lines, { now = Date.now(), mtimeMs = now, childStarts = null } = {}) {
  let state = 'your-turn', reply = '', ask = '';
  const open = new Map();
  for (const ln of lines) {
    const d = json(ln);
    if (!d) continue;
    const p = d.payload || {}, ty = p.type || '', t = Date.parse(d.timestamp || '') || 0;
    if (d.type === 'event_msg') {
      if (ty === 'task_started') { state = 'working'; open.clear(); }
      else if (ty === 'task_complete' || ty === 'turn_aborted') { state = 'your-turn'; open.clear(); if (p.last_agent_message) reply = oneLine(p.last_agent_message, 220); }
      else if (/approval_request$/.test(ty)) state = 'approval';
      else if (ty === 'agent_message') reply = oneLine(p.message, 220);
      else if (ty === 'user_message') { ask = oneLine(p.message, 160); reply = ''; }
      else if (ty === 'item_completed' && p.item?.type === 'AgentMessage') reply = oneLine(textOf(p.item.content), 220);
      else if (ty === 'item_completed' && p.item?.type === 'UserMessage') { ask = oneLine(textOf(p.item.content), 160); reply = ''; }
      else if (state === 'approval' && ty !== 'token_count') state = 'working';   // something happened after the request: it was answered
    } else if (d.type === 'response_item') {
      if (/_call$/.test(ty) && p.call_id) open.set(p.call_id, { name: p.name || ty, t });
      else if (/_call_output$/.test(ty)) open.delete(p.call_id);
      if (state === 'approval' && !/_call$/.test(ty)) state = 'working';
    }
  }
  let pending = '';
  if (state === 'working' && childStarts) {
    const call = [...open.values()].pop();
    const age = call ? now - call.t : 0;
    const blocked = call && age > WAIT_MS && (SHELL_CALL.test(call.name) ? !childStarts.some(s => s >= call.t - CLOCK_SLACK_MS) : INSTANT_CALL.test(call.name));
    if (blocked) { state = 'approval'; pending = call.name; }
  }
  if (state === 'your-turn' && now - mtimeMs > PARKED_AFTER_MS) state = 'parked';
  return { state, reply, ask, pending };
}

/** Rows for codex processes: [{pid, cwd, start, childStarts}] -> {state, reply, ask, since, id, pending} per pid. */
export function codexInfos(procs, { now = Date.now(), root = path.join(os.homedir(), '.codex', 'sessions') } = {}) {
  const out = new Map();
  if (!procs.length) return out;
  // A rollout not written to since the oldest process started cannot belong to any of them: skip reading it.
  const oldest = Math.min(...procs.map(p => p.start || 0)) - CLOCK_SLACK_MS;
  const rollouts = listRollouts(root).filter(r => r.mtimeMs >= oldest).slice(0, 400).map(r => ({ ...r, ...rolloutMeta(r.file) }));
  const match = matchRollouts(procs, rollouts);
  for (const p of procs) {
    const r = match.get(p.pid);
    if (!r) { out.set(p.pid, { state: now - (p.start || now) > PARKED_AFTER_MS ? 'parked' : 'your-turn', reply: '', ask: '', since: p.start || 0, id: '', pending: '' }); continue; }
    let s = codexState(tailLines(r.file, 300_000), { now, mtimeMs: r.mtimeMs, childStarts: p.childStarts }), since = r.mtimeMs;
    // Subagent threads write their own rollouts; one that is mid-turn means the session is still at work.
    if (s.state !== 'approval' && r.id) {
      for (const c of rollouts.filter(x => x.parent === r.id && now - x.mtimeMs < 10 * 60e3)) {
        const cs = codexState(tailLines(c.file, 300_000), { now, mtimeMs: c.mtimeMs, childStarts: p.childStarts });
        if (cs.state === 'approval' || (cs.state === 'working' && s.state !== 'working')) { s = { ...s, state: cs.state, pending: cs.pending && `${cs.pending} (subagent)` }; since = c.mtimeMs; }
        if (s.state === 'approval') break;
      }
    }
    out.set(p.pid, { ...s, since, id: r.id || path.basename(r.file) });
  }
  return out;
}

/** Back-compatible single lookup: the newest interactive rollout for a folder. */
export function codexInfo(cwd, now = Date.now(), root = path.join(os.homedir(), '.codex', 'sessions')) {
  return codexInfos([{ pid: 0, cwd, start: 0 }], { now, root }).get(0);
}
