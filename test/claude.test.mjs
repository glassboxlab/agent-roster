import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claudeTranscriptInfo, claudeState, claudeSessions, looksBlocked, sameProcess, transcriptPath, WAIT_MS } from '../src/claude.mjs';

const line = o => JSON.stringify(o);
const at = s => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
const T0 = Date.UTC(2026, 0, 1);
const toolUse = (s, id, name, input = {}) => line({ type: 'assistant', timestamp: at(s), message: { content: [{ type: 'tool_use', id, name, input }] } });
const prompt = (s, text) => line({ type: 'user', timestamp: at(s), message: { content: text } });

test('a Bash call with no shell started since it was made is waiting for approval', () => {
  const info = claudeTranscriptInfo([prompt(0, 'clean up'), toolUse(1, 'b1', 'Bash', { command: 'rm -rf build' })]);
  const now = T0 + 30_000;
  // shells that started long before (MCP servers, an old background job) do not count as running this command
  assert.equal(claudeState('busy', info, now, 0, { childStarts: [T0 - 600_000] }), 'approval');
  // a shell that started right after the call: the command is running
  assert.equal(claudeState('busy', info, now, 0, { childStarts: [T0 + 1000] }), 'working');
  // too early to tell
  assert.equal(claudeState('busy', info, T0 + 1000 + WAIT_MS.shell - 500, 0, { childStarts: [] }), 'working');
  // no process information at all: never guess for a shell command
  assert.equal(claudeState('busy', info, now), 'working');
});

test('instant tools block after a few seconds, MCP tools only after longer, long-running tools never', () => {
  assert.equal(looksBlocked({ name: 'Edit', t: 0 }, WAIT_MS.instant + 1), true);
  assert.equal(looksBlocked({ name: 'Edit', t: 0 }, WAIT_MS.instant - 1), false);
  assert.equal(looksBlocked({ name: 'mcp__browser__navigate', t: 0 }, 8000), false);
  assert.equal(looksBlocked({ name: 'mcp__browser__navigate', t: 0 }, WAIT_MS.other + 1), true);
  for (const name of ['Task', 'Agent', 'WebFetch', 'WebSearch']) assert.equal(looksBlocked({ name, t: 0 }, 3600e3, []), false, name);
});

test('AskUserQuestion is your turn with the question; ExitPlanMode is a plan to approve', () => {
  const q = claudeTranscriptInfo([prompt(0, 'refactor'), toolUse(1, 'q1', 'AskUserQuestion', { questions: [{ question: 'Keep the old API?' }] })]);
  assert.equal(claudeState('busy', q, T0 + 2000), 'your-turn');
  assert.equal(q.pending.detail, 'Keep the old API?');
  const plan = claudeTranscriptInfo([prompt(0, 'plan it'), toolUse(1, 'p1', 'ExitPlanMode', { plan: '1. do it' })]);
  assert.equal(claudeState('busy', plan, T0 + 2000), 'approval');
});

test('idle with a tool call still open means the permission prompt is up', () => {
  const info = claudeTranscriptInfo([prompt(0, 'go'), toolUse(1, 'e1', 'Edit', { file_path: '/a' })]);
  assert.equal(claudeState('idle', info, T0 + 2000, T0 + 1500), 'approval');
});

test('open calls from before this process started (a crash, then --resume) are ignored', () => {
  const info = claudeTranscriptInfo([prompt(0, 'go'), toolUse(1, 'e1', 'Edit')]);
  assert.equal(claudeState('idle', info, T0 + 60_000, T0 + 50_000, { startedAt: T0 + 40_000 }), 'your-turn');
});

test('a new prompt closes tool calls left open before it', () => {
  const info = claudeTranscriptInfo([prompt(0, 'go'), toolUse(1, 'e1', 'Edit'), prompt(5, 'never mind, do this instead')]);
  assert.equal(info.pending, null);
  assert.equal(info.ask.text, 'never mind, do this instead');
  // and an interrupt marker is not taken for the user's question
  const info2 = claudeTranscriptInfo([prompt(0, 'go'), line({ type: 'user', timestamp: at(2), message: { content: [{ type: 'text', text: '[Request interrupted by user]' }] } })]);
  assert.equal(info2.ask.text, 'go');
});

test('transcript text with escape sequences is made safe for the terminal', () => {
  const info = claudeTranscriptInfo([line({ type: 'assistant', timestamp: at(1), message: { content: [{ type: 'text', text: 'done \u001b[2J\u001b]0;pwned\u0007 ok' }] } })]);
  assert.doesNotMatch(info.reply.text, /\u001b|\u0007/);
});

test('a session file whose pid now belongs to a newer process is skipped', () => {
  assert.equal(sameProcess({ startedAt: 1_000_000 }, { start: 999_000 }), true);
  assert.equal(sameProcess({ startedAt: 1_000_000 }, { start: 1_500_000 }), false);
  assert.equal(sameProcess({ startedAt: 1_000_000 }, undefined), true);
});

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'roster-claude-'));
  fs.mkdirSync(path.join(dir, 'sessions'));
  return dir;
}
const iso = ms => new Date(ms).toISOString();

test('claudeSessions: end to end from a config dir, a transcript and the process table', () => {
  const dir = fixture(), pid = process.pid, now = Date.now(), id = 'sess-1';
  fs.writeFileSync(path.join(dir, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId: id, cwd: '/work/api', startedAt: now - 60_000, status: 'busy', statusUpdatedAt: now - 20_000, kind: 'interactive', name: 'api work' }));
  const proj = path.join(dir, 'projects', '-work-api');
  fs.mkdirSync(proj, { recursive: true });
  fs.writeFileSync(path.join(proj, `${id}.jsonl`), [
    line({ type: 'user', timestamp: iso(now - 20_000), message: { content: 'deploy it' } }),
    line({ type: 'assistant', timestamp: iso(now - 15_000), message: { content: [{ type: 'text', text: 'Deploying.' }, { type: 'tool_use', id: 'b', name: 'Bash', input: { command: './deploy.sh', description: 'Run the deploy script' } }] } }),
  ].join('\n') + '\n');
  const table = new Map([
    [pid, { ppid: 1, start: now - 61_000, tty: 'ttys009', args: 'claude' }],
    [pid + 100000, { ppid: pid, start: now - 60_000, tty: 'ttys009', args: 'node mcp-server.js' }],
  ]);
  let [row] = claudeSessions(table, now, { dirs: [dir], env: new Map([[pid, 'claude ANTHROPIC_BASE_URL=https://api.example.com']]) });
  assert.equal(row.state, 'approval');
  assert.equal(row.pending, 'Bash');
  assert.equal(row.name, 'api work');
  assert.equal(row.tty, 'ttys009');
  assert.equal(row.route, 'example.com');
  assert.equal(row.account, path.basename(dir));
  assert.equal(row.reply, 'Deploying.');
  // the deploy script starts: working again
  table.set(pid + 200000, { ppid: pid, start: now - 14_000, tty: 'ttys009', args: '/bin/zsh -c ./deploy.sh' });
  [row] = claudeSessions(table, now, { dirs: [dir], env: new Map([[pid, '']]) });
  assert.equal(row.state, 'working');
  assert.equal(row.pending, '');
  assert.equal(row.tool, 'Bash Run the deploy script');
});

test('claudeSessions: a subagent stuck on a prompt makes the session need approval', () => {
  const dir = fixture(), pid = process.pid, now = Date.now(), id = 'sess-2';
  fs.writeFileSync(path.join(dir, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId: id, cwd: '/w', startedAt: now - 60_000, status: 'busy', statusUpdatedAt: now - 30_000 }));
  const proj = path.join(dir, 'projects', '-w');
  fs.mkdirSync(path.join(proj, id, 'subagents'), { recursive: true });
  fs.writeFileSync(path.join(proj, `${id}.jsonl`), [
    line({ type: 'user', timestamp: iso(now - 30_000), message: { content: 'audit the repo' } }),
    line({ type: 'assistant', timestamp: iso(now - 29_000), message: { content: [{ type: 'tool_use', id: 'a', name: 'Agent', input: { description: 'Audit' } }] } }),
  ].join('\n') + '\n');
  fs.writeFileSync(path.join(proj, id, 'subagents', 'agent-x.jsonl'), [
    line({ type: 'user', isSidechain: true, timestamp: iso(now - 28_000), message: { content: 'Audit' } }),
    line({ type: 'assistant', isSidechain: true, timestamp: iso(now - 20_000), message: { content: [{ type: 'tool_use', id: 'w', name: 'Write', input: { file_path: '/w/report' } }] } }),
  ].join('\n') + '\n');
  const table = new Map([[pid, { ppid: 1, start: now - 61_000, tty: 'ttys003', args: 'claude' }]]);
  const [row] = claudeSessions(table, now, { dirs: [dir], env: new Map([[pid, '']]) });
  assert.equal(row.state, 'approval');
  assert.equal(row.pending, 'Write (subagent)');
});

test('transcriptPath falls back to searching project folders', () => {
  const dir = fixture();
  fs.mkdirSync(path.join(dir, 'projects', 'shortened-name'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'projects', 'shortened-name', 'abc.jsonl'), '');
  assert.equal(transcriptPath(dir, 'abc', '/a/very/long/path'), path.join(dir, 'projects', 'shortened-name', 'abc.jsonl'));
  assert.equal(transcriptPath(dir, 'missing', '/x'), '');
});
