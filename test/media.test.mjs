import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { gzipSync } from 'node:zlib';
import { convertSticker } from '../media.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import ffmpeg from 'ffmpeg-static';
import WebP from 'node-webpmux';
import { STICKER_NAME, STICKER_PUBLISHER } from '../sticker-metadata.mjs';

async function verifyStickerName(output, expectedEmojis = []) {
  const image = new WebP.Image();
  await image.load(output);
  assert.equal(image.exif.readUInt16LE(10), 0x5741);
  const size = image.exif.readUInt32LE(14), offset = image.exif.readUInt32LE(18);
  const encoded = image.exif.subarray(offset, offset + size);
  assert.equal(size, image.exif.length - offset);
  const json = JSON.parse(encoded.toString('utf8'));
  assert.equal(json['sticker-pack-name'], 'ῳɛŋųҳ');
  assert.equal(json['sticker-pack-publisher'], 'ֆȶɨƈӄɛʀ ֆȶʊɖɨօ');
  assert.equal(json['sticker-pack-name'], STICKER_NAME);
  assert.equal(json['sticker-pack-publisher'], STICKER_PUBLISHER);
  assert.notEqual(json['sticker-pack-name'], json['sticker-pack-publisher']);
  assert.equal(json['sticker-pack-id'], 'wenux-sticker-studio');
  assert.deepEqual(json.emojis, expectedEmojis);
}

test('static conversion contains a rectangular image on a transparent WhatsApp canvas', async () => {
  const source = await sharp({ create: { width: 100, height: 50, channels: 4, background: '#ff0000' } }).png().toBuffer();
  const output = await convertSticker(source, 'static', '🐱');
  await verifyStickerName(output, ['🐱']);
  const metadata = await sharp(output).metadata();
  assert.equal(metadata.width, 512); assert.equal(metadata.height, 512);
  assert.ok(output.length <= 100 * 1024);
  const { data } = await sharp(output).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(data[3], 0);
  assert.equal(data[(256 * 512 + 256) * 4 + 3], 255);
});

test('TGS vector animation renders into bounded animated WebP', async () => {
  const animation = { v: '5.5.2', fr: 30, ip: 0, op: 30, w: 512, h: 512, nm: 'Moving circle', ddd: 0, assets: [], layers: [{ ddd: 0, ind: 1, ty: 4, nm: 'Circle', sr: 1, ks: { o: { a: 0, k: 100 }, r: { a: 0, k: 0 }, p: { a: 1, k: [{ t: 0, s: [150, 256, 0], e: [350, 256, 0], o: { x: 0.33, y: 0 }, i: { x: 0.67, y: 1 } }, { t: 30, s: [350, 256, 0] }] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] } }, shapes: [{ ty: 'el', p: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, nm: 'Ellipse' }, { ty: 'fl', c: { a: 0, k: [1, 0, 0, 1] }, o: { a: 0, k: 100 }, r: 1, nm: 'Fill' }], ip: 0, op: 30, st: 0, bm: 0 }] };
  const output = await convertSticker(gzipSync(JSON.stringify(animation)), 'vector');
  await verifyStickerName(output);
  const metadata = await sharp(output, { animated: true }).metadata();
  assert.equal(metadata.width, 512); assert.equal(metadata.pageHeight, 512);
  assert.ok(metadata.pages > 1); assert.ok(metadata.hasAlpha);
  assert.ok(output.length <= 500 * 1024);
});

test('VP9 video conversion preserves animation and transparency', async () => {
  const root = fileURLToPath(new URL('../data/tmp/', import.meta.url));
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(path.join(root, 'test-video-'));
  assert.ok(path.resolve(directory).startsWith(path.resolve(root) + path.sep));
  try {
    const frames = [];
    for (let i = 0; i < 6; i++) {
      const frame = Buffer.alloc(64 * 64 * 4);
      for (let y = 15; y < 40; y++) for (let x = 8 + i * 4; x < 28 + i * 4; x++) { const pixel = (y * 64 + x) * 4; frame[pixel] = 255; frame[pixel + 3] = 255; }
      frames.push(frame);
    }
    const input = path.join(directory, 'frames.rgba'), video = path.join(directory, 'video.webm');
    await writeFile(input, Buffer.concat(frames));
    await promisify(execFile)(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', '64x64', '-framerate', '10', '-i', input, '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', video], { windowsHide: true, timeout: 30000 });
    const output = await convertSticker(await readFile(video), 'video');
    await verifyStickerName(output);
    const metadata = await sharp(output, { animated: true }).metadata();
    assert.equal(metadata.width, 512); assert.equal(metadata.pageHeight, 512);
    assert.ok(metadata.pages > 1); assert.ok(output.length <= 500 * 1024);
    const rgba = await sharp(output).ensureAlpha().raw().toBuffer();
    assert.equal(rgba[3], 0); assert.ok(rgba[(200 * 512 + 150) * 4 + 3] > 240);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('reusing a conversion preserves branding and does not share mutable output buffers', async () => {
  const source = await sharp({ create: { width: 80, height: 80, channels: 4, background: '#00ff0080' } }).png().toBuffer();
  const first = await convertSticker(source, 'static', '💚');
  const original = Buffer.from(first);
  first.fill(0);
  const second = await convertSticker(source, 'static', '💚');
  assert.deepEqual(second, original);
  await verifyStickerName(second, ['💚']);
});
