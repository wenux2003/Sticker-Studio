import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { AppError } from './telegram.mjs';
import { addStickerMetadata } from './sticker-metadata.mjs';

async function runFfmpeg(args) {
  const { default: binary } = await import('ffmpeg-static');
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.FFMPEG_PATH || binary, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { windowsHide: true, stdio: 'ignore' });
    const timer = setTimeout(() => { child.kill(); reject(new AppError('Sticker conversion timed out. Try a simpler sticker.')); }, 60000);
    child.once('error', () => { clearTimeout(timer); reject(new AppError('FFmpeg is unavailable. Reinstall ffmpeg-static or set FFMPEG_PATH.', 503)); });
    child.once('exit', (code) => { clearTimeout(timer); code === 0 ? resolve() : reject(new AppError('Could not convert this animated sticker.')); });
  });
}

async function vectorFrames(source, destination) {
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
      player.setFrame(i * animation.fr / 15);
      const frame = Buffer.from(player.buffer);
      if (frame.length !== 512 * 512 * 4) throw new AppError('Vector renderer returned an invalid frame.');
      frames.push(frame);
    }
    await writeFile(destination, Buffer.concat(frames));
  } finally { player.destroy(); }
}

export async function convertSticker(source, kind, emoji = '') {
  const { default: sharp } = await import('sharp');
  if (kind === 'static') {
    for (const quality of [90, 75, 60, 40, 20]) {
      const encoded = await sharp(source, { limitInputPixels: 2048 * 2048 }).rotate().resize(512, 512, { fit: 'contain', background: '#00000000' }).webp({ quality }).toBuffer();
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
    if (kind === 'vector') await vectorFrames(source, input);
    else await writeFile(input, source);
    const output = path.join(scratch, 'output.webp');
    const sourceArgs = kind === 'vector' ? ['-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', '512x512', '-framerate', '15'] : ['-c:v', 'libvpx-vp9'];
    for (const [fps, quality] of [[15, 75], [12, 55], [10, 35], [8, 20]]) {
      await runFfmpeg([...sourceArgs, '-i', input, '-t', '10', '-an', '-vf', `fps=${fps},scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,format=bgra`, '-c:v', 'libwebp_anim', '-q:v', String(quality), '-loop', '0', output]);
      const buffer = await addStickerMetadata(await readFile(output), emoji);
      if (buffer.length <= 500 * 1024) return buffer;
    }
    throw new AppError('Animation is too complex for WhatsApp’s file-size limit.');
  } finally { await rm(scratch, { recursive: true, force: true }); }
}

export async function stickerPreview(source) {
  const { default: sharp } = await import('sharp');
  return sharp(source, { limitInputPixels: 2048 * 2048 }).resize(180, 180, { fit: 'contain', background: '#00000000' }).webp({ quality: 75 }).toBuffer();
}
