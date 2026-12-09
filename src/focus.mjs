// Bring the terminal tab that runs a session to the front (macOS: Terminal.app and iTerm2, matched by tty).
import { execFileSync } from 'node:child_process';

const sh = (cmd, args) => { try { return execFileSync(cmd, args, { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return ''; } };

export function ttyOf(pid) {
  const t = sh('ps', ['-o', 'tty=', '-p', String(pid)]);
  return t && t !== '??' ? '/dev/' + t.replace(/^\/dev\//, '') : '';
}

/** Focus a session: its exact Terminal/iTerm2 tab, else the editor window that has its folder (Cursor, VS Code, ...). */
export function focusSession(row) {
  const r = focusTerminal(row.pid);
  if (r.ok || process.platform !== 'darwin') return r;
  if (row.hostPath && row.hostPath.endsWith('.app') && !/Terminal|iTerm/.test(row.host)) {
    try { execFileSync('open', ['-a', row.hostPath, ...(row.cwd ? [row.cwd] : [])], { timeout: 5000 }); return { ok: true, app: row.host, tty: r.tty, folder: row.cwd }; } catch {}
  }
  return r;
}

export function focusTerminal(pid) {
  if (process.platform !== 'darwin') return { ok: false, why: 'focus works on macOS only' };
  const tty = ttyOf(pid);
  if (!/^\/dev\/ttys?\d+$/.test(tty)) return { ok: false, why: 'session has no terminal (background agent)' };
  const terminal = `tell application "System Events" to set running to (exists process "Terminal")
if running then
  tell application "Terminal"
    repeat with w in windows
      repeat with t in tabs of w
        if tty of t is "${tty}" then
          set selected of t to true
          set index of w to 1
          activate
          return "Terminal"
        end if
      end repeat
    end repeat
  end tell
end if
return ""`;
  const iterm = `tell application "System Events" to set running to (exists process "iTerm2")
if running then
  tell application "iTerm2"
    repeat with w in windows
      repeat with t in tabs of w
        repeat with s in sessions of t
          if tty of s is "${tty}" then
            select w
            select t
            select s
            activate
            return "iTerm2"
          end if
        end repeat
      end repeat
    end repeat
  end tell
end if
return ""`;
  for (const script of [terminal, iterm]) {
    const app = sh('osascript', ['-e', script]);
    if (app) return { ok: true, app, tty };
  }
  return { ok: false, why: `no Terminal.app or iTerm2 tab owns ${tty}`, tty };
}

export function notify(title, body) {
  if (process.platform !== 'darwin') return;
  const q = s => JSON.stringify(String(s).slice(0, 200));
  sh('osascript', ['-e', `display notification ${q(body)} with title ${q(title)} sound name "Glass"`]);
}
