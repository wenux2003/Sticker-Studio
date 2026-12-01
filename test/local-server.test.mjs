import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { listenLocal } from '../local-server.mjs';

test('startup recovers from a Windows-blocked port using an available loopback port', async () => {
  const server = new EventEmitter(); const ports = [];
  server.listen = (port, host) => {
    ports.push(port); assert.equal(host, '127.0.0.1');
    queueMicrotask(() => port === 3210 ? server.emit('error', { code: 'EACCES' }) : server.emit('listening'));
  };
  server.address = () => ({ port: 51234 });
  assert.equal(await listenLocal(server), 'http://127.0.0.1:51234');
  assert.deepEqual(ports, [3210, 0]);
});

test('an occupied port does not start a duplicate WhatsApp session on another port', async () => {
  const server = new EventEmitter(); let attempts = 0;
  server.listen = () => { attempts++; queueMicrotask(() => server.emit('error', { code: 'EADDRINUSE' })); };
  await assert.rejects(listenLocal(server), (error) => error.code === 'EADDRINUSE');
  assert.equal(attempts, 1);
});
