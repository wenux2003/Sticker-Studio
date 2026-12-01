import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AnimatedPreviews } from '../animated-previews.mjs';

test('animation previews deduplicate requests and limit concurrent conversions to two', async () => {
  let active = 0, peak = 0, count = 0;
  const service = new AnimatedPreviews({ download: async () => Buffer.from('source') }, async () => {
    active++; peak = Math.max(peak, active); count++;
    await new Promise((resolve) => setTimeout(resolve, 10)); active--; return Buffer.from('animated');
  });
  const sticker = (fileId) => ({ fileId, kind: 'vector' });
  await Promise.all([service.get(sticker('a')), service.get(sticker('a')), service.get(sticker('b')), service.get(sticker('c'))]);
  assert.equal(count, 3); assert.equal(peak, 2);
  await service.get(sticker('a')); assert.equal(count, 3);
});

test('failed previews can be retried without occupying a conversion slot', async () => {
  let failed = true;
  const service = new AnimatedPreviews({ download: async () => Buffer.from('source') }, async () => { if (failed) throw new Error('conversion failed'); return Buffer.from('ok'); });
  const sticker = { fileId: 'a', kind: 'video' };
  await assert.rejects(service.get(sticker)); failed = false;
  assert.equal((await service.get(sticker)).toString(), 'ok'); assert.equal(service.active, 0);
});
