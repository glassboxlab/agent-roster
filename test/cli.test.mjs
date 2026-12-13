import test from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs } from '../src/args.mjs';
import { Watcher, message, notify } from '../src/notify.mjs';
import { focusSession, focusTab, focusTmux } from '../src/focus.mjs';
import { table, whatOf, emptyHelp } from '../src/render.mjs';
import { fit, strWidth } from '../src/util.mjs';

test('parseArgs keeps every 0.1 flag working and rejects what it does not know', () => {
  assert.equal(parseArgs([]).cmd, 'table');
  assert.equal(parseArgs(['--json']).cmd, 'json');
  assert.deepEqual([parseArgs(['--serve']).cmd, parseArgs(['--serve']).port], ['serve', 4320]);
  assert.equal(parseArgs(['--demo', '--serve', '5000']).port, 5000);
  assert.equal(parseArgs(['--serve', '--notify']).notify, true);   // the next flag is not taken for a port
  assert.equal(parseArgs(['--watch', '--every', '5']).every, 5);
  assert.deepEqual([parseArgs(['focus', '123']).cmd, parseArgs(['focus', '123']).pid], ['focus', 123]);
  assert.equal(parseArgs(['--version']).cmd, 'version');
  assert.equal(parseArgs(['-h']).cmd, 'help');
  assert.throws(() => parseArgs(['--serve', 'abc']), /invalid port/);
  assert.throws(() => parseArgs(['--every', '0']), /--every/);
  assert.throws(() => parseArgs(['focus']), /usage/);
  assert.throws(() => parseArgs(['--jsno']), /unknown option "--jsno"/);
});

test('Watcher alerts once on a move into approval or your turn, not for sessions already waiting', () => {
  const w = new Watcher(), row = (pid, state) => ({ agent: 'claude', pid, state, name: `s${pid}` });
  assert.deepEqual(w.changes([row(1, 'your-turn'), row(2, 'working')], 0), []);   // first look: no burst
  assert.deepEqual(w.changes([row(1, 'your-turn'), row(2, 'approval')], 1000).map(r => r.pid), [2]);
  assert.deepEqual(w.changes([row(1, 'your-turn'), row(2, 'approval')], 2000), []);
  // flapping working <-> approval within a minute alerts once
  w.changes([row(1, 'your-turn'), row(2, 'working')], 3000);
  assert.deepEqual(w.changes([row(1, 'your-turn'), row(2, 'approval')], 4000), []);
  w.changes([row(1, 'your-turn'), row(2, 'working')], 70_000);
  assert.deepEqual(w.changes([row(1, 'your-turn'), row(2, 'approval')], 71_000).map(r => r.pid), [2]);
  // a new session that appears already waiting is new information
  assert.deepEqual(w.changes([row(3, 'your-turn')], 72_000), []);
});

test('alert text: one session in detail, several summed up', () => {
  const a = { name: 'api', state: 'approval', pending: 'Bash' }, b = { name: 'web', state: 'your-turn', reply: 'Done.' };
  assert.deepEqual(message([a]), { title: 'api: needs approval', body: 'approve: Bash' });
  assert.equal(message([a, b]).title, '2 agent sessions need you');
  assert.match(message([a, b]).body, /api \(needs approval\), web \(your turn\)/);
});

test('notify uses osascript on macOS, notify-send on Linux, and quotes safely', () => {
  const calls = [];
  const runOk = (cmd, args) => { calls.push([cmd, args]); return true; };
  assert.equal(notify('a "quoted" title', 'line1\nline2', { platform: 'darwin', runOk }), true);
  assert.equal(calls[0][0], 'osascript');
  assert.match(calls[0][1][1], /display notification "line1 line2" with title "a \\"quoted\\" title"/);
  assert.equal(notify('t', 'b', { platform: 'linux', run: () => '/usr/bin/notify-send', runOk }), true);
  assert.deepEqual(calls[1], ['notify-send', ['--app-name=agent-roster', 't', 'b']]);
  assert.equal(notify('t', 'b', { platform: 'linux', run: () => '', runOk }), false);
  assert.equal(notify('t', 'b', { platform: 'win32', runOk }), false);
});

test('focus: only installed apps are scripted; editors open the folder; tmux selects the pane', () => {
  const scripts = [];
  const run = (cmd, args) => { if (cmd === 'osascript') { scripts.push(args[1]); return ''; } return ''; };
  // Terminal tab not found, iTerm2 not installed: iTerm2 is never asked (no "Where is iTerm2?" dialog)
  let r = focusTab('/dev/ttys004', '', { run, exists: () => false });
  assert.equal(r.ok, false);
  assert.equal(scripts.length, 1);
  assert.match(scripts[0], /application "Terminal"/);
  assert.equal(focusTab('ttys004', '', { run }).ok, false);   // malformed tty is never put into a script
  // iTerm2 host is asked directly and answers
  r = focusTab('/dev/ttys004', 'iTerm2', { run: () => 'iTerm2\n' });
  assert.deepEqual(r, { ok: true, app: 'iTerm2', tty: '/dev/ttys004' });
  // an editor brings the session's folder forward
  const opened = [];
  r = focusSession({ pid: 1, tty: 'ttys009', host: 'Cursor', hostPath: '/Applications/Cursor.app', cwd: '/work/api' }, { platform: 'darwin', runOk: (c, a) => { opened.push([c, a]); return true; } });
  assert.deepEqual(r, { ok: true, app: 'Cursor', tty: '/dev/ttys009', folder: '/work/api' });
  assert.deepEqual(opened[0], ['open', ['-a', '/Applications/Cursor.app', '/work/api']]);
  // a background session has nothing to focus
  assert.equal(focusSession({ pid: 1, tty: '' }, { run: () => '' }).ok, false);
  // tmux on Linux: the pane is selected
  const tmux = [];
  const trun = (cmd, args) => {
    tmux.push(args[0]);
    if (args[0] === 'list-panes') return '/dev/pts/3\twork\t@2\t%5\n';
    if (args[0] === 'list-clients') return '/dev/pts/1\twork\n';
    return '';
  };
  r = focusTmux('/dev/pts/3', { run: trun, platform: 'linux' });
  assert.equal(r.ok, true);
  assert.deepEqual(tmux, ['list-panes', 'select-window', 'select-pane', 'list-clients']);
  assert.equal(focusTmux('/dev/pts/9', { run: trun, platform: 'linux' }).ok, false);
});

test('table: wide characters and emoji line up, narrow terminals drop columns, escape codes never pass', () => {
  assert.equal(strWidth('⛔ ab'), 5);
  assert.equal(strWidth('数据'), 4);
  assert.equal(strWidth(fit('数据管道数据管道数据管道', 9)), 9);
  assert.equal(fit('abc', 5), 'abc  ');
  const rows = [
    { state: 'approval', agent: 'claude', name: '数据管道', route: 'direct', tty: 'ttys001', since: 0, pending: 'Edit' },
    { state: 'working', agent: 'codex', name: 'api', route: 'direct', tty: 'ttys002', since: 0, tool: 'evil \x1b[2J here' },
  ];
  const out = table(rows, { color: false, width: 120 });
  const [, l1, l2] = out.split('\n');
  assert.equal(strWidth(l1.slice(0, l1.indexOf('approve'))), strWidth(l2.slice(0, l2.indexOf('evil'))));
  assert.doesNotMatch(out, /\x1b/);
  assert.doesNotMatch(table(rows, { color: false, width: 70 }), /ttys001/);
  assert.ok(table(rows, { color: false, width: 70 }).split('\n').every(l => strWidth(l) <= 70));
});

test('whatOf says the one thing that matters in each state', () => {
  assert.equal(whatOf({ state: 'approval', pending: 'Bash' }), 'approve: Bash');
  assert.equal(whatOf({ state: 'working', tool: 'Read a.js', reply: 'x' }), 'Read a.js');
  assert.equal(whatOf({ state: 'your-turn', reply: 'Done.' }), 'Done.');
  assert.equal(whatOf({ state: 'your-turn' }), 'new session, nothing asked yet');
});

test('empty board explains where it looked and how to try the demo', () => {
  const out = emptyHelp([{ agent: 'Claude Code', path: '/h/.claude/sessions', found: true }, { agent: 'Codex CLI', path: '/h/.codex/sessions', found: false }]);
  assert.match(out, /No agent sessions running/);
  assert.match(out, /Codex CLI\s+\/h\/\.codex\/sessions\s+\(not found\)/);
  assert.match(out, /--demo --serve/);
});
