import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { AppError } from './telegram.mjs';

export function connectionErrorMessage(error, loggedOut = false) {
  if (loggedOut) return 'Session logged out. Unlink the device on your phone, then reset this session.';
  const networkCode = error?.data?.code || error?.cause?.code || error?.code;
  if (['EACCES', 'EPERM'].includes(networkCode)) {
    return 'Network access to WhatsApp is blocked. Run npm.cmd start in your regular VS Code terminal, then generate a new QR code.';
  }
  if (['ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'ECONNREFUSED', 'ENETUNREACH', 'ECONNRESET'].includes(networkCode)) {
    return 'Cannot reach WhatsApp. Check your internet connection or firewall, then try connecting again.';
  }
  return 'Connection closed. Try connecting again.';
}

export class WhatsAppConnection {
  state = { status: 'disconnected', qr: null, number: null, error: null };
  socket = null;
  generation = 0;

  async connect() {
    if (['connecting', 'waiting-for-scan', 'connected'].includes(this.state.status)) return;
    const generation = ++this.generation;
    this.state = { status: 'connecting', qr: null, number: null, error: null };
    try {
      const [{ default: makeWASocket, useMultiFileAuthState, DisconnectReason, jidNormalizedUser }, { default: pino }, { default: QRCode }] = await Promise.all([
        import('baileys'), import('pino'), import('qrcode')
      ]);
      await mkdir(new URL('./data/auth/', import.meta.url), { recursive: true });
      const { state, saveCreds } = await useMultiFileAuthState(fileURLToPath(new URL('./data/auth/', import.meta.url)));
      if (generation !== this.generation) return;
      const socket = makeWASocket({ auth: state, logger: pino({ level: 'silent' }), syncFullHistory: false, markOnlineOnConnect: false });
      this.socket = socket;
      socket.ev.on('creds.update', saveCreds);
      socket.ev.on('connection.update', async ({ qr, connection, lastDisconnect }) => {
        if (generation !== this.generation) return;
        try {
          if (qr) {
            const image = await QRCode.toDataURL(qr, { width: 280, margin: 2 });
            if (generation === this.generation) this.state = { status: 'waiting-for-scan', qr: image, number: null, error: null };
          }
          if (connection === 'open') {
            const jid = jidNormalizedUser(socket.user?.id || '');
            this.state = { status: 'connected', qr: null, number: jid.split('@')[0], error: null };
          }
          if (connection === 'close') {
            const code = lastDisconnect?.error?.output?.statusCode;
            this.socket = null;
            this.state = { status: 'disconnected', qr: null, number: null, error: connectionErrorMessage(lastDisconnect?.error, code === DisconnectReason.loggedOut) };
            if (code === DisconnectReason.restartRequired) await this.connect();
          }
        } catch {
          this.state = { status: 'disconnected', qr: null, number: null, error: 'Could not establish the WhatsApp connection. Try again.' };
        }
      });
    } catch (error) {
      this.state = { status: 'disconnected', qr: null, number: null, error: error.code === 'ERR_MODULE_NOT_FOUND' ? 'Dependencies are missing. Run npm.cmd install first.' : 'Could not start WhatsApp. Check your network and try again.' };
    }
  }

  async reset() {
    ++this.generation;
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      try { await socket.logout(); } catch { socket.end(undefined); }
    }
    // This fixed workspace-local directory holds only this app's WhatsApp keys.
    const { rm } = await import('node:fs/promises');
    await rm(new URL('./data/auth/', import.meta.url), { recursive: true, force: true });
    this.state = { status: 'disconnected', qr: null, number: null, error: null };
  }

  async sendStickerToSelf(buffer, expectedAccount, animated = false) {
    const { jidNormalizedUser } = await import('baileys');
    const socket = this.socket;
    if (!socket || this.state.status !== 'connected' || this.state.number !== expectedAccount) throw new AppError('WhatsApp connection changed. Reconnect and try again.', 409);
    const jid = jidNormalizedUser(socket.user?.id || '');
    if (!jid.endsWith('@s.whatsapp.net') || jid.split('@')[0] !== expectedAccount) throw new AppError('Could not verify the linked account’s own chat.', 409);
    await socket.sendMessage(jid, { sticker: buffer, isAnimated: animated, width: 512, height: 512 });
  }
}
