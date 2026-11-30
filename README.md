# Sticker Studio

Local MVP for an iPhone user, linked to a separate WhatsApp account.

## Current prototype

QR pairing, connection status, persisted local credentials, and session reset. No messages are sent. The Telegram importer and video conversion are not implemented yet.

```powershell
npm.cmd install --cache .npm-cache
npm.cmd start
```

Open http://127.0.0.1:3210 on your computer. Register the spare number in WhatsApp first; an unused SIM alone cannot scan a linked-device QR. In that account on iPhone, use Settings > Linked Devices > Link a Device. No phone number or credentials need to be pasted into chat.

Auth keys live in `data/auth/`, excluded from Git. Treat them like account credentials. The server binds to loopback and rejects foreign Host/Origin headers. This is a local tool, not a deployment-ready public service.

If the connection closes before a QR appears, the server needs outbound HTTPS/WebSocket access to `web.whatsapp.com`. A network-restricted agent sandbox can serve the local page while blocking the WhatsApp connection. Run `npm.cmd start` in your regular VS Code terminal, or launch the server with approved network access. Stop the previous server with Ctrl+C before restarting it.

## Agreed feature scope

- Telegram sticker-pack URL to WhatsApp stickers: static, video and TGS vector conversion.
- Video with its audio to a native WhatsApp sound sticker, contingent on a verified working implementation.
- QR-linked spare WhatsApp account; initially deliver to that account's own chat. Recipient selection is not implemented.

## Telegram import design

No personal Telegram login is required. Create a dedicated bot using Telegram's verified @BotFather. Keep its token on the backend, never in browser code or committed files.

After creating your bot, open `.env` in VS Code, paste the token after `TELEGRAM_BOT_TOKEN=`, and save it. If `.env` is missing, copy `.env.example` to `.env` first. The start command loads this local settings file. Restart the server after changing it. Setting the token prepares the backend; the Telegram import screen is still pending implementation.

Two inputs are planned: paste a `t.me/addstickers/<pack-name>` link, or send/forward an existing sticker to the bot. Telegram's incoming `Sticker` object can include `set_name`; use `getStickerSet` to fetch that pack. A sticker without `set_name` can be imported individually using its `file_id`. Bots cannot automatically read your recent stickers, favorites, or old personal chats. Bot inbox access must be restricted to the configured Telegram user.

The interface should have two clean tabs (Telegram Stickers and Video with Audio), clear previews and selection, and a compact WhatsApp connection indicator. The current QR prototype is only the initial connection screen.

## Sound-sticker investigation

The upstream Baileys protocol checked on November 30, 2026 did not define `audioStickerMessage`:
https://github.com/WhiskeySockets/Baileys/blob/master/WAProto/WAProto.proto

Do not invent protobuf field numbers based on the planning document. A successful send and audible playback on the user's actual iPhone are required to claim support. A silent sticker plus a separate audio message is not the requested feature. Resolve native audio compatibility before implementing the complete editor.

Baileys is unofficial; using a spare account does not remove the possibility of session restrictions or breakage.

## Verification

`npm.cmd test` checks the local HTTP boundary without making a WhatsApp connection. QR pairing and sound-sticker playback require manual verification on the phone.
