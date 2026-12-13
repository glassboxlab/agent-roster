// Bring the terminal that runs a session to the front.
//   Terminal.app, iTerm2  the exact tab, matched by tty (AppleScript)
//   tmux                  the pane is selected, then the Terminal/iTerm2 tab its client runs in
//   Cursor, VS Code, ...  the editor window for the session's folder
//   other terminal apps   the app itself (Ghostty, Warp, kitty, ... cannot select a tab by tty from outside)
import fs from 'node:fs';
import { hostOf, processTable, sh, shOk } from './proc.mjs';
export { notify } from './notify.mjs';   // its old home; kept for scripts that import it from here

const EDITORS = /^(Cursor|VS Code|VS Code Insiders|Windsurf|VSCodium|Zed|Trae|Kiro|Positron)$/;
const MAC_TTY = /^\/dev\/ttys?\d+$/;

export function ttyOf(pid, run = sh) {
  const t = run('ps', ['-o', 'tty=', '-p', String(pid)]).trim();
  return t && t !== '??' && t !== '?' ? '/dev/' + t.replace(/^\/dev\//, '') : '';
}

export const terminalScript = tty => `if application "Terminal" is running then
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

export const itermScript = tty => `if application "iTerm2" is running then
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

/** Select the Terminal.app or iTerm2 tab that owns a tty. `host` narrows which app is asked (an app that is
 *  not installed is never scripted, so macOS never asks "Where is iTerm2?"). */
export function focusTab(tty, host = '', { run = sh, exists = fs.existsSync } = {}) {
  if (!MAC_TTY.test(tty)) return { ok: false, why: `not a terminal device: ${tty || 'none'}` };
  const apps = [];
  if (host === 'Terminal' || !host) apps.push(['Terminal', terminalScript]);
  if (host === 'iTerm2' || (!host && (exists('/Applications/iTerm.app') || exists(`${process.env.HOME}/Applications/iTerm.app`)))) apps.push(['iTerm2', itermScript]);
  for (const [, script] of apps) {
    const app = run('osascript', ['-e', script(tty)]).trim();
    if (app) return { ok: true, app, tty };
  }
  return { ok: false, why: `no ${apps.map(a => a[0]).join(' or ') || 'Terminal.app or iTerm2'} tab owns ${tty}`, tty };
}

/** Select the tmux pane on `tty`, switch an attached client to it, then bring that client's terminal tab forward. */
export function focusTmux(tty, { run = sh, runOk = shOk, table = null, exists = fs.existsSync, platform = process.platform } = {}) {
  const panes = run('tmux', ['list-panes', '-a', '-F', '#{pane_tty}\t#{session_name}\t#{window_id}\t#{pane_id}']);
  const pane = panes.split('\n').map(l => l.split('\t')).find(p => p[0] === tty);
  if (!pane) return { ok: false, why: panes ? `no tmux pane owns ${tty}` : 'tmux is not answering (is the server running?)', tty };
  const [, session, windowId, paneId] = pane;
  run('tmux', ['select-window', '-t', windowId]);
  run('tmux', ['select-pane', '-t', paneId]);
  const clients = run('tmux', ['list-clients', '-F', '#{client_tty}\t#{client_session}']).split('\n').filter(Boolean).map(l => l.split('\t'));
  const client = clients.find(c => c[1] === session) || clients[0];
  if (!client) return { ok: false, why: `selected the pane, but tmux session "${session}" is not attached to any terminal`, tty };
  if (client[1] !== session) run('tmux', ['switch-client', '-c', client[0], '-t', session]);
  if (platform !== 'darwin') return { ok: true, app: 'tmux', tty, note: `Selected tmux pane ${paneId}` };
  // The client is a `tmux attach` process on its own tty, inside some terminal app.
  table ??= processTable();
  const clientPid = [...table].find(([, e]) => e.tty && '/dev/' + e.tty === client[0])?.[0];
  const host = clientPid ? hostOf(clientPid, table) : { name: '', path: '' };
  const tab = focusApp({ tty: client[0], host: host.name, hostPath: host.path }, { run, runOk, exists });
  return tab.ok ? { ...tab, app: `tmux in ${tab.app}`, tty } : { ok: true, app: 'tmux', tty, note: `Selected tmux pane ${paneId} (${tab.why})` };
}

/** Bring forward the app hosting a tty: the exact tab where scripting allows, else the window or the app. */
function focusApp(row, { run, runOk, exists, cwd = '' }) {
  const host = row.host || '';
  if (!host || host === 'Terminal' || host === 'iTerm2') return focusTab(row.tty, host, { run, exists });
  if (!row.hostPath || !row.hostPath.endsWith('.app')) return { ok: false, why: `cannot bring ${host} to the front`, tty: row.tty };
  const folder = EDITORS.test(host) && cwd ? cwd : '';
  if (!runOk('open', ['-a', row.hostPath, ...(folder ? [folder] : [])])) return { ok: false, why: `could not open ${host}`, tty: row.tty };
  return folder ? { ok: true, app: host, tty: row.tty, folder } : { ok: true, app: host, tty: row.tty, note: `Brought ${host} to the front (it cannot select a tab from outside)` };
}

/** Focus a session row ({pid, tty?, host?, hostPath?, cwd?}). Returns {ok, app, tty, folder?, note?} or {ok: false, why}. */
export function focusSession(row, { run = sh, runOk = shOk, platform = process.platform, table = null, exists = fs.existsSync } = {}) {
  const tty = row.tty ? '/dev/' + String(row.tty).replace(/^\/dev\//, '') : ttyOf(row.pid, run);
  if (!tty) return { ok: false, why: 'this session has no terminal (background agent)' };
  if (row.host === 'tmux') return focusTmux(tty, { run, runOk, table, exists, platform });
  if (platform !== 'darwin') return { ok: false, why: 'jumping to a tab works on macOS, and in tmux anywhere' };
  return focusApp({ ...row, tty }, { run, runOk, exists, cwd: row.cwd });
}

/** Kept for scripts that imported it: focus by pid alone. */
export function focusTerminal(pid) {
  if (process.platform !== 'darwin') return { ok: false, why: 'focus works on macOS only' };
  return focusTab(ttyOf(pid), '');
}
