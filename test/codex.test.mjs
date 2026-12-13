import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { codexInfos, codexState, matchRollouts, rolloutMeta } from '../src/codex.mjs';

const line = o => JSON.stringify(o);
const ev = (type, extra = {}) => line({ type: 'event_msg', payload: { type, ...extra } });

test('newer Codex rollouts (item_completed, task_complete.last_agent_message) give the reply and the ask', () => {
  const lines = [
    ev('task_started'),
    ev('item_completed', { item: { type: 'UserMessage', content: [{ type: 'text', text: 'add tests' }] } }),
    line({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>not the ask</environment_context>' }] } }),
    ev('item_completed', { item: { type: 'AgentMessage', content: [{ type: 'text', text: 'Added 12 tests, all pass.' }] } }),
    ev('task_complete', { last_agent_message: null }),
  ];
  const s = codexState(lines);
  assert.equal(s.state, 'your-turn');
  assert.equal(s.ask, 'add tests');
  assert.equal(s.reply, 'Added 12 tests, all pass.');
});

test('older Codex rollouts: approval request, then the command starts', () => {
  const lines = [ev('user_message', { message: 'run it' }), ev('task_started'), ev('exec_approval_request')];
  assert.equal(codexState(lines).state, 'approval');
  assert.equal(codexState([...lines, ev('token_count')]).state, 'approval');
  assert.equal(codexState([...lines, ev('exec_command_begin')]).state, 'working');
});

test('a shell call open with no child process started since is waiting for approval', () => {
  const t = Date.UTC(2026, 0, 1), now = t + 20_000;
  const call = line({ timestamp: new Date(t).toISOString(), type: 'response_item', payload: { type: 'function_call', name: 'shell', call_id: 'c1', arguments: '{}' } });
  const lines = [ev('task_started'), call];
  assert.equal(codexState(lines, { now, childStarts: [t - 60_000] }).state, 'approval');
  assert.equal(codexState(lines, { now, childStarts: [t - 60_000] }).pending, 'shell');
  assert.equal(codexState(lines, { now, childStarts: [t + 500] }).state, 'working');
  assert.equal(codexState(lines, { now }).state, 'working');   // no process info: no guess
  const done = line({ type: 'response_item', payload: { type: 'function_call_output', call_id: 'c1', output: 'ok' } });
  assert.equal(codexState([...lines, done], { now, childStarts: [] }).state, 'working');
});

test('idle long enough is parked', () => {
  const now = Date.now();
  assert.equal(codexState([ev('task_complete')], { now, mtimeMs: now - 2 * 3600e3 }).state, 'parked');
});

test('matchRollouts: each process gets its own rollout; fresh, resumed and headless cases', () => {
  const S = 1_000_000;
  const r = (file, cwd, created, mtimeMs, headless = false) => ({ file, cwd, created, mtimeMs, headless });
  const rollouts = [
    r('b', '/w', S + 5000, S + 9000),     // made by the newer process
    r('a', '/w', S + 1000, S + 8000),     // made by the older process
    r('x', '/w', S + 6000, S + 7000, true),   // a `codex exec` run in the same folder
    r('old', '/w', S - 86400e3, S - 86000e3), // yesterday's session in this folder
    r('res', '/r', S - 86400e3, S + 3000),    // an old session resumed today
  ].sort((p, q) => q.mtimeMs - p.mtimeMs);
  const m = matchRollouts([
    { pid: 1, cwd: '/w', start: S },
    { pid: 2, cwd: '/w', start: S + 4000 },
    { pid: 3, cwd: '/w', start: S + 20_000 },   // started after everything: nothing sent yet
    { pid: 4, cwd: '/r', start: S + 2000 },
  ], rollouts);
  assert.equal(m.get(1).file, 'a');
  assert.equal(m.get(2).file, 'b');
  assert.equal(m.has(3), false);
  assert.equal(m.get(4).file, 'res');
});

test('codexInfos: reads rollouts from disk; a process with no rollout yet is your turn', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'roster-codex-'));
  const day = path.join(root, '2026', '01', '01');
  fs.mkdirSync(day, { recursive: true });
  const start = Date.now() - 60_000;
  const meta = line({ type: 'session_meta', payload: { id: 'abc', cwd: '/w', timestamp: new Date(start + 1000).toISOString(), source: 'cli', base_instructions: { text: 'x'.repeat(100_000) } } });
  fs.writeFileSync(path.join(day, 'rollout-1.jsonl'), [meta, ev('task_started'), ev('agent_message', { message: 'Working on it.' })].join('\n') + '\n');
  assert.deepEqual(rolloutMeta(path.join(day, 'rollout-1.jsonl')).id, 'abc');   // a 100 KB first line is read in chunks
  const out = codexInfos([{ pid: 7, cwd: '/w', start, childStarts: [] }, { pid: 8, cwd: '/elsewhere', start }], { root });
  assert.equal(out.get(7).state, 'working');
  assert.equal(out.get(7).reply, 'Working on it.');
  assert.equal(out.get(7).id, 'abc');
  assert.equal(out.get(8).state, 'your-turn');
  assert.equal(out.get(8).id, '');
});

test('subagent threads (parent_thread_id) never stand in for the session, but keep it working', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'roster-codex-'));
  const start = Date.now() - 60_000, iso = ms => new Date(ms).toISOString();
  const meta = (id, created, parent) => line({ type: 'session_meta', payload: { id, cwd: '/w', timestamp: iso(created), source: 'cli', ...(parent ? { parent_thread_id: parent } : {}) } });
  fs.writeFileSync(path.join(root, 'main.jsonl'), [meta('main', start + 1000), ev('item_completed', { item: { type: 'AgentMessage', content: [{ type: 'text', text: 'Started a reviewer.' }] } }), ev('task_complete')].join('\n') + '\n');
  fs.writeFileSync(path.join(root, 'sub.jsonl'), [meta('sub', start + 1100, 'main'), ev('task_started'), ev('agent_message', { message: '{"risk_level":"low"}' })].join('\n') + '\n');
  const out = codexInfos([{ pid: 7, cwd: '/w', start, childStarts: [] }], { root }).get(7);
  assert.equal(out.id, 'main');
  assert.equal(out.reply, 'Started a reviewer.');
  assert.equal(out.state, 'working');
});
