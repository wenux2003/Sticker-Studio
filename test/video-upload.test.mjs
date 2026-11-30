import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { readFile, rm } from 'node:fs/promises';
import { saveVideoUpload, MAX_VIDEO_BYTES } from '../video-upload.mjs';
import { createServer } from '../server.mjs';

test('video upload rejects oversized, empty, and wrong-content-type requests', async () => {
  const request = (body, headers) => Object.assign(Readable.from(body), { headers });
  await assert.rejects(saveVideoUpload(request([], { 'content-length': MAX_VIDEO_BYTES + 1, 'content-type': 'application/octet-stream' })), (error) => error.status === 413);
  await assert.rejects(saveVideoUpload(request([], { 'content-type': 'application/json' })), (error) => error.status === 415);
  await assert.rejects(saveVideoUpload(request([], { 'content-type': 'application/octet-stream' })), /empty/);
});

test('video endpoint requires the app header and passes bounded settings with local bytes to the shared queue', async (t) => {
  let storedPath, settings;
  const queue = { uploading: false, assertAvailable() {}, startVideo(file, inputSettings) { storedPath = file; settings = inputSettings; return { status: 'running', source: 'video' }; } };
  const server = createServer({ state: { status: 'connected' } }, {}, queue);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { if (storedPath) await rm(storedPath, { force: true }); await new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(base + '/api/video/upload', { method: 'POST', body: 'video' })).status, 403);
  const headers = { 'X-Sticker-Studio': '1', 'Content-Type': 'application/octet-stream' };
  assert.equal((await fetch(base + '/api/video/upload?duration=999', { method: 'POST', headers, body: 'video' })).status, 400);
  const response = await fetch(base + '/api/video/upload?start=1&duration=2&fit=cover', { method: 'POST', headers, body: Buffer.from('local-video-bytes') });
  assert.equal(response.status, 202); assert.equal((await response.json()).source, 'video');
  assert.deepEqual(settings, { start: 1, duration: 2, fit: 'cover', compression: 'smaller' });
  assert.equal((await readFile(storedPath)).toString(), 'local-video-bytes');
  assert.equal(queue.uploading, false);
});
