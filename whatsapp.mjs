import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { AppError } from './telegram.mjs';
import { withDeadline } from './deadlines.mjs';
import { Agent } from 'node:https';
import { RECIPIENT_JID } from './recipient.mjs';

// Use IPv4 for media hosts: dual-stack connections can stall on this machine.
const mediaAgent = new Agent({ keepAlive: true, family: 4 });

export async function resolveWebVersion(lookup) {
  try {
    const result = await lookup({ signal: AbortSignal.timeout(8000) });
    if (result.isLatest && Array.isArray(result.version) && result.version.length === 3 && result.version.every((n) => Number.isSafeInteger(n) && n >= 0)) return result.version;
  } catch { /* Preserve the library default when the version endpoint is offline. */ }
  return undefined;
}

export function sendErrorMessage(error) {
  const code = error?.data?.code || error?.cause?.code || error?.code;
  if (['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'ECONNRESET', 'EAI_AGAIN', 'ENOTFOUND'].includes(code) || /timeout|timed out/i.test(error?.message || '')) return 'WhatsApp upload or delivery timed out. Check the recipient chat before trying again.';
  if (/upload/i.test(error?.message || '')) return 'WhatsApp could not upload the sticker. Check your connection and try one sticker at a time.';
  if (/connection|closed/i.test(error?.message || '')) return 'WhatsApp disconnected while sending. Reconnect and check the recipient chat before retrying.';
  return 'WhatsApp could not send this sticker. Check the recipient chat before retrying.';
}

export function connectionErrorMessage(error, loggedOut = false) {
  if (loggedOut) return 'Session logged out. Unlink the device on your phone, then reset this session.';
  if (error?.output?.statusCode === 405) return 'WhatsApp rejected the web-client version. Check your internet connection and try again so the app can refresh it. Your saved session has been kept.';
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

  constructor({ sendTimeoutMs = 60000 } = {}) { this.sendTimeoutMs = sendTimeoutMs; }

  async connect() {
    if (['connecting', 'waiting-for-scan', 'connected'].includes(this.state.status)) return;
    const generation = ++this.generation;
    this.state = { status: 'connecting', qr: null, number: null, error: null };
    try {
      const [{ default: makeWASocket, useMultiFileAuthState, DisconnectReason, jidNormalizedUser, fetchLatestWaWebVersion }, { default: pino }, { default: QRCode }] = await Promise.all([
        import('baileys'), import('pino'), import('qrcode')
      ]);
      await mkdir(new URL('./data/auth/', import.meta.url), { recursive: true });
      const { state, saveCreds } = await useMultiFileAuthState(fileURLToPath(new URL('./data/auth/', import.meta.url)));
      const version = await resolveWebVersion(fetchLatestWaWebVersion);
      if (generation !== this.generation) return;
      const logger = pino({ level: 'warn' }, { write: (line) => {
        // Retain only a safe classification, never URLs, session keys or raw traces.
        try {
          const entry = JSON.parse(line);
          if (entry.msg?.startsWith('Error in uploading')) {
            const code = entry.trace?.match(/\b(ETIMEDOUT|ECONNRESET|EAI_AGAIN|ENOTFOUND|UND_ERR_CONNECT_TIMEOUT)\b/)?.[1];
            this.uploadIssue = sendErrorMessage({ code, message: entry.trace });
          }
        } catch { /* Ignore library diagnostics that are not structured JSON. */ }
      } });
      const socket = makeWASocket({ auth: state, ...(version ? { version } : {}), logger, syncFullHistory: false, markOnlineOnConnect: false, defaultQueryTimeoutMs: 20000, fetchAgent: mediaAgent });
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

  async sendStickerToRecipient(buffer, expectedAccount, animated = false, onProgress = () => {}) {
    return this.deliverToRecipient(expectedAccount, async (socket, jid) => {
      onProgress('prepare');
      await socket.sendMessage(jid, { sticker: buffer, isAnimated: animated, width: 512, height: 512 }, {
        mediaUploadTimeoutMs: 15000,
        upload: async (...args) => {
          onProgress('upload');
          const result = await socket.waUploadToServer(...args);
          onProgress('delivery');
          return result;
        }
      });
    });
  }

  async sendSoundStickerToRecipient(input, expectedAccount, onProgress = () => {}) {
    const { sendNativeSoundSticker } = await import('./sound-protocol.mjs');
    return this.deliverToRecipient(expectedAccount, (socket, jid) => sendNativeSoundSticker(socket, jid, input, onProgress));
  }

  async deliverToRecipient(expectedAccount, operation) {
    const { jidNormalizedUser } = await import('baileys');
    const socket = this.socket;
    if (!socket || this.state.status !== 'connected' || this.state.number !== expectedAccount) throw new AppError('WhatsApp connection changed. Reconnect and try again.', 409);
    const senderJid = jidNormalizedUser(socket.user?.id || '');
    if (!senderJid.endsWith('@s.whatsapp.net') || senderJid.split('@')[0] !== expectedAccount) throw new AppError('Could not verify the linked sender account.', 409);
    const timeout = new AppError('WhatsApp did not finish sending within 60 seconds. The connection was stopped. Check the recipient chat, then reconnect before retrying.', 504);
    timeout.stopBatch = true;
    this.uploadIssue = null;
    try {
      return await withDeadline(operation(socket, RECIPIENT_JID), this.sendTimeoutMs, timeout, () => {
        // Close this socket so a timed-out operation cannot later relay a message.
        if (this.socket === socket) {
          ++this.generation;
          this.socket = null;
          this.state = { status: 'disconnected', qr: null, number: null, error: timeout.message };
        }
        socket.end(new Error('Sticker send deadline exceeded'));
      });
    } catch (error) {
      if (error === timeout) throw error;
      const failure = new AppError(this.uploadIssue || sendErrorMessage(error), 502);
      failure.stopBatch = true;
      throw failure;
    }
  }
}
