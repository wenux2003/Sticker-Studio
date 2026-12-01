import http from 'node:http';
import { readFile, access, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { WhatsAppConnection } from './whatsapp.mjs';
import { Telegram, AppError } from './telegram.mjs';
import { SendQueue } from './jobs.mjs';
import { stickerPreview } from './media.mjs';
import { saveVideoUpload } from './video-upload.mjs';
import { videoSettings } from './sound-media.mjs';
import { listenLocal } from './local-server.mjs';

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
  return http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; style-src 'self'; script-src 'self'; frame-ancestors 'none'");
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
        const fileId = sticker.thumbnailId || (sticker.kind === 'static' ? sticker.fileId : null);
        if (!fileId) throw new AppError('No preview available.', 404);
        const image = await stickerPreview(await telegram.download(fileId));
        res.writeHead(200, { 'Content-Type': 'image/webp' }); res.end(image); return;
      }
      if (req.method === 'POST') {
        if (req.headers['x-sticker-studio'] !== '1') return json(403, { error: 'Open the app to manage this session.' });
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
      const files = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/video-settings.js': ['video-settings.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'], '/video.css': ['video.css', 'text/css'] };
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
