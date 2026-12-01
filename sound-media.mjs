import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import WebP from 'node-webpmux';
import { AppError } from './telegram.mjs';
import { runFfmpeg } from './media.mjs';
import { addStickerMetadata } from './sticker-metadata.mjs';
import { COMPRESSION_MODES, fitToBudget } from './compression-engine.mjs';
import { encodeFullFrames } from './full-frame-webp.mjs';

export function videoSettings(input) {
  const start = Number(input.start ?? 0), duration = Number(input.duration ?? 5), fit = input.fit ?? 'contain', compression = input.compression ?? 'smaller';
  if (!Number.isFinite(start) || start < 0 || start > 86400 || !Number.isFinite(duration) || duration < 0.3 || duration > 10 || !['contain', 'cover'].includes(fit)) throw new AppError('Choose a start time and a clip between 0.3 and 10 seconds.');
  if (!Object.hasOwn(COMPRESSION_MODES, compression)) throw new AppError('Choose Balanced, Smaller, or Tiny compression.');
  return { start, duration, fit, compression };
}

export async function convertSoundVideo(inputPath, inputSettings, visualOptions = {}) {
  const { start, duration, fit, compression } = videoSettings(inputSettings);
  const mode = COMPRESSION_MODES[compression];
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
    const pcm = path.join(scratch, 'audio.wav'), visual = path.join(scratch, 'visual.webp'), audioPath = path.join(scratch, 'audio.ogg'), budgetAudio = path.join(scratch, 'budget.ogg');
    const clip = visualOptions.inputArgs || ['-ss', String(start), '-threads', '2', '-protocol_whitelist', 'file,pipe', '-i', inputPath, '-t', String(duration)];
    const audioClip = visualOptions.audioPath ? ['-protocol_whitelist', 'file,pipe', '-i', visualOptions.audioPath, '-t', String(duration)] : clip;
    await run([...audioClip, '-vn', '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', pcm], 'This source has no usable audio. Choose an audio file with sound.');
    const encodeAudio = (seconds, output) => run(['-i', pcm, '-af', 'apad', '-t', String(seconds), '-c:a', 'libopus', '-b:a', `${mode.audioKbps}k`, '-vbr', 'constrained', '-ar', '48000', '-ac', '1', output], 'Could not prepare the video sound.');
    // Reserve measured sound bytes first, plus room for timing/codec overhead.
    await encodeAudio(duration, budgetAudio);
    const audioReserve = (await stat(budgetAudio)).size + 1024;
    const visualBudget = Math.min(500 * 1024, mode.targetBytes - audioReserve);
    let attempt = 0;
    const fitted = await fitToBudget(visualBudget, async (profile) => {
      const { fps, quality, detail } = profile;
      const framing = fit === 'cover' ? 'scale=512:512:force_original_aspect_ratio=increase,crop=512:512' : 'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000';
      const simplify = detail < 512 ? `,scale=${detail}:${detail}:flags=area,scale=512:512:flags=bilinear` : '';
      const animation = await encodeFullFrames({ run: (args) => run(args, 'Could not read this video. Try an MP4 or MOV clip.'), inputArgs: clip,
        filter: `fps=${fps},${framing}${simplify},format=bgra`, fps, quality, directory: path.join(scratch, `frames-${attempt++}`) });
      return addStickerMetadata(animation);
    });
    if (!fitted) throw new AppError('This clip could not meet the selected size. Choose Balanced or a shorter section.');
    const { buffer: sticker, profile: encoding } = fitted;
    const image = new WebP.Image(); await image.load(sticker);
    const durationMs = (image.frames || []).reduce((total, frame) => total + frame.delay, 0);
    if (!Number.isFinite(durationMs) || durationMs < 100 || durationMs > 10100) throw new AppError('Choose a moving video section with at least two frames.');
    await encodeAudio(durationMs / 1000, audioPath);
    const audio = await readFile(audioPath);
    if (audio.length > 256 * 1024) throw new AppError('Audio is too large. Choose a shorter clip.');
    const totalBytes = sticker.length + audio.length;
    if (totalBytes > mode.targetBytes) throw new AppError('The animation and audio exceeded the size target. Choose Balanced or a shorter section.');
    const qualityNote = encoding.detail < 512 ? 'Detail was reduced to keep the full clip. Choose a shorter section for sharper motion.' : '';
    const sizeStats = { sourceBytes: (await stat(inputPath)).size, visualBytes: sticker.length, audioBytes: audio.length, totalBytes, targetBytes: mode.targetBytes, compression, attempts: fitted.attempts };
    return { sticker, audio, durationMs, encoding, qualityNote, sizeStats };
  } finally { await rm(scratch, { recursive: true, force: true }); }
}
