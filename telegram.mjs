import { randomUUID } from 'node:crypto';

export class AppError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export function packName(input) {
  if (typeof input !== 'string') throw new AppError('Paste a Telegram sticker-pack link.');
  let name = input.trim();
  if (/^(https?:\/\/|t\.me\/)/i.test(name)) {
    let url;
    try { url = new URL(name.startsWith('t.me/') ? `https://${name}` : name); } catch { throw new AppError('Invalid sticker-pack link.'); }
    if (!['t.me', 'telegram.me'].includes(url.hostname) || !/^\/addstickers\/\w+\/?$/.test(url.pathname)) throw new AppError('Use a t.me/addstickers/pack_name link.');
    name = url.pathname.split('/')[2];
  }
  if (!/^[A-Za-z][A-Za-z0-9_]{0,127}$/.test(name)) throw new AppError('Invalid Telegram sticker-pack name.');
  return name;
}

export class Telegram {
  constructor(token = process.env.TELEGRAM_BOT_TOKEN?.trim(), fetcher = fetch) {
    this.token = token;
    this.fetcher = fetcher;
    this.packs = new Map();
    this.files = new Map();
  }
  async call(method, params = {}) {
    if (!this.token) throw new AppError('Add TELEGRAM_BOT_TOKEN to .env and restart the server.', 503);
    let data;
    try {
      const response = await this.fetcher(`https://api.telegram.org/bot${this.token}/${method}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params), signal: AbortSignal.timeout(20000)
      });
      data = await response.json();
    } catch { throw new AppError('Could not reach Telegram. Check the server internet connection.', 502); }
    if (!data.ok) {
      if (data.error_code === 401 || data.error_code === 404) throw new AppError('Telegram rejected the bot token. Check .env and restart.', 503);
      if (data.error_code === 429) throw new AppError('Telegram is busy. Wait a moment and try again.', 429);
      throw new AppError(method === 'getStickerSet' ? 'Pack not found. Check the link and try again.' : 'Telegram could not load this file.', 400);
    }
    return data.result;
  }
  async status() {
    const bot = await this.call('getMe');
    return { connected: true, username: bot.username };
  }
  async importPack(input) {
    const source = await this.call('getStickerSet', { name: packName(input) });
    if (source.sticker_type && source.sticker_type !== 'regular') throw new AppError('Use a regular sticker pack rather than a mask or custom emoji pack.');
    const id = randomUUID();
    const stickers = source.stickers.map((s) => ({ id: randomUUID(), fileId: s.file_id, thumbnailId: s.thumbnail?.file_id, emoji: s.emoji || '', kind: s.is_animated ? 'vector' : s.is_video ? 'video' : 'static' }));
    const pack = { id, name: source.name, title: source.title, stickers };
    this.packs.set(id, pack);
    if (this.packs.size > 5) this.packs.delete(this.packs.keys().next().value);
    return { ...pack, stickers: stickers.map(({ id: stickerId, emoji, kind }) => ({ id: stickerId, emoji, kind, thumbnail: `/api/telegram/preview/${id}/${stickerId}` })) };
  }
  sticker(packId, stickerId) {
    const sticker = this.packs.get(packId)?.stickers.find((s) => s.id === stickerId);
    if (!sticker) throw new AppError('This preview has expired. Load the pack again.', 404);
    return sticker;
  }
  async download(fileId) {
    if (this.files.has(fileId)) return this.files.get(fileId);
    const file = await this.call('getFile', { file_id: fileId });
    if (!file.file_path || file.file_size > 20 * 1024 * 1024) throw new AppError('Telegram file is unavailable or too large.');
    let buffer;
    try {
      const path = file.file_path.split('/').map(encodeURIComponent).join('/');
      const response = await this.fetcher(`https://api.telegram.org/file/bot${this.token}/${path}`, { signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new Error();
      const chunks = []; let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > 20 * 1024 * 1024) { await response.body.cancel().catch(() => {}); throw new Error(); }
        chunks.push(chunk);
      }
      buffer = Buffer.concat(chunks);
    } catch { throw new AppError('Could not download this Telegram sticker. Try again.', 502); }
    // Bounded memory cache; downloaded URLs and bot tokens never reach the browser.
    if (this.files.size >= 40) this.files.delete(this.files.keys().next().value);
    this.files.set(fileId, buffer);
    return buffer;
  }
}
