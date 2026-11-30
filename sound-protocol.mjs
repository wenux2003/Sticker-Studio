// Protocol adaptation informed by coelhobugado/whatsapp-figurinhas-com-som.
// Copyright (c) 2026 Gabriel Fonseca Silva. MIT; see LICENSE.sound-sticker.
import { createCipheriv, createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { proto, getMediaKeys, prepareWAMessageMedia, generateWAMessageFromContent } from 'baileys';

const soundEnvelope = Symbol.for('wenux.sticker-studio.sound-envelope');
let installed = false;

function varint(value) {
  const bytes = [];
  do { bytes.push((value & 127) | (value > 127 ? 128 : 0)); value = Math.floor(value / 128); } while (value);
  return Buffer.from(bytes);
}
function field(number, value) {
  return Buffer.concat([varint(number * 8 + 2), varint(value.length), value]);
}

export function markSoundSticker(content, audio) {
  const visual = Buffer.from(proto.Message.StickerMessage.encode(content.stickerMessage).finish());
  const sound = Buffer.from(proto.Message.AudioMessage.encode(audio).finish());
  // Message.134 -> FutureProofMessage.1 -> Message.26 -> StickerMessage.26.
  content[soundEnvelope] = field(1, field(26, Buffer.concat([visual, field(26, sound)])));
  return content;
}

export function installSoundEncoder() {
  if (installed) return;
  const encode = proto.Message.encode;
  proto.Message.encode = function (message, writer) {
    const envelope = message?.[soundEnvelope];
    if (!envelope) return encode.call(this, message, writer);
    const { stickerMessage, ...remaining } = message;
    // The visible property lets Baileys classify media; only the native sound envelope goes on the wire.
    return encode.call(this, remaining, writer).uint32(134 * 8 + 2).bytes(envelope);
  };
  installed = true;
}

export async function audioSidecar(audio, mediaKey, encryptedHash) {
  const keys = await getMediaKeys(Buffer.from(mediaKey), 'audio');
  const cipher = createCipheriv('aes-256-cbc', keys.cipherKey, keys.iv);
  const encrypted = Buffer.concat([cipher.update(audio), cipher.final()]);
  const mac = createHmac('sha256', keys.macKey).update(keys.iv).update(encrypted).digest().subarray(0, 10);
  const digest = createHash('sha256').update(encrypted).update(mac).digest();
  if (digest.length !== encryptedHash.length || !timingSafeEqual(digest, Buffer.from(encryptedHash))) throw new Error('Audio encryption verification failed');
  const parts = [];
  for (let offset = 0; offset < encrypted.length; offset += 65536) {
    const previous = offset ? encrypted.subarray(offset - 16, offset) : keys.iv;
    parts.push(createHmac('sha256', keys.macKey).update(previous).update(encrypted.subarray(offset, offset + 65536)).digest().subarray(0, 10));
  }
  return Buffer.concat(parts);
}

export async function sendNativeSoundSticker(socket, jid, input, onProgress = () => {}) {
  onProgress('upload');
  const options = { upload: socket.waUploadToServer, mediaUploadTimeoutMs: 15000 };
  const [visual, sound] = await Promise.all([
    prepareWAMessageMedia({ sticker: input.sticker, isAnimated: true, width: 512, height: 512 }, options),
    prepareWAMessageMedia({ audio: input.audio, mimetype: 'audio/ogg; codecs=opus', seconds: Math.ceil(input.durationMs / 1000) }, options)
  ]);
  const audio = sound.audioMessage;
  if (!visual.stickerMessage || !audio?.mediaKey || !audio.fileEncSha256) throw new Error('Sound sticker media could not be prepared');
  audio.streamingSidecar = await audioSidecar(input.audio, audio.mediaKey, audio.fileEncSha256);
  const message = generateWAMessageFromContent(jid, visual, { userJid: socket.user.id });
  markSoundSticker(message.message, audio);
  installSoundEncoder();
  onProgress('delivery');
  await socket.relayMessage(jid, message.message, { messageId: message.key.id });
  return message.key.id;
}
