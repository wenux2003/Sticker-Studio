import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { AppError } from './telegram.mjs';
import { addStickerMetadata } from './sticker-metadata.mjs';
import { createHash } from 'node:crypto';
import { encodeFullFrames } from './full-frame-webp.mjs';

const convertedCache = new Map();
let cachedBytes = 0;
const MAX_CACHE_BYTES = 16 * 1024 * 1024;

export async function runFfmpeg(args, timeoutMs, failureMessage = 'Could not convert this animated sticker.') {
  const { default: binary } = await import('ffmpeg-static');
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.FFMPEG_PATH || binary, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { windowsHide: true, stdio: 'ignore' });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
    child.once('error', () => { clearTimeout(timer); reject(new AppError('FFmpeg is unavailable. Reinstall ffmpeg-static or set FFMPEG_PATH.', 503)); });
    child.once('exit', (code) => { clearTimeout(timer); timedOut ? reject(new AppError('Media conversion reached its time limit. Try a shorter clip.')) : code === 0 ? resolve() : reject(new AppError(failureMessage)); });
  });
}

async function vectorFrames(source, destination, deadline) {
  let animation;
  try { animation = JSON.parse(gunzipSync(source, { maxOutputLength: 4 * 1024 * 1024 })); } catch { throw new AppError('Invalid Telegram vector sticker.'); }
  const duration = (animation.op - animation.ip) / animation.fr;
  if (!Number.isFinite(duration) || duration <= 0 || duration > 10 || animation.w > 1024 || animation.h > 1024) throw new AppError('Unsupported vector sticker dimensions or duration.');
  // Telegram stickers should be self-contained; do not resolve external images/fonts.
  if ((animation.assets || []).some((a) => a.p || a.u)) throw new AppError('Vector stickers with external image assets are unsupported.');
  const [{ DotLottie }, { createCanvas, ImageData }] = await Promise.all([import('@lottiefiles/dotlottie-web'), import('@napi-rs/canvas')]);
  globalThis.ImageData ??= ImageData;
  const wasm = await readFile(new URL('./node_modules/@lottiefiles/dotlottie-web/dist/dotlottie-player.wasm', import.meta.url));
  DotLottie.setWasmUrl(`data:application/wasm;base64,${wasm.toString('base64')}`);
  const player = new DotLottie({ canvas: createCanvas(512, 512), data: animation, autoplay: false, renderConfig: { autoResize: false, devicePixelRatio: 1, freezeOnOffscreen: false }, layout: { fit: 'contain' } });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new AppError('Vector renderer timed out.')), 15000);
      player.addEventListener('load', () => { clearTimeout(timer); resolve(); });
      player.addEventListener('loadError', () => { clearTimeout(timer); reject(new AppError('Could not render this vector sticker.')); });
    });
    const frames = [];
    for (let i = 0; i < Math.ceil(duration * 15); i++) {
      if (Date.now() > deadline) throw new AppError('Animation conversion reached its 45-second limit. Try another sticker.');
      player.setFrame(i * animation.fr / 15);
      const frame = Buffer.from(player.buffer);
      if (frame.length !== 512 * 512 * 4) throw new AppError('Vector renderer returned an invalid frame.');
      frames.push(frame);
      if (i % 5 === 0) await new Promise((resolve) => setImmediate(resolve));
    }
    await writeFile(destination, Buffer.concat(frames));
  } finally { player.destroy(); }
}

export async function convertSticker(source, kind, emoji = '') {
  const key = createHash('sha256').update(source).update(JSON.stringify([kind, emoji])).digest('hex');
  if (convertedCache.has(key)) {
    const result = convertedCache.get(key);
    convertedCache.delete(key); convertedCache.set(key, result);
    return Buffer.from(result);
  }
  const result = await encodeSticker(source, kind, emoji);
  while (convertedCache.size && (convertedCache.size >= 64 || cachedBytes + result.length > MAX_CACHE_BYTES)) {
    const oldest = convertedCache.keys().next().value;
    cachedBytes -= convertedCache.get(oldest).length; convertedCache.delete(oldest);
  }
  convertedCache.set(key, result); cachedBytes += result.length;
  return Buffer.from(result);
}

async function encodeSticker(source, kind, emoji) {
  const deadline = Date.now() + 45000;
  const { default: sharp } = await import('sharp');
  if (kind === 'static') {
    for (const quality of [90, 75, 60, 40, 20]) {
      const encoded = await sharp(source, { limitInputPixels: 40 * 1024 * 1024 }).rotate().resize(512, 512, { fit: 'contain', background: '#00000000' }).webp({ quality }).toBuffer();
      const output = await addStickerMetadata(encoded, emoji);
      if (output.length <= 100 * 1024) return output;
    }
    throw new AppError('This sticker could not fit WhatsApp’s file-size limit.');
  }
  const root = fileURLToPath(new URL('./data/tmp/', import.meta.url));
  await mkdir(root, { recursive: true });
  const scratch = await mkdtemp(path.join(root, 'sticker-'));
  // mkdtemp returns a child of this fixed workspace-local root.
  if (!path.resolve(scratch).startsWith(path.resolve(root) + path.sep)) throw new Error('Invalid scratch path');
  try {
    const input = path.join(scratch, kind === 'vector' ? 'input.rgba' : 'input.webm');
    if (kind === 'vector') await vectorFrames(source, input, deadline);
    else await writeFile(input, source);
    const sourceArgs = kind === 'vector' ? ['-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', '512x512', '-framerate', '15'] : ['-c:v', 'libvpx-vp9'];
    let attempt = 0;
    for (const [fps, quality] of [[15, 75], [12, 55], [10, 35], [8, 20]]) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new AppError('Animation conversion reached its 45-second limit. Try another sticker.');
      const animation = await encodeFullFrames({ run: (args) => runFfmpeg(args, remaining), inputArgs: [...sourceArgs, '-i', input, '-t', '10'],
        filter: `fps=${fps},scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,format=bgra`, fps, quality, directory: path.join(scratch, `frames-${attempt++}`) });
      const buffer = await addStickerMetadata(animation, emoji);
      if (buffer.length <= 500 * 1024) return buffer;
    }
    throw new AppError('Animation is too complex for WhatsApp’s file-size limit.');
  } finally { await rm(scratch, { recursive: true, force: true }); }
}

export async function stickerPreview(source) {
  const { default: sharp } = await import('sharp');
  return sharp(source, { limitInputPixels: 2048 * 2048 }).resize(180, 180, { fit: 'contain', background: '#00000000' }).webp({ quality: 75 }).toBuffer();
}
