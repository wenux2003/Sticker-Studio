import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ffmpeg from 'ffmpeg-static';
import WebP from 'node-webpmux';
import { convertSoundVideo, videoSettings } from '../sound-media.mjs';
import { COMPRESSION_MODES } from '../compression-engine.mjs';

test('video settings enforce the clip duration and reject arbitrary filters', () => {
  assert.deepEqual(videoSettings({ start: '1.2', duration: '2', fit: 'cover' }), { start: 1.2, duration: 2, fit: 'cover', compression: 'smaller' });
  for (const settings of [{ start: -1 }, { duration: 20 }, { duration: 'NaN' }, { fit: 'movie=http://example.test' }, { compression: '__proto__' }, { compression: 'arbitrary' }]) assert.throws(() => videoSettings(settings));
});

test('sound video conversion retains branding, animation, and duration-matched Opus audio', async () => {
  const root = fileURLToPath(new URL('../data/tmp/', import.meta.url));
  await mkdir(root, { recursive: true });
  const scratch = await mkdtemp(path.join(root, 'test-sound-'));
  assert.ok(path.resolve(scratch).startsWith(path.resolve(root) + path.sep));
  try {
    const video = path.join(scratch, 'input.mp4');
    await promisify(execFile)(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x120:rate=15', '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000', '-t', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', video], { windowsHide: true, timeout: 30000 });
    const output = await convertSoundVideo(video, { start: 0.4, duration: 1.2, fit: 'contain' });
    const image = new WebP.Image(); await image.load(output.sticker);
    assert.equal(image.width, 512); assert.equal(image.height, 512); assert.ok(image.frames.length > 1);
    assert.ok(image.frames.every((frame) => frame.width === 512 && frame.height === 512 && frame.x === 0 && frame.y === 0 && !frame.blend && frame.dispose));
    const offset = image.exif.readUInt32LE(18), size = image.exif.readUInt32LE(14);
    const metadata = JSON.parse(image.exif.subarray(offset, offset + size).toString('utf8'));
    assert.equal(metadata['sticker-pack-name'], 'ῳɛŋųҳ'); assert.equal(metadata['sticker-pack-publisher'], 'ֆȶɨƈӄɛʀ ֆȶʊɖɨօ');
    assert.ok(output.sticker.length <= 500 * 1024); assert.ok(output.durationMs >= 1000 && output.durationMs <= 1300);
    assert.equal(output.audio.subarray(0, 4).toString(), 'OggS'); assert.ok(output.audio.includes(Buffer.from('OpusHead')));
    const audio = path.join(scratch, 'audio.ogg'); await writeFile(audio, output.audio);
    const decoded = await promisify(execFile)(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', audio, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { windowsHide: true, encoding: 'buffer', maxBuffer: 2 * 1024 * 1024 });
    const audioMs = decoded.stdout.length / (4 * 48000) * 1000;
    assert.ok(Math.abs(audioMs - output.durationMs) < 40, `Audio ${audioMs}ms versus animation ${output.durationMs}ms`);
    const silent = path.join(scratch, 'silent.mp4');
    await promisify(execFile)(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', video, '-an', '-c:v', 'copy', silent], { windowsHide: true });
    await assert.rejects(convertSoundVideo(silent, { duration: 1 }), /no usable audio/);
  } finally { await rm(scratch, { recursive: true, force: true }); }
});

test('a busy eight-second clip keeps its full duration using adaptive detail reduction', async () => {
  const root = fileURLToPath(new URL('../data/tmp/', import.meta.url));
  await mkdir(root, { recursive: true });
  const scratch = await mkdtemp(path.join(root, 'test-busy-sound-'));
  assert.ok(path.resolve(scratch).startsWith(path.resolve(root) + path.sep));
  try {
    const input = path.join(scratch, 'busy.mp4');
    await promisify(execFile)(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=512x512:rate=24,noise=alls=45:allf=t+u:all_seed=42', '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000', '-t', '8', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '26', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', input], { windowsHide: true, timeout: 30000 });
    const outputs = {};
    for (const compression of ['balanced', 'smaller', 'tiny']) {
      const output = await convertSoundVideo(input, { start: 0, duration: 10, fit: 'cover', compression });
      assert.ok(output.sticker.length + output.audio.length <= COMPRESSION_MODES[compression].targetBytes);
      assert.equal(output.sizeStats.totalBytes, output.sticker.length + output.audio.length);
      assert.ok(output.sizeStats.attempts <= 7);
      assert.ok(Math.abs(output.durationMs - 8000) < 150);
      outputs[compression] = output;
    }
    assert.ok(outputs.tiny.sizeStats.totalBytes < outputs.smaller.sizeStats.totalBytes);
    assert.ok(outputs.smaller.sizeStats.totalBytes < outputs.balanced.sizeStats.totalBytes);
    const result = outputs.smaller;
    assert.ok(result.sticker.length <= 500 * 1024);
    assert.ok(Math.abs(result.durationMs - 8000) < 150);
    assert.ok(result.encoding.detail < 512);
    assert.match(result.qualityNote, /full clip/);
    const image = new WebP.Image(); await image.load(result.sticker);
    assert.equal(image.width, 512); assert.equal(image.height, 512); assert.ok(image.frames.length > 1);
    const audio = path.join(scratch, 'audio.ogg'); await writeFile(audio, result.audio);
    const decoded = await promisify(execFile)(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', audio, '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'], { windowsHide: true, encoding: 'buffer', maxBuffer: 4 * 1024 * 1024 });
    assert.ok(Math.abs(decoded.stdout.length / (4 * 48000) * 1000 - result.durationMs) < 40);
  } finally { await rm(scratch, { recursive: true, force: true }); }
});
