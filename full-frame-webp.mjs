import { mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import WebP from 'node-webpmux';
import { AppError } from './telegram.mjs';

export async function muxFullFrames(buffers, fps) {
  if (!buffers.length) throw new AppError('The selected clip has no video frames.');
  const frames = [];
  for (const [index, buffer] of buffers.entries()) {
    frames.push(await WebP.Image.generateFrame({ buffer, x: 0, y: 0,
      delay: Math.round((index + 1) * 1000 / fps) - Math.round(index * 1000 / fps),
      blend: false, dispose: true }));
  }
  return WebP.Image.save(null, { width: 512, height: 512, bgColor: [0, 0, 0, 0], loops: 0, frames });
}

export async function encodeFullFrames({ run, inputArgs, filter, fps, quality, directory }) {
  await mkdir(directory, { recursive: true });
  // Encode independent still images; libwebp_anim can retain stale blocks on PC clients.
  await run([...inputArgs, '-an', '-vf', filter, '-c:v', 'libwebp', '-compression_level', '3', '-q:v', String(quality), '-f', 'image2', path.join(directory, 'frame-%04d.webp')]);
  const names = (await readdir(directory)).filter((name) => /^frame-\d+\.webp$/.test(name)).sort();
  const buffers = [];
  for (const name of names) buffers.push(await readFile(path.join(directory, name)));
  return muxFullFrames(buffers, fps);
}
