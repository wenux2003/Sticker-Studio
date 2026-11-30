import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createHash, createHmac } from 'node:crypto';
import { proto, getMediaKeys } from 'baileys';
import { markSoundSticker, installSoundEncoder, audioSidecar, sendNativeSoundSticker } from '../sound-protocol.mjs';

function bytesField(input, wanted) {
  const data = Buffer.from(input); let offset = 0;
  const integer = () => { let value = 0, shift = 0, byte; do { byte = data[offset++]; value += (byte & 127) * 2 ** shift; shift += 7; } while (byte & 128); return value; };
  while (offset < data.length) {
    const tag = integer(), wire = tag % 8;
    if (wire === 2) { const size = integer(), value = data.subarray(offset, offset + size); offset += size; if (Math.floor(tag / 8) === wanted) return value; }
    else if (wire === 0) integer();
    else if (wire === 1) offset += 8;
    else if (wire === 5) offset += 4;
    else throw new Error('Unexpected wire type');
  }
}

test('native audio envelope includes both media and survives a linked-device message copy', () => {
  const ordinary = { stickerMessage: { url: 'https://example.test/sticker', isAnimated: true, width: 512, height: 512 } };
  const before = Buffer.from(proto.Message.encode(ordinary).finish());
  const marked = markSoundSticker({ ...ordinary }, { url: 'https://example.test/audio', mimetype: 'audio/ogg; codecs=opus', seconds: 2 });
  installSoundEncoder();
  assert.deepEqual(Buffer.from(proto.Message.encode(ordinary).finish()), before);
  const encoded = proto.Message.encode(marked).finish();
  assert.equal(bytesField(encoded, 26), undefined);
  const stickerBytes = bytesField(bytesField(bytesField(encoded, 134), 1), 26);
  const sticker = proto.Message.StickerMessage.decode(stickerBytes);
  const sound = proto.Message.AudioMessage.decode(bytesField(stickerBytes, 26));
  assert.equal(sticker.isAnimated, true); assert.equal(sticker.width, 512);
  assert.equal(sound.url, 'https://example.test/audio'); assert.equal(sound.seconds, 2);
  const linkedCopy = proto.Message.encode({ deviceSentMessage: { destinationJid: '12345@s.whatsapp.net', message: { ...marked } } }).finish();
  const nested = bytesField(bytesField(linkedCopy, 31), 2);
  assert.ok(bytesField(nested, 134));
});

test('audio sidecar validates the encrypted upload and covers every 64 KB chunk', async () => {
  const audio = Buffer.alloc(100000, 7), mediaKey = Buffer.alloc(32, 9);
  const keys = await getMediaKeys(mediaKey, 'audio');
  const cipher = createCipheriv('aes-256-cbc', keys.cipherKey, keys.iv);
  const encrypted = Buffer.concat([cipher.update(audio), cipher.final()]);
  const mac = createHmac('sha256', keys.macKey).update(keys.iv).update(encrypted).digest().subarray(0, 10);
  const digest = createHash('sha256').update(encrypted).update(mac).digest();
  const sidecar = await audioSidecar(audio, mediaKey, digest);
  assert.equal(sidecar.length, 20);
  assert.deepEqual(sidecar.subarray(0, 10), createHmac('sha256', keys.macKey).update(keys.iv).update(encrypted.subarray(0, 65536)).digest().subarray(0, 10));
  await assert.rejects(audioSidecar(audio, mediaKey, Buffer.alloc(32)), /verification failed/);
});

test('sound preparation uploads both media and relays exactly one native message', async () => {
  const uploads = [], phases = []; let relayed = 0;
  const socket = {
    user: { id: '12345:2@s.whatsapp.net' },
    waUploadToServer: async (file, options) => {
      uploads.push(options.mediaType); assert.equal(options.timeoutMs, 15000);
      return { mediaUrl: `https://example.test/${options.mediaType}`, directPath: `/test/${options.mediaType}` };
    },
    relayMessage: async (jid, message) => {
      assert.equal(jid, '12345@s.whatsapp.net');
      const stickerBytes = bytesField(bytesField(bytesField(proto.Message.encode(message).finish(), 134), 1), 26);
      const sound = proto.Message.AudioMessage.decode(bytesField(stickerBytes, 26));
      assert.ok(sound.streamingSidecar.length > 0); assert.equal(sound.seconds, 2); relayed++;
    }
  };
  await sendNativeSoundSticker(socket, '12345@s.whatsapp.net', { sticker: Buffer.from('test-WebP'), audio: Buffer.from('test-Opus'), durationMs: 1500 }, (phase) => phases.push(phase));
  assert.deepEqual(uploads.sort(), ['audio', 'sticker']); assert.equal(relayed, 1);
  assert.deepEqual(phases, ['upload', 'delivery']);
});
