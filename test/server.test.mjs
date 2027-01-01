import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Runs the dev server in an empty temporary folder, so nothing here touches real debug files
const dir = mkdtempSync(join(tmpdir(), 'fretfree-server-'));
const PORT = 20000 + Math.floor(Math.random() * 20000);
let server;

before(async () => {
  mkdirSync(join(dir, 'www'));
  writeFileSync(join(dir, 'www', 'index.html'), 'hello');
  mkdirSync(join(dir, 'www-old'));
  writeFileSync(join(dir, 'www-old', 'secret.txt'), 'secret');
  server = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url)), String(PORT)], { cwd: dir });
  await new Promise((ok, fail) => { server.stdout.on('data', ok); server.on('error', fail); });
});
after(async () => {
  const exited = new Promise((ok) => server.on('exit', ok));
  server.kill();
  await exited;   // Windows won't delete a folder a running program is using
  rmSync(dir, { recursive: true, force: true });
});

/** Raw request, so the Host and Origin headers are exactly what a test says. */
function send({ method = 'GET', path = '/', host = `localhost:${PORT}`, origin, body }) {
  return new Promise((ok, fail) => {
    const headers = { host, ...(origin && { origin }) };
    const req = request({ host: '127.0.0.1', port: PORT, method, path, headers }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c)).on('end', () => ok({ status: res.statusCode, text }));
    });
    req.on('error', fail);
    req.end(body);
  });
}
const self = `http://localhost:${PORT}`;

test('serves the app to this computer', async () => {
  assert.deepEqual(await send({}), { status: 200, text: 'hello' });
  assert.equal((await send({ host: `127.0.0.1:${PORT}` })).status, 200);
});

test('refuses other host names (DNS rebinding)', async () => {
  assert.equal((await send({ host: 'evil.example' })).status, 403);
  assert.equal((await send({ host: `evil.example:${PORT}` })).status, 403);
});

test('never serves files outside www, and survives bad URLs', async () => {
  assert.equal((await send({ path: '/../www-old/secret.txt' })).status, 404, 'the URL parser removes a plain ..');
  assert.equal((await send({ path: '/..%2fwww-old/secret.txt' })).status, 403);
  assert.equal((await send({ path: '/%E0%A4%A' })).status, 400);
  assert.equal((await send({})).status, 200, 'still running');
});

test('only the app itself may save debug files', async () => {
  const post = (extra) => send({ method: 'POST', body: '{}', ...extra });
  assert.equal((await post({ path: '/debug-log', origin: 'https://evil.example' })).status, 403);
  assert.equal((await post({ path: '/debug-log' })).status, 403, 'no Origin');
  assert.equal(existsSync(join(dir, 'debug-log.json')), false);
  assert.equal((await post({ path: '/debug-log', origin: self })).status, 204);
  assert.equal(existsSync(join(dir, 'debug-log.json')), true);

  assert.equal((await post({ path: '/debug-audio?session=..%2F..%2Fx&rate=48000', origin: self })).status, 400);
  assert.equal((await post({ path: '/debug-audio?session=abc123&rate=48000', origin: self })).status, 204);
  assert.equal(existsSync(join(dir, 'debug-audio.raw')), true);
});
