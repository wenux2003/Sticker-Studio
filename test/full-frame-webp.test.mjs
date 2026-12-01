import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import WebP from 'node-webpmux';
import { muxFullFrames } from '../full-frame-webp.mjs';

test('independent frames replace previous pixels, including transparent areas', async () => {
  const frames = [];
  for (const left of [20, 300]) {
    const rgba = Buffer.alloc(512 * 512 * 4);
    for (let y = 20; y < 70; y++) for (let x = left; x < left + 50; x++) { const i = (y * 512 + x) * 4; rgba[i] = 255; rgba[i + 3] = 255; }
    frames.push(await sharp(rgba, { raw: { width: 512, height: 512, channels: 4 } }).webp({ lossless: true }).toBuffer());
  }
  const output = await muxFullFrames(frames, 15);
  const image = new WebP.Image(); await image.load(output);
  assert.equal(image.frames.length, 2);
  for (const frame of image.frames) {
    assert.equal(frame.width, 512); assert.equal(frame.height, 512);
    assert.equal(frame.x, 0); assert.equal(frame.y, 0);
    assert.equal(frame.blend, false); assert.equal(frame.dispose, true);
  }
  assert.equal(image.frames.reduce((sum, f) => sum + f.delay, 0), 133);
  const decoded = await sharp(output, { animated: true }).ensureAlpha().raw().toBuffer();
  const pixel = (30 * 512 + 30) * 4;
  assert.equal(decoded[pixel + 3], 255);
  assert.equal(decoded[512 * 512 * 4 + pixel + 3], 0);
});
