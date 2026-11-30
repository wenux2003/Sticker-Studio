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

test('video settings enforce the clip duration and reject arbitrary filters', () => {
  assert.deepEqual(videoSettings({ start: '1.2', duration: '2', fit: 'cover' }), { start: 1.2, duration: 2, fit: 'cover' });
  for (const settings of [{ start: -1 }, { duration: 20 }, { duration: 'NaN' }, { fit: 'movie=http://example.test' }]) assert.throws(() => videoSettings(settings));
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
