import { mkdir, open, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { AppError } from './telegram.mjs';

export const MAX_VIDEO_BYTES = 60 * 1024 * 1024;

export async function saveVideoUpload(req) {
  if (Number(req.headers['content-length']) > MAX_VIDEO_BYTES) throw new AppError('Choose a video smaller than 60 MB.', 413);
  if (req.headers['content-type'] !== 'application/octet-stream') throw new AppError('Choose a video file to upload.', 415);
  const root = fileURLToPath(new URL('./data/uploads/', import.meta.url));
  await mkdir(root, { recursive: true });
  const destination = path.join(root, `${randomUUID()}.video`);
  if (!path.resolve(destination).startsWith(path.resolve(root) + path.sep)) throw new Error('Invalid upload path');
  const file = await open(destination, 'wx');
  let size = 0;
  try {
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_VIDEO_BYTES) throw new AppError('Choose a video smaller than 60 MB.', 413);
      await file.writeFile(chunk);
    }
    if (!size) throw new AppError('The video file is empty.');
    return destination;
  } catch (error) {
    await file.close();
    await rm(destination, { force: true });
    throw error;
  } finally { await file.close().catch(() => {}); }
}
