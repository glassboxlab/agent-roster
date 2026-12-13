import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/agent-roster.mjs', import.meta.url));
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
const get = (port, host) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: '/api/sessions', headers: { host } }, res => { res.resume(); resolve(res.statusCode); }).on('error', reject);
});

test('--demo --serve answers localhost and refuses other Host headers (DNS rebinding)', async () => {
  const port = await freePort();
  const child = spawn(process.execPath, [BIN, '--demo', '--serve', String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await new Promise((r, j) => { child.stdout.once('data', r); child.once('exit', j); });
    assert.equal(await get(port, `127.0.0.1:${port}`), 200);
    assert.equal(await get(port, `localhost:${port}`), 200);
    assert.equal(await get(port, `evil.example:${port}`), 403);
  } finally { child.kill(); }
});

test('--serve reports a busy port or a bad port without a stack trace', async () => {
  const blocker = net.createServer();
  await new Promise(r => blocker.listen(0, '127.0.0.1', r));
  try {
    const busy = spawnSync(process.execPath, [BIN, '--demo', '--serve', String(blocker.address().port)], { encoding: 'utf8', timeout: 10000 });
    assert.equal(busy.status, 1);
    assert.match(busy.stderr, /already in use/);
  } finally { blocker.close(); }
  const bad = spawnSync(process.execPath, [BIN, '--demo', '--serve', 'abc'], { encoding: 'utf8', timeout: 10000 });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /invalid port/);
});

const post = (port, pid, headers = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port, method: 'POST', path: `/api/focus?pid=${pid}`, headers: { host: `127.0.0.1:${port}`, ...headers } }, res => {
    let b = ''; res.on('data', d => (b += d)); res.on('end', () => resolve({ status: res.statusCode, body: b }));
  });
  req.on('error', reject); req.end();
});

test('/api/focus needs the custom header and a session that exists', async () => {
  const port = await freePort();
  const child = spawn(process.execPath, [BIN, '--demo', '--serve', String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    await new Promise((r, j) => { child.stdout.once('data', r); child.once('exit', j); });
    assert.equal((await post(port, 41001)).status, 404);                       // no x-roster header: a plain form post from another site
    assert.equal(JSON.parse((await post(port, 41001, { 'x-roster': '1' })).body).ok, true);
    const gone = await post(port, 999999, { 'x-roster': '1' });
    assert.equal(gone.status, 404);
    assert.match(JSON.parse(gone.body).why, /no longer running/);
  } finally { child.kill(); }
});

test('unknown options and bad arguments fail with a message, not a stack trace', () => {
  for (const args of [['--jsno'], ['focus'], ['--every', 'x']]) {
    const r = spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', timeout: 10000 });
    assert.equal(r.status, 1, args.join(' '));
    assert.match(r.stderr, /^agent-roster: /);
    assert.doesNotMatch(r.stderr, /\n\s+at /);
  }
  const v = spawnSync(process.execPath, [BIN, '--version'], { encoding: 'utf8' });
  assert.match(v.stdout, /^\d+\.\d+\.\d+/);
});
