import { convertSticker } from './media.mjs';

export class AnimatedPreviews {
  constructor(telegram, convert = convertSticker) { this.telegram = telegram; this.convert = convert; this.cache = new Map(); this.waiters = []; this.active = 0; }
  async slot() { if (this.active >= 2) await new Promise((resolve) => this.waiters.push(resolve)); else this.active++; }
  release() { const next = this.waiters.shift(); if (next) next(); else this.active--; }
  get(sticker) {
    const key = sticker.fileId;
    if (this.cache.has(key)) return this.cache.get(key);
    const promise = (async () => {
      await this.slot();
      try { return await this.convert(await this.telegram.download(key), sticker.kind, sticker.emoji); }
      finally { this.release(); }
    })();
    this.cache.set(key, promise);
    promise.catch(() => { if (this.cache.get(key) === promise) this.cache.delete(key); });
    if (this.cache.size > 32) this.cache.delete(this.cache.keys().next().value);
    return promise;
  }
}
