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
    const job = { id: randomUUID(), status: 'running', total: stickers.length, sent: 0, processed: 0, errors: [], results: [], startedAt: Date.now(), stage: 'download', currentIndex: 1, stageStartedAt: Date.now() };
    this.job = job;
    this.run(job, stickers, account).catch(() => { this.finish(job, 'failed'); job.errors.push({ message: 'Batch stopped unexpectedly. Check WhatsApp before retrying.' }); });
    return job;
  }
  finish(job, status) { job.status = status; job.stage = 'finished'; job.finishedAt = Date.now(); }
  async step(job, stage, timings, operation) {
    job.stage = stage; job.stageStartedAt = Date.now();
    try { return await operation(); } finally { timings[stage] = Date.now() - job.stageStartedAt; }
  }
  async run(job, stickers, account) {
    for (const [index, sticker] of stickers.entries()) {
      job.currentIndex = index + 1;
      if (this.gateway.state.status !== 'connected' || this.gateway.state.number !== account) {
        job.errors.push({ message: 'WhatsApp disconnected or the linked account changed. Remaining stickers were not sent.' });
        this.finish(job, 'failed'); return;
      }
      const timings = {};
      try {
        const source = await this.step(job, 'download', timings, () => this.telegram.download(sticker.fileId));
        const converted = await this.step(job, 'convert', timings, () => this.convert(source, sticker.kind, sticker.emoji));
        await this.step(job, 'send', timings, () => this.gateway.sendStickerToSelf(converted, account, sticker.kind !== 'static', (phase) => { job.sendPhase = phase; job.sendPhaseStartedAt = Date.now(); }));
        job.sent++;
        job.results.push({ stickerId: sticker.id, status: 'sent', timings });
      } catch (error) {
        // Do not retry sends: a delivery timeout can happen after WhatsApp accepts a sticker.
        const fallback = { download: 'Could not download the sticker from Telegram.', convert: 'Could not convert this animation. Try another sticker.', send: 'Could not send this sticker. Check your own chat before retrying.' }[job.stage];
        job.errors.push({ stickerId: sticker.id, stage: job.stage, ...(job.stage === 'send' ? { phase: job.sendPhase } : {}), message: `Sticker ${index + 1}: ${error instanceof AppError ? error.message : fallback}` });
        job.results.push({ stickerId: sticker.id, status: 'failed', stage: job.stage, timings });
        if (error.stopBatch || job.stage === 'send') {
          job.processed++;
          this.finish(job, 'failed'); return;
        }
      }
      job.processed++;
      if (job.processed < job.total) {
        job.stage = 'pause'; job.stageStartedAt = Date.now();
        await this.pause(2000);
      }
    }
    this.finish(job, job.errors.length ? 'completed-with-errors' : 'completed');
  }
}
