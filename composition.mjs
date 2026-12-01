import { mkdir, mkdtemp, open, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { convertSticker } from './media.mjs';
import { convertSoundVideo } from './sound-media.mjs';

export async function composeSticker(source, kind, audioPath, settings) {
  const sticker = await convertSticker(source, kind);
  if (!audioPath) return { sticker, audio: null, animated: kind !== 'static', durationMs: 0 };
  const root = fileURLToPath(new URL('./data/tmp/', import.meta.url));
  await mkdir(root, { recursive: true });
  const directory = await mkdtemp(path.join(root, 'compose-'));
  if (!path.resolve(directory).startsWith(path.resolve(root) + path.sep)) throw new Error('Invalid scratch path');
  try {
    const image = sharp(sticker, { animated: true });
    const metadata = await image.metadata();
    const pixels = await image.ensureAlpha().raw().toBuffer();
    const frameCount = metadata.pages || 1;
    const delays = metadata.delay || [1000];
    const total = delays.reduce((sum, delay) => sum + delay, 0) || 1000;
    const raw = path.join(directory, 'frames.rgba');
    const file = await open(raw, 'wx');
    try {
      for (let index = 0; index < Math.ceil(settings.duration * 15); index++) {
        let time = index * 1000 / 15 % total, frame = 0;
        while (frame < frameCount - 1 && time >= delays[frame]) { time -= delays[frame]; frame++; }
        await file.writeFile(pixels.subarray(frame * 512 * 512 * 4, (frame + 1) * 512 * 512 * 4));
      }
    } finally { await file.close(); }
    return await convertSoundVideo(raw, settings, { audioPath, inputArgs: ['-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', '512x512', '-framerate', '15', '-i', raw, '-t', String(settings.duration)] });
  } finally { await rm(directory, { recursive: true, force: true }); }
}
