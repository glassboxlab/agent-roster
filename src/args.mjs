// Command-line options. Unknown options are an error, not silently ignored.

export const help = version => `agent-roster ${version} — see every coding-agent terminal at once

  agent-roster                  table of all sessions, the ones waiting on you first
  agent-roster --watch          redraw every 2s (--every <seconds> to change)
  agent-roster --notify         with --watch or --serve: desktop alert when a session starts waiting on you
  agent-roster --json           machine-readable list
  agent-roster --serve [port]   web board on http://127.0.0.1:4320 (click a card to jump to its tab)
  agent-roster --demo           made-up sessions (with any of the above), to try it out
  agent-roster focus <pid>      bring that session's tab to the front
  agent-roster --version

States: needs approval · your turn · working · parked (your turn for 45m+) · running (state not readable)
Finds Claude Code (every account dir, direct or through a proxy), Codex CLI, Gemini CLI and Antigravity CLI.`;

export function parseArgs(argv) {
  const o = { cmd: '', demo: false, notify: false, json: false, watch: false, serve: false, every: 2, port: 4320, pid: 0 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = argv[i + 1];
    if (a === '-h' || a === '--help') o.cmd ||= 'help';
    else if (a === '-v' || a === '--version') o.cmd ||= 'version';
    else if (a === '--json') o.json = true;
    else if (a === '--watch') o.watch = true;
    else if (a === '--notify') o.notify = true;
    else if (a === '--demo') o.demo = true;
    else if (a === '--serve') {
      o.serve = true;
      if (next !== undefined && !next.startsWith('-')) {
        i++;
        if (!/^\d+$/.test(next) || +next > 65535) throw new Error(`invalid port "${next}" (use a number from 0 to 65535)`);
        o.port = +next;
      }
    } else if (a === '--every') {
      if (next === undefined || !(+next >= 0.5)) throw new Error(`--every needs a number of seconds, 0.5 or more (got "${next ?? ''}")`);
      o.every = +next; i++;
    } else if (a === 'focus' && i === 0) {
      if (!/^\d+$/.test(next || '')) throw new Error('usage: agent-roster focus <pid>   (the pid is in the --json output)');
      o.cmd = 'focus'; o.pid = +next; i++;
    } else throw new Error(`unknown option "${a}" (see agent-roster --help)`);
  }
  o.cmd ||= o.serve ? 'serve' : o.watch ? 'watch' : o.json ? 'json' : 'table';
  return o;
}
