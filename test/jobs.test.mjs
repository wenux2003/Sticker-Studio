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
  let destination, content;
  gateway.socket = { user: { id: '12345:2@s.whatsapp.net' }, sendMessage: async (jid, message) => { destination = jid; content = message; } };
  gateway.state = { status: 'connected', number: '12345' };
  await gateway.sendStickerToSelf(Buffer.from('webp'), '12345', true);
  assert.equal(destination, '12345@s.whatsapp.net');
  assert.equal(content.isAnimated, true);
  assert.equal(content.width, 512);
  gateway.socket.user.id = '98765:2@s.whatsapp.net';
  await assert.rejects(gateway.sendStickerToSelf(Buffer.from('webp'), '12345'), /verify/);
});
