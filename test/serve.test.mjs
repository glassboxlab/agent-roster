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
