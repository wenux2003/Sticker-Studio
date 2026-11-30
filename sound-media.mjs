import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import WebP from 'node-webpmux';
import { AppError } from './telegram.mjs';
import { runFfmpeg } from './media.mjs';
import { addStickerMetadata } from './sticker-metadata.mjs';

const ENCODING_PROFILES = [
  { fps: 15, quality: 70, detail: 512 },
  { fps: 12, quality: 45, detail: 512 },
  { fps: 8, quality: 25, detail: 384 },
  { fps: 6, quality: 12, detail: 256 },
  { fps: 5, quality: 5, detail: 192 },
  { fps: 4, quality: 1, detail: 128 }
];

export function videoSettings(input) {
  const start = Number(input.start ?? 0), duration = Number(input.duration ?? 5), fit = input.fit ?? 'contain';
  if (!Number.isFinite(start) || start < 0 || start > 86400 || !Number.isFinite(duration) || duration < 0.3 || duration > 10 || !['contain', 'cover'].includes(fit)) throw new AppError('Choose a start time and a clip between 0.3 and 10 seconds.');
  return { start, duration, fit };
}

export async function convertSoundVideo(inputPath, inputSettings) {
  const { start, duration, fit } = videoSettings(inputSettings);
  const root = fileURLToPath(new URL('./data/tmp/', import.meta.url));
  await mkdir(root, { recursive: true });
  const scratch = await mkdtemp(path.join(root, 'sound-'));
  if (!path.resolve(scratch).startsWith(path.resolve(root) + path.sep)) throw new Error('Invalid scratch path');
  const deadline = Date.now() + 60000;
  const run = (args, message) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new AppError('Video conversion reached its one-minute limit. Try a shorter clip.');
    return runFfmpeg(args, remaining, message);
  };
  try {
    const pcm = path.join(scratch, 'audio.wav'), visual = path.join(scratch, 'visual.webp'), audioPath = path.join(scratch, 'audio.ogg');
    const clip = ['-ss', String(start), '-threads', '2', '-protocol_whitelist', 'file,pipe', '-i', inputPath, '-t', String(duration)];
    await run([...clip, '-vn', '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', pcm], 'This video has no usable audio at that time. Choose a video with sound.');
    let sticker, durationMs, encoding;
    for (const profile of ENCODING_PROFILES) {
      const { fps, quality, detail } = profile;
      const framing = fit === 'cover' ? 'scale=512:512:force_original_aspect_ratio=increase,crop=512:512' : 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000';
      const simplify = detail < 512 ? `,scale=${detail}:${detail}:flags=area,scale=512:512:flags=bilinear` : '';
      await run([...clip, '-an', '-vf', `fps=${fps},${framing}${simplify},format=bgra`, '-c:v', 'libwebp_anim', '-compression_level', '3', '-q:v', String(quality), '-loop', '0', visual], 'Could not read this video. Try an MP4 or MOV clip.');
      sticker = await addStickerMetadata(await readFile(visual));
      if (sticker.length <= 500 * 1024) { encoding = profile; break; }
      sticker = null;
    }
    if (!sticker) throw new AppError('This clip is too complex for a sticker. Choose a shorter section.');
    const image = new WebP.Image(); await image.load(sticker);
    durationMs = (image.frames || []).reduce((total, frame) => total + frame.delay, 0);
    if (!Number.isFinite(durationMs) || durationMs < 100 || durationMs > 10100) throw new AppError('Choose a moving video section with at least two frames.');
    await run(['-i', pcm, '-t', String(durationMs / 1000), '-c:a', 'libopus', '-b:a', '48k', '-vbr', 'on', '-ar', '48000', '-ac', '1', audioPath], 'Could not prepare the video sound.');
    const audio = await readFile(audioPath);
    if (audio.length > 256 * 1024) throw new AppError('Audio is too large. Choose a shorter clip.');
    const qualityNote = encoding.detail < 512 ? 'Detail was reduced to keep the full clip. Choose a shorter section for sharper motion.' : '';
    return { sticker, audio, durationMs, encoding, qualityNote };
  } finally { await rm(scratch, { recursive: true, force: true }); }
}
