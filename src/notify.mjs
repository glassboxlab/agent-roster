// Desktop notifications when a session starts waiting on you.
import { sh, shOk } from './proc.mjs';
import { LABEL, whatOf } from './render.mjs';

const NEEDS_YOU = new Set(['approval', 'your-turn']);
const COOLDOWN_MS = 60e3;   // the same session in the same state alerts at most once a minute

/** Watches successive board snapshots and reports sessions that just moved into a state that needs you.
 *  Sessions already waiting when watching starts are not reported (no burst of alerts on launch). */
export class Watcher {
  constructor() { this.seen = new Map(); this.last = new Map(); }

  /** rows -> the rows that changed into approval / your-turn since the previous call. */
  changes(rows, now = Date.now()) {
    const out = [], live = new Set();
    for (const r of rows) {
      const key = `${r.agent}:${r.pid}`;
      live.add(key);
      const prev = this.seen.get(key);
      this.seen.set(key, r.state);
      if (prev === undefined || prev === r.state || !NEEDS_YOU.has(r.state)) continue;
      const lastAlert = this.last.get(key);
      if (lastAlert && lastAlert.state === r.state && now - lastAlert.at < COOLDOWN_MS) continue;
      this.last.set(key, { state: r.state, at: now });
      out.push(r);
    }
    for (const k of this.seen.keys()) if (!live.has(k)) { this.seen.delete(k); this.last.delete(k); }
    return out;
  }
}

/** Title and body for one alert covering every changed session. */
export function message(changed) {
  if (changed.length === 1) {
    const r = changed[0];
    return { title: `${r.name}: ${LABEL[r.state].replace(/^\S+ /, '')}`, body: whatOf(r) || r.cwd || '' };
  }
  return { title: `${changed.length} agent sessions need you`, body: changed.map(r => `${r.name} (${LABEL[r.state].replace(/^\S+ /, '')})`).join(', ') };
}

/** Show a desktop notification: macOS Notification Center, or notify-send on Linux. False if neither works. */
export function notify(title, body, { platform = process.platform, run = sh, runOk = shOk } = {}) {
  const clean = s => String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');   // AppleScript strings take no \u escapes
  const t = clean(title).slice(0, 120), b = clean(body).slice(0, 200);
  if (platform === 'darwin') return runOk('osascript', ['-e', `display notification ${JSON.stringify(b)} with title ${JSON.stringify(t)} sound name "Glass"`]);
  if (platform === 'linux' && run('sh', ['-c', 'command -v notify-send'])) return runOk('notify-send', ['--app-name=agent-roster', t, b]);
  return false;
}
