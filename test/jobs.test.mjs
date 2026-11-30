import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SendQueue } from '../jobs.mjs';
import { WhatsAppConnection } from '../whatsapp.mjs';

test('send queue prevents parallel batches and preserves linked-account destination', async () => {
  let finish;
  const delivered = [];
  const gateway = { state: { status: 'connected', number: '12345' }, sendStickerToSelf: async (buffer, account) => delivered.push(account) };
  const telegram = { sticker: () => ({ fileId: 'file', kind: 'static' }), download: () => new Promise((resolve) => { finish = resolve; }) };
  const queue = new SendQueue(telegram, gateway, async (source) => source, async () => {});
  const job = queue.start('pack', ['one']);
  assert.throws(() => queue.start('pack', ['two']), /already sending/);
  finish(Buffer.from('webp'));
  while (job.status === 'running') await new Promise((resolve) => setImmediate(resolve));
  assert.equal(job.sent, 1);
  assert.deepEqual(delivered, ['12345']);
  assert.throws(() => queue.start('pack', ['one', 'one']), /different stickers/);
});

test('WhatsApp delivery verifies the actual socket account before sending', async () => {
  const gateway = new WhatsAppConnection();
  let destination, content, options;
  gateway.socket = { user: { id: '12345:2@s.whatsapp.net' }, sendMessage: async (jid, message, opts) => { destination = jid; content = message; options = opts; } };
  gateway.state = { status: 'connected', number: '12345' };
  await gateway.sendStickerToSelf(Buffer.from('webp'), '12345', true);
  assert.equal(destination, '12345@s.whatsapp.net');
  assert.equal(content.isAnimated, true);
  assert.equal(content.width, 512);
  assert.equal(options.mediaUploadTimeoutMs, 15000);
  gateway.socket.user.id = '98765:2@s.whatsapp.net';
  await assert.rejects(gateway.sendStickerToSelf(Buffer.from('webp'), '12345'), /verify/);
});

test('an uncertain send failure stops the batch instead of attempting the next sticker', async () => {
  let attempts = 0;
  const gateway = { state: { status: 'connected', number: '12345' }, sendStickerToSelf: async () => { attempts++; throw new Error('private upload URL'); } };
  const telegram = { sticker: (pack, id) => ({ id, kind: 'video', fileId: 'source' }), download: async () => Buffer.from('source') };
  const queue = new SendQueue(telegram, gateway, async (source) => source, async () => {});
  const job = queue.start('pack', ['one', 'two']);
  while (job.status === 'running') await new Promise((resolve) => setImmediate(resolve));
  assert.equal(job.status, 'failed'); assert.equal(attempts, 1); assert.equal(job.processed, 1);
  assert.equal(job.errors[0].stage, 'send'); assert.doesNotMatch(JSON.stringify(job), /private upload URL/);
  assert.deepEqual(Object.keys(job.results[0].timings), ['download', 'convert', 'send']);
  assert.ok(job.finishedAt >= job.startedAt);
});

test('send deadline closes the old socket and prevents a hung send from blocking the queue', async () => {
  const gateway = new WhatsAppConnection({ sendTimeoutMs: 20 });
  let closed = false;
  gateway.state = { status: 'connected', number: '12345' };
  gateway.socket = { user: { id: '12345:2@s.whatsapp.net' }, sendMessage: () => new Promise(() => {}), end: () => { closed = true; } };
  await assert.rejects(gateway.sendStickerToSelf(Buffer.from('webp'), '12345', true), (error) => error.stopBatch && error.status === 504);
  assert.equal(closed, true); assert.equal(gateway.state.status, 'disconnected'); assert.equal(gateway.socket, null);
});

test('send progress distinguishes media upload from message delivery', async () => {
  const phases = [];
  const gateway = new WhatsAppConnection();
  gateway.state = { status: 'connected', number: '12345' };
  gateway.socket = {
    user: { id: '12345:2@s.whatsapp.net' },
    waUploadToServer: async (file, options) => { assert.equal(options.timeoutMs, 15000); return { directPath: '/test' }; },
    sendMessage: async (jid, content, options) => {
      await options.upload('temporary-file', { timeoutMs: options.mediaUploadTimeoutMs });
    }
  };
  await gateway.sendStickerToSelf(Buffer.from('webp'), '12345', true, (phase) => phases.push(phase));
  assert.deepEqual(phases, ['prepare', 'upload', 'delivery']);
});
