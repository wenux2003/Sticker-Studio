import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packName, Telegram } from '../telegram.mjs';

test('pack links accept Telegram packs and reject arbitrary URLs', () => {
  assert.equal(packName('https://t.me/addstickers/Animals?utm_source=test'), 'Animals');
  assert.equal(packName('t.me/addstickers/Animals'), 'Animals');
  assert.equal(packName('Animals'), 'Animals');
  for (const value of ['https://attacker.example/addstickers/Animals', 'https://t.me/addemoji/Test', '../secret', null]) assert.throws(() => packName(value));
});

test('Telegram import keeps tokens and remote file identifiers out of browser responses', async () => {
  const telegram = new Telegram('private-token', async (url) => {
    assert.match(url, /^https:\/\/api.telegram.org\/botprivate-token\/getStickerSet$/);
    return { json: async () => ({ ok: true, result: { name: 'Animals', title: 'Animals', sticker_type: 'regular', stickers: [{ file_id: 'private-file-id', is_animated: true, thumbnail: { file_id: 'private-thumbnail' }, emoji: '🐱' }] } }) };
  });
  const pack = await telegram.importPack('Animals');
  assert.equal(pack.stickers[0].kind, 'vector');
  assert.doesNotMatch(JSON.stringify(pack), /private-/);
  assert.equal(telegram.sticker(pack.id, pack.stickers[0].id).fileId, 'private-file-id');
  assert.throws(() => telegram.sticker(pack.id, 'arbitrary-id'));
});

test('Telegram network errors do not disclose request URLs containing credentials', async () => {
  const telegram = new Telegram('private-token', async () => { throw new Error('https://api.telegram.org/botprivate-token/getMe'); });
  await assert.rejects(telegram.status(), (error) => !error.message.includes('private-token') && error.status === 502);
});
