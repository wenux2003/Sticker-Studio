import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { runFfmpeg } from '../media.mjs';
import { composeSticker } from '../composition.mjs';

test('photo composition supports static and embedded audio outputs with transparency', async () => {
  const root = fileURLToPath(new URL('../data/tmp/', import.meta.url)); await mkdir(root, { recursive: true });
  const directory = await mkdtemp(path.join(root, 'test-compose-'));
  assert.ok(path.resolve(directory).startsWith(path.resolve(root) + path.sep));
  try {
    const photo = await sharp({ create: { width: 120, height: 70, channels: 4, background: '#ff000080' } }).png().toBuffer();
    const plain = await composeSticker(photo, 'static', null, { duration: 1 });
    assert.equal(plain.audio, null); assert.equal((await sharp(plain.sticker).metadata()).width, 512);
    const audio = path.join(directory, 'tone.wav');
    await runFfmpeg(['-f', 'lavfi', '-i', 'sine=frequency=600:sample_rate=48000', '-t', '1', audio], 10000);
    const sound = await composeSticker(photo, 'static', audio, { duration: 1, compression: 'tiny' });
    assert.ok(sound.audio.includes(Buffer.from('OpusHead'))); assert.equal(sound.durationMs, 1000);
    assert.ok(sound.sizeStats.totalBytes <= 150 * 1024);
    const pixel = await sharp(sound.sticker).ensureAlpha().raw().toBuffer(); assert.equal(pixel[3], 0);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
