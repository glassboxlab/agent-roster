import test from 'node:test';
import assert from 'node:assert/strict';
import { binOf, cliProcs, descendants, hostOf, parsePs, routeOf } from '../src/proc.mjs';

test('parsePs reads pid, parent, start time, tty and the full command line', () => {
  const t = parsePs([
    '  501     1 Sat Dec 12 07:24:47 2026     ttys001  /usr/local/bin/claude --settings {"env":{"A":"b c"}}',
    '  502   501 Sun Dec  6 16:15:09 2026     ??       /bin/zsh -c sleep 5',
    'garbage line',
  ].join('\n'));
  assert.equal(t.size, 2);
  assert.equal(t.get(501).ppid, 1);
  assert.equal(t.get(501).tty, 'ttys001');
  assert.equal(t.get(501).args, '/usr/local/bin/claude --settings {"env":{"A":"b c"}}');
  assert.equal(t.get(502).start, new Date(2026, 11, 6, 16, 15, 9).getTime());
  assert.equal(t.get(502).tty, '');
});

test('descendants walks the whole subtree', () => {
  const t = new Map([[1, { ppid: 0 }], [2, { ppid: 1 }], [3, { ppid: 2 }], [4, { ppid: 1 }], [5, { ppid: 9 }]]);
  assert.deepEqual(descendants(1, t).map(p => p.pid).sort(), [2, 3, 4]);
});

test('hostOf names the app the way people know it', () => {
  const t = new Map([
    [10, { ppid: 9, args: 'claude' }], [9, { ppid: 8, args: '-zsh' }],
    [8, { ppid: 1, args: '/Applications/iTerm.app/Contents/MacOS/iTerm2 --server login -fp me' }],
    [20, { ppid: 19, args: 'codex' }], [19, { ppid: 18, args: '-zsh' }],
    [18, { ppid: 1, args: '/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper (Plugin).app/Contents/MacOS/Code Helper (Plugin) --type=utility' }],
    [30, { ppid: 29, args: 'claude' }], [29, { ppid: 1, args: 'tmux new -s work' }],
  ]);
  assert.deepEqual(hostOf(10, t), { name: 'iTerm2', path: '/Applications/iTerm.app' });
  assert.deepEqual(hostOf(20, t), { name: 'VS Code', path: '/Applications/Visual Studio Code.app' });
  assert.equal(hostOf(30, t).name, 'tmux');
});

test('binOf and cliProcs: npm launchers, relaunches, headless runs and flags that look like subcommands', () => {
  assert.equal(binOf('node /usr/local/lib/node_modules/@openai/codex/bin/codex.js', ['codex']), 'codex');
  assert.equal(binOf('node --max-old-space-size=8192 /opt/homebrew/bin/gemini', ['gemini']), 'gemini');
  assert.equal(binOf('/usr/bin/python3 codex', ['codex']), '');
  const table = new Map([
    [10, { ppid: 1, tty: 'ttys001', args: 'node /usr/local/bin/codex' }],
    [11, { ppid: 10, tty: 'ttys001', args: '/usr/local/lib/node_modules/@openai/codex/vendor/aarch64-apple-darwin/codex/codex' }],
    [20, { ppid: 1, tty: 'ttys002', args: 'node /opt/homebrew/bin/gemini' }],
    [21, { ppid: 20, tty: 'ttys002', args: 'node --max-old-space-size=8192 /opt/homebrew/bin/gemini' }],
    [30, { ppid: 1, tty: 'ttys003', args: 'codex exec run the tests' }],
    [31, { ppid: 1, tty: 'ttys004', args: 'codex -p work' }],
    [32, { ppid: 1, tty: 'ttys005', args: 'claude -p summarize this' }],
    [33, { ppid: 1, tty: '', args: 'codex app-server' }],
    [34, { ppid: 1, tty: 'ttys006', args: 'codex "explain the usage of exec"' }],
  ]);
  assert.deepEqual(cliProcs(table, ['codex', 'gemini', 'claude']).map(p => p.pid).sort((a, b) => a - b), [10, 20, 31, 34]);
});

test('routeOf: env var, --settings JSON, Headroom wrapper, remote gateway', () => {
  const t = new Map([[10, { ppid: 9, args: 'claude' }], [9, { ppid: 1, args: 'Python /x/headroom wrap claude' }], [20, { ppid: 1, args: 'claude' }]]);
  assert.equal(routeOf(10, t, 'claude ANTHROPIC_BASE_URL=http://127.0.0.1:8787').label, 'Headroom :8787');
  assert.equal(routeOf(10, t, '').label, 'Headroom');
  assert.equal(routeOf(20, t, 'claude --settings {"env":{"ANTHROPIC_BASE_URL":"https://gw.example.com/v1"}}').label, 'gw.example.com');
  assert.equal(routeOf(20, t, 'codex OPENAI_BASE_URL=https://api.example.org', 'OPENAI_BASE_URL').label, 'example.org');
  assert.equal(routeOf(20, t, 'claude').label, 'direct');
});
