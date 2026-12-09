import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claudeTranscriptInfo, claudeState, codexInfo, routeOf, hostOf, cliProcs } from '../src/collect.mjs';
import { table } from '../src/render.mjs';

const T = iso => new Date(iso).toISOString();
const line = o => JSON.stringify(o);

test('Claude transcript: open tool call while busy for a while reads as needs approval', () => {
  const lines = [
    line({ type: 'user', timestamp: T('2026-01-01T00:00:00Z'), message: { content: 'fix the bug' } }),
    line({ type: 'assistant', timestamp: T('2026-01-01T00:00:01Z'), message: { content: [{ type: 'text', text: 'Editing now.' }, { type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: '/a.js' } }] } }),
  ];
  const info = claudeTranscriptInfo(lines);
  assert.equal(info.ask.text, 'fix the bug');
  assert.equal(info.pending.name, 'Edit');
  assert.equal(claudeState('busy', info, Date.parse('2026-01-01T00:00:30Z')), 'approval');
  assert.equal(claudeState('busy', info, Date.parse('2026-01-01T00:00:03Z')), 'working');
  // long Bash commands are not mistaken for permission prompts
  const bash = { pending: { name: 'Bash', t: 0 } };
  assert.equal(claudeState('busy', bash, 60_000), 'working');
});

test('Claude transcript: answered tool call is closed; idle is your turn, then parked', () => {
  const lines = [
    line({ type: 'assistant', timestamp: T('2026-01-01T00:00:01Z'), message: { content: [{ type: 'tool_use', id: 't1', name: 'Edit', input: {} }] } }),
    line({ type: 'user', timestamp: T('2026-01-01T00:00:02Z'), message: { content: [{ type: 'tool_result', tool_use_id: 't1' }] } }),
    line({ type: 'assistant', timestamp: T('2026-01-01T00:00:03Z'), message: { content: [{ type: 'text', text: 'Done. Want me to push?' }] } }),
  ];
  lines.push(line({ type: 'user', isCompactSummary: true, timestamp: T('2026-01-01T00:00:04Z'), message: { content: 'This session is being continued from a previous conversation that ran out of context.' } }));
  const info = claudeTranscriptInfo(lines);
  assert.equal(info.ask, null);   // the compaction summary is not the user's last message
  assert.equal(info.pending, null);
  assert.equal(info.reply.text, 'Done. Want me to push?');
  assert.equal(claudeState('idle', info, 10_000, 5_000), 'your-turn');
  assert.equal(claudeState('idle', info, 60 * 60e3, 0 + 1), 'parked');
  assert.equal(claudeState('waiting_for_permission', info), 'approval');
});

test('Codex rollout: task_started without task_complete is working; approval request wins', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'roster-'));
  const f = path.join(dir, 'rollout-x.jsonl');
  const ev = type => line({ type: 'event_msg', payload: { type } });
  fs.writeFileSync(f, [line({ type: 'session_meta', payload: { cwd: '/w', id: 'abc' } }), line({ type: 'event_msg', payload: { type: 'user_message', message: 'add tests' } }), ev('task_started')].join('\n') + '\n');
  assert.equal(codexInfo('/w', Date.now(), dir).state, 'working');
  fs.appendFileSync(f, ev('exec_approval_request') + '\n');
  assert.equal(codexInfo('/w', Date.now(), dir).state, 'approval');
  fs.appendFileSync(f, line({ type: 'event_msg', payload: { type: 'agent_message', message: 'All green.' } }) + '\n' + ev('task_complete') + '\n');
  const c = codexInfo('/w', Date.now(), dir);
  assert.equal(c.state, 'your-turn');
  assert.equal(c.reply, 'All green.');
  assert.equal(codexInfo('/elsewhere', Date.now(), dir).id, '');
});

test('route and host come from the process tree', () => {
  const table = new Map([
    [10, { ppid: 9, tty: 'ttys001', args: '/Users/x/.local/bin/claude' }],
    [9, { ppid: 8, tty: 'ttys001', args: '/Library/Frameworks/Python.framework/Versions/3.13/Resources/Python.app/Contents/MacOS/Python /Users/x/.local/bin/headroom wrap claude' }],
    [8, { ppid: 7, tty: 'ttys001', args: '-zsh' }],
    [7, { ppid: 1, tty: '', args: '/Applications/Cursor.app/Contents/MacOS/Cursor' }],
    [20, { ppid: 7, tty: 'ttys002', args: 'codex' }],
    [21, { ppid: 20, tty: 'ttys002', args: 'codex' }],
    [22, { ppid: 7, tty: 'ttys003', args: 'codex exec run tests' }],
  ]);
  assert.equal(routeOf(10, table, 'claude ANTHROPIC_BASE_URL=http://127.0.0.1:8787 X=1').label, 'Headroom :8787');
  assert.equal(routeOf(10, table, 'claude ANTHROPIC_BASE_URL=https://api.example.com').label, 'example.com');
  assert.equal(routeOf(10, table, 'claude ANTHROPIC_BASE_URL=not-a-url').label, 'custom URL');   // a bad env value must not crash the whole board
  assert.equal(hostOf(10, table).name, 'Cursor');
  assert.deepEqual(cliProcs(table, ['codex']).map(p => p.pid), [20]);   // child process and headless `exec` left out
});

test('table puts a header and one line per session', () => {
  const out = table([{ state: 'your-turn', agent: 'claude', name: 'api', route: 'direct', tty: 'ttys001', since: 0, reply: 'Done.' }], { color: false, width: 120 });
  assert.match(out, /1 agent sessions · 1 waiting on you/);
  assert.match(out, /your turn\s+Claude\s+api/);
});
