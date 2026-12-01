import http from 'node:http';
import { readFile, access, rm, mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { composeSticker } from './composition.mjs';
import { fileURLToPath } from 'node:url';
import { WhatsAppConnection } from './whatsapp.mjs';
import { Telegram, AppError } from './telegram.mjs';
import { SendQueue } from './jobs.mjs';
import { stickerPreview } from './media.mjs';
import { saveVideoUpload } from './video-upload.mjs';
import { videoSettings } from './sound-media.mjs';
import { listenLocal } from './local-server.mjs';
import { AnimatedPreviews } from './animated-previews.mjs';

async function readJson(req) {
  let size = 0; const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16 * 1024) throw new AppError('Request is too large.', 413);
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString());
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch { throw new AppError('Invalid request.'); }
}

export function createServer(gateway = new WhatsAppConnection(), telegram = new Telegram(), queue = new SendQueue(telegram, gateway)) {
  const animatedPreviews = new AnimatedPreviews(telegram);
  return http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self'; script-src 'self'; frame-ancestors 'none'");
    const json = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (!/^127\.0\.0\.1:\d+$/.test(req.headers.host || '')) return json(403, { error: 'Open this app using http://127.0.0.1:3210.' });
    if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return json(403, { error: 'Cross-origin requests are blocked.' });
    try {
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (req.method === 'GET' && url.pathname === '/api/status') return json(200, gateway.state);
      if (req.method === 'GET' && url.pathname === '/api/telegram/status') return json(200, await telegram.status());
      if (req.method === 'GET' && url.pathname === '/api/send/status') return json(200, queue.job);
      const preview = url.pathname.match(/^\/api\/telegram\/preview\/([a-f0-9-]+)\/([a-f0-9-]+)$/);
      if (req.method === 'GET' && preview) {
        const sticker = telegram.sticker(preview[1], preview[2]);
        if (url.searchParams.get('animated') === '1' && sticker.kind !== 'static') {
          const animation = await animatedPreviews.get(sticker);
          res.writeHead(200, { 'Content-Type': 'image/webp' }); res.end(animation); return;
        }
        const fileId = sticker.thumbnailId || (sticker.kind === 'static' ? sticker.fileId : null);
        if (!fileId) throw new AppError('No preview available.', 404);
        const image = await stickerPreview(await telegram.download(fileId));
        res.writeHead(200, { 'Content-Type': 'image/webp' }); res.end(image); return;
      }
      if (req.method === 'POST') {
        if (req.headers['x-sticker-studio'] !== '1') return json(403, { error: 'Open the app to manage this session.' });
        if (url.pathname === '/api/compose') {
          queue.assertAvailable(); queue.uploading = true;
          const files = []; let handedOff = false;
          try {
            const chunks = []; let size = 0;
            for await (const chunk of req) { size += chunk.length; if (size > 60 * 1024 * 1024) throw new AppError('Attachments must total less than 60 MB.', 413); chunks.push(chunk); }
            const form = await new Response(Buffer.concat(chunks), { headers: { 'Content-Type': req.headers['content-type'] || '' } }).formData();
            const settings = videoSettings({ duration: form.get('duration') || 5, compression: form.get('compression') || 'smaller' });
            const audio = form.get('audio'), photo = form.get('photo');
            let source, kind = 'static';
            if (form.get('packId')) {
              const selected = telegram.sticker(form.get('packId'), form.get('stickerId')); kind = selected.kind; source = await telegram.download(selected.fileId);
            } else {
              if (!photo?.size) throw new AppError('Choose a photo.');
              source = Buffer.from(await photo.arrayBuffer());
            }
            await mkdir(new URL('./data/uploads/', import.meta.url), { recursive: true });
            const save = async (buffer) => { const file = fileURLToPath(new URL(`./data/uploads/${randomUUID()}.attachment`, import.meta.url)); files.push(file); await writeFile(file, buffer); return file; };
            const sourcePath = await save(source);
            const audioPath = audio?.size ? await save(Buffer.from(await audio.arrayBuffer())) : null;
            queue.uploading = false;
            const job = queue.startVideo(sourcePath, settings, async () => {
              try { return await composeSticker(source, kind, audioPath, settings); }
              finally { for (const file of files) await rm(file, { force: true }); }
            });
            job.source = 'composition'; handedOff = true; return json(202, job);
          } finally { queue.uploading = false; if (!handedOff) for (const file of files) await rm(file, { force: true }); }
        }
        if (url.pathname === '/api/video/upload') {
          const settings = videoSettings(Object.fromEntries(url.searchParams));
          queue.assertAvailable();
          queue.uploading = true;
          let inputPath;
          try {
            inputPath = await saveVideoUpload(req);
            queue.uploading = false;
            const job = queue.startVideo(inputPath, settings);
            inputPath = null; // The job owns cleanup from this point.
            return json(202, job);
          } finally {
            queue.uploading = false;
            if (inputPath) await rm(inputPath, { force: true });
          }
        }
        if (url.pathname === '/api/connect') { await gateway.connect(); return json(200, gateway.state); }
        if (url.pathname === '/api/reset') { await gateway.reset(); return json(200, gateway.state); }
        if (url.pathname === '/api/telegram/import') {
          const body = await readJson(req);
          return json(200, await telegram.importPack(body.link));
        }
        if (url.pathname === '/api/send') {
          const body = await readJson(req);
          return json(202, queue.start(body.packId, body.ids));
        }
        return json(404, { error: 'Unknown action.' });
      }
      const files = { '/enhancements.js': ['enhancements.js', 'text/javascript'], '/compact.css': ['compact.css', 'text/css'], '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/video-settings.js': ['video-settings.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'], '/video.css': ['video.css', 'text/css'] };
      files['/timeline.js'] = ['timeline.js', 'text/javascript'];
      files['/timeline.css'] = ['timeline.css', 'text/css'];
      files['/live-previews.js'] = ['live-previews.js', 'text/javascript'];
      if (req.method !== 'GET' || !files[url.pathname]) return json(404, { error: 'Not found.' });
      const [name, type] = files[url.pathname];
      const content = await readFile(new URL(`./public/${name}`, import.meta.url));
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` }); res.end(content);
    } catch (error) { json(error instanceof AppError ? error.status : 500, { error: error instanceof AppError ? error.message : 'The request failed. Please try again.' }); }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const gateway = new WhatsAppConnection();
  const server = createServer(gateway);
  try {
    const url = await listenLocal(server);
    console.log(`Sticker Studio: ${url}`);
    try { await access(new URL('./data/auth/creds.json', import.meta.url)); await gateway.connect(); } catch { /* First run: connect from the page. */ }
  } catch (error) {
    console.error(error.code === 'EADDRINUSE' ? 'Sticker Studio may already be running. Open http://127.0.0.1:3210 or stop the existing server before starting another.' : 'Could not open a local port. Check Windows firewall or application permissions.');
    process.exitCode = 1;
  }
}
