// Antigravity CLI sessions: the brain/<id> folder the process holds open -> state and last reply from its transcript.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sh } from './proc.mjs';
import { PARKED_AFTER_MS, json, oneLine, tailLines } from './util.mjs';

/** State from transcript lines and how long ago the file was written. */
export function agyState(lines, mtimeMs, now = Date.now()) {
  let last = null, reply = '', ask = '';
  for (const ln of lines) {
    const d = json(ln);
    if (!d || d.type === 'SYSTEM_MESSAGE' || d.type === 'CHECKPOINT') continue;
    last = d;
    if (d.type === 'PLANNER_RESPONSE' && d.content) reply = oneLine(d.content, 220);
    if (d.type === 'USER_INPUT') { ask = oneLine(String(d.content || '').replace(/<ADDITIONAL_METADATA>[\s\S]*/, ''), 160); reply = ''; }
  }
  const quiet = now - mtimeMs;
  let state = 'working';
  if (last && last.type === 'PLANNER_RESPONSE' && last.status !== 'RUNNING' && quiet > 3000) state = 'your-turn';
  else if (last && /ERROR|CANCELED/.test(last.status || '') && quiet > 3000) state = 'your-turn';
  else if (!last || quiet > 10 * 60e3) state = 'your-turn';   // nothing written for 10 min: not working any more
  if (state === 'your-turn' && quiet > PARKED_AFTER_MS) state = 'parked';
  return { state, reply, ask };
}

export function agyInfo(pid, now = Date.now(), home = os.homedir()) {
  const id = (sh('lsof', ['-p', String(pid), '-Fn']).match(/antigravity-cli\/brain\/([0-9a-f-]{36})/) || [])[1];
  const f = id && path.join(home, '.gemini', 'antigravity-cli', 'brain', id, '.system_generated', 'logs', 'transcript.jsonl');
  let mtimeMs = 0;
  try { mtimeMs = fs.statSync(f).mtimeMs; } catch { return { state: 'unknown', reply: '', ask: '', since: 0, id: '' }; }
  return { ...agyState(tailLines(f, 300_000), mtimeMs, now), since: mtimeMs, id };
}
