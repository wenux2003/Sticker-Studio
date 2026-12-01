import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { createServer } from '../server.mjs';
import { SendQueue } from '../jobs.mjs';

test('multipart photo form reaches the shared queue and sends a branded static sticker', async (t) => {
  let sent;
  const gateway = { state: { status: 'connected', number: '12345' }, sendStickerToSelf: async (buffer, account) => { assert.equal(account, '12345'); sent = buffer; } };
  const queue = new SendQueue({}, gateway);
  const server = createServer(gateway, {}, queue);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  const photo = await sharp({ create: { width: 80, height: 80, channels: 4, background: '#00ff0080' } }).png().toBuffer();
  const form = new FormData(); form.set('photo', new Blob([photo], { type: 'image/png' }), 'test.png'); form.set('duration', '1');
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/compose`, { method: 'POST', headers: { 'X-Sticker-Studio': '1' }, body: form });
  assert.equal(response.status, 202);
  while (queue.job.status === 'running') await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(queue.job.status, 'completed'); assert.equal(queue.job.hasAudio, false);
  assert.equal((await sharp(sent).metadata()).width, 512);
});
