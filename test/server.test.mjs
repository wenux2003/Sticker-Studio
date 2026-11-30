import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createServer } from '../server.mjs';

test('local API blocks foreign origins and ungated session changes', async (t) => {
  let connects = 0;
  const gateway = { state: { status: 'disconnected', qr: null }, async connect() { connects++; }, async reset() {} };
  const server = createServer(gateway);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(base)).status, 200);
  assert.equal((await fetch(base + '/api/status')).status, 200);
  const foreignHostStatus = await new Promise((resolve, reject) => {
    http.get(base + '/api/status', { headers: { Host: 'attacker.example' } }, (response) => { response.resume(); resolve(response.statusCode); }).on('error', reject);
  });
  assert.equal(foreignHostStatus, 403);
  assert.equal((await fetch(base + '/api/connect', { method: 'POST' })).status, 403);
  assert.equal((await fetch(base + '/api/connect', { method: 'POST', headers: { Origin: 'https://attacker.example', 'X-Sticker-Studio': '1' } })).status, 403);
  assert.equal(connects, 0);
  assert.equal((await fetch(base + '/api/connect', { method: 'POST', headers: { 'X-Sticker-Studio': '1' } })).status, 200);
  assert.equal(connects, 1);
});
