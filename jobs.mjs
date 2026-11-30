import { AppError } from './telegram.mjs';
import { convertSticker } from './media.mjs';
import { randomUUID } from 'node:crypto';

export class SendQueue {
  constructor(telegram, gateway, convert = convertSticker, pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {
    this.telegram = telegram; this.gateway = gateway; this.convert = convert; this.pause = pause;
    this.job = null;
  }
  start(packId, ids) {
    if (this.job?.status === 'running') throw new AppError('A batch is already sending. Wait until it finishes.', 409);
    if (this.gateway.state.status !== 'connected') throw new AppError('Connect your spare WhatsApp account first.', 409);
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 30 || new Set(ids).size !== ids.length) throw new AppError('Select between 1 and 30 different stickers.');
    const stickers = ids.map((id) => this.telegram.sticker(packId, id));
    const account = this.gateway.state.number;
    const job = { id: randomUUID(), status: 'running', total: stickers.length, sent: 0, processed: 0, errors: [] };
    this.job = job;
    this.run(job, stickers, account).catch(() => { job.status = 'failed'; job.errors.push({ message: 'Batch stopped unexpectedly. Check WhatsApp before retrying.' }); });
    return job;
  }
  async run(job, stickers, account) {
    for (const sticker of stickers) {
      if (this.gateway.state.status !== 'connected' || this.gateway.state.number !== account) {
        job.errors.push({ message: 'WhatsApp disconnected or the linked account changed. Remaining stickers were not sent.' });
        job.status = 'failed'; return;
      }
      try {
        const source = await this.telegram.download(sticker.fileId);
        const converted = await this.convert(source, sticker.kind, sticker.emoji);
        await this.gateway.sendStickerToSelf(converted, account, sticker.kind !== 'static');
        job.sent++;
      } catch (error) {
        // Do not retry sends: a delivery timeout can happen after WhatsApp accepts a sticker.
        job.errors.push({ stickerId: sticker.id, message: error instanceof AppError ? error.message : 'Sticker could not be sent. Check your chat before retrying.' });
      }
      job.processed++;
      if (job.processed < job.total) await this.pause(2000);
    }
    job.status = job.errors.length ? 'completed-with-errors' : 'completed';
  }
}
