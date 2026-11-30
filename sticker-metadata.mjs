import WebP from 'node-webpmux';

export const STICKER_NAME = 'ῳɛŋųҳ';
export const STICKER_PUBLISHER = 'ֆȶɨƈӄɛʀ ֆȶʊɖɨօ';

export async function addStickerMetadata(buffer, emoji = '') {
  const metadata = Buffer.from(JSON.stringify({
    'sticker-pack-id': 'wenux-sticker-studio',
    'sticker-pack-name': STICKER_NAME,
    'sticker-pack-publisher': STICKER_PUBLISHER,
    emojis: emoji ? [emoji] : []
  }), 'utf8');
  // WhatsApp's sticker JSON lives in TIFF tag 0x5741 (undefined bytes).
  // Count UTF-8 bytes, since the requested name contains multibyte characters.
  const header = Buffer.alloc(22);
  header.write('II', 0, 'ascii');
  header.writeUInt16LE(42, 2);
  header.writeUInt32LE(8, 4);
  header.writeUInt16LE(1, 8);
  header.writeUInt16LE(0x5741, 10);
  header.writeUInt16LE(7, 12);
  header.writeUInt32LE(metadata.length, 14);
  header.writeUInt32LE(header.length, 18);
  const image = new WebP.Image();
  await image.load(buffer);
  image.exif = Buffer.concat([header, metadata]);
  return image.save(null);
}
