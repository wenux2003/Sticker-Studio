# Sticker Studio

Local MVP for an iPhone user, linked to a separate WhatsApp account.

## Delivery destination

All sticker actions now send from the linked WhatsApp account directly to **+94 76 393 7006**, as requested by the user. The destination is fixed in `recipient.mjs`. Telegram batches, photos, and native sound stickers share this route. The backend still verifies that the linked sender has not changed while preparing media and does not accept arbitrary recipient numbers from browser requests. Earlier self-chat test notes below describe the original development setup.

## Current prototype

QR pairing, restored local sessions, Telegram pack previews, sticker selection, static/video/TGS conversion, and queued sending to the linked account’s own WhatsApp chat. Video upload, trimming, and native sound-sticker sending are implemented. Audible playback on the user's iPhone was confirmed on December 1, 2026. Forwarding stickers to the Telegram bot is not implemented yet.

```powershell
npm.cmd install --cache .npm-cache
npm.cmd start
```

Open http://127.0.0.1:3210 on your computer. Register the spare number in WhatsApp first; an unused SIM alone cannot scan a linked-device QR. In that account on iPhone, use Settings > Linked Devices > Link a Device. No phone number or credentials need to be pasted into chat.

Run the start command from this project's folder and leave that terminal open. If Windows blocks port 3210, startup automatically chooses an available loopback port. Open the exact `Sticker Studio: http://127.0.0.1:...` URL printed in the terminal; it may change after a restart. If port 3210 is occupied, startup reports that an instance may already be running instead of starting a duplicate WhatsApp session.

Auth keys live in `data/auth/`, excluded from Git. Treat them like account credentials. The server binds to loopback and rejects foreign Host/Origin headers. This is a local tool, not a deployment-ready public service.

If the connection closes before a QR appears, the server needs outbound HTTPS/WebSocket access to `web.whatsapp.com`. A network-restricted agent sandbox can serve the local page while blocking the WhatsApp connection. Run `npm.cmd start` in your regular VS Code terminal, or launch the server with approved network access. Stop the previous server with Ctrl+C before restarting it.

Before opening a WhatsApp socket, the app checks the current web-client version directly from WhatsApp with an eight-second lookup limit. This addresses server rejection (405) when the library's bundled version becomes outdated. If the lookup is unavailable, the library default is retained; a subsequent version rejection is explained without deleting saved credentials.

## Agreed feature scope

- Telegram sticker-pack URL to WhatsApp stickers: static, video and TGS vector conversion.
- Video with its audio to a native WhatsApp sound sticker, contingent on a verified working implementation.
- QR-linked spare WhatsApp account; initially deliver to that account's own chat. Recipient selection is not implemented.

## Telegram import design

No personal Telegram login is required. Create a dedicated bot using Telegram's verified @BotFather. Keep its token on the backend, never in browser code or committed files.

After creating your bot, open `.env` in VS Code, paste the token after `TELEGRAM_BOT_TOKEN=`, and save it. If `.env` is missing, copy `.env.example` to `.env` first. The start command loads this local settings file. Restart the server after changing it.

In the Telegram Stickers tab, paste a `t.me/addstickers/...` link, click Preview pack, select up to 30 stickers, and click Send to my WhatsApp. For a first test select a single sticker, then check the linked account’s own chat on your phone. Video and vector stickers load looping animated WebP previews as they scroll into view; thumbnails remain visible during conversion or if an animation fails. Pause/Play previews controls motion, and reduced-motion preferences default to paused. Offscreen previews switch back to thumbnails. Conversion concurrency is limited to two and a bounded memory cache avoids repeated work. Previewing never sends messages.

The server converts static images with Sharp, Telegram WebM stickers with FFmpeg/libvpx/libwebp, and gzipped TGS animations with a locally bundled dotLottie WASM renderer before FFmpeg encoding. Outputs use a 512×512 canvas, preserve transparency, and enforce 100 KB static / 500 KB animated limits. Complex unsupported assets fail with a visible error rather than silently becoming static. Each batch is paced and is never retried automatically; pacing does not guarantee protection against account restrictions.

Every converted sticker includes pack name `ῳɛŋųҳ` and publisher `ֆȶɨƈӄɛʀ ֆȶʊɖɨօ` in its WebP EXIF metadata before sending, so WhatsApp can show both parts without repeating the full brand name. This is the sticker information shown in WhatsApp, rather than a caption or a visual label on the artwork. Static and animated outputs use these same fields, preserve the Telegram emoji, and are checked against the size limits after metadata is added. Re-send a sticker to test the new information on your iPhone.

Sending is triggered only by the web app’s Send button. The backend accepts sticker IDs from loaded packs and routes them to the configured recipient in `recipient.mjs`; it does not accept a recipient number from requests. Tokens and Telegram file URLs stay on the backend. Temporary conversion files are removed after use; the in-memory pack list is cleared when the server restarts.

Batch progress shows the current sticker, download/conversion/send stage, and elapsed time. Upload attempts time out after 15 seconds per host; the overall WhatsApp send has a 60-second deadline and closes its socket on timeout. A send failure stops the rest of the batch rather than retrying an uncertain delivery. Reconnect and check your own chat before trying again. Animation conversion has a shared 45-second budget across compression attempts. A bounded 16 MB memory cache reuses successful conversions during the current server session.

Media uploads use a reusable IPv4 HTTPS agent because the default dual-stack connection to WhatsApp’s media host stalled during local troubleshooting. The WhatsApp Web socket keeps its normal connection settings.

Pack links are supported now. Sending/forwarding an existing sticker to the bot is planned: Telegram's incoming `Sticker` object can include `set_name` to fetch that pack. A sticker without `set_name` can be imported individually using its `file_id`. Bots cannot automatically read your recent stickers, favorites, or old personal chats. Bot inbox access must be restricted to the configured Telegram user before implementing this feature.

The interface defaults to Video with Audio, with Telegram Stickers alongside it and a compact WhatsApp connection indicator.

## Video with Audio

The compact interface includes a single-track trim timeline synchronized with numeric clip controls: drag the coral start/end handles to resize the selection, drag the highlighted section to move it, or drag the playhead to scrub. Play/pause, mute, and current/total time appear alongside it. Arrow keys adjust focused handles by 0.1 seconds (Shift for one second); selection remains within the source and the ten-second limit. Light/dark themes persist, loading indicators animate, and reduced-motion preferences are respected. The Photos tab sends an image alone as a branded static sticker or combines it with an uploaded audio file as a native sound sticker. Telegram packs include an attachment section: select exactly one sticker, choose audio, and send it as a sound sticker. Animated Telegram sources loop to the selected audio length. Attachment jobs share the existing self-chat queue and local cleanup; total multipart uploads are capped at 60 MB.

Choose an MP4, MOV, or WebM video with original sound (up to 60 MB), choose a start time and a 0.3–10 second clip, and choose whole-frame containment or center crop. Preview the clip, then click Create & send sound sticker. The backend prepares branded animated WebP and duration-matched Ogg/Opus audio and sends one native sticker message with embedded audio. No separate voice note is sent. The shared queue prevents Telegram and video jobs from overlapping; uploaded source files and temporary conversion files are removed when the job finishes.

Clip controls limit the requested length to the available source duration. If a busy clip is too large, the encoder progressively reduces frame rate, quality, and visual detail while retaining a 512×512 canvas and the full requested section. Audio remains aligned to the encoded animation. The result reports when detail was reduced; choosing a shorter section can preserve more detail. Size checks include the custom sticker metadata.

The size engine offers Balanced (500 KB), Smaller (300 KB, default), and Tiny (150 KB). Targets cover the animation and original sound together, including the custom WebP metadata; transport encryption and WhatsApp message overhead are additional. The engine measures the encoded audio first, reserves its bytes, and searches visual profiles against the remaining budget. Real output sizes guide the next profile, with refinement to recover quality when possible and a maximum of seven visual attempts. Smaller modes also use lower Opus bitrates. The final actual media size must meet the selected target before sending, and the result shows animation, audio, and total sizes. It retains clip length rather than silently trimming to meet a target.

Animations are encoded as independent still WebP frames and assembled with full-canvas replacement, no alpha blending, and background disposal. This avoids relying on `libwebp_anim` partial-frame optimizations implicated in stale-block artifacts on PC clients. Both Telegram animations and sound stickers use this path. Regression tests check frame dimensions/flags, cleared transparent pixels, clip timing, size budgets, and audio alignment. Actual WhatsApp PC playback still requires a newly generated sticker to be checked on the affected client.

Baileys 7.0.0-rc14 lacks the sound-sticker fields, so `sound-protocol.mjs` adds the native envelope only to explicitly marked sound-sticker messages. Its layout and audio streaming sidecar are informed by the MIT-licensed implementation in [coelhobugado/whatsapp-figurinhas-com-som](https://github.com/coelhobugado/whatsapp-figurinhas-com-som/blob/main/src/sound-sticker.ts). Attribution and license are preserved in `LICENSE.sound-sticker`. Ordinary sticker/text serialization is tested to remain unchanged.

This uses an experimental, reverse-engineered format: Message.134 → FutureProofMessage.1 → Message.26 → StickerMessage.26 AudioMessage. On December 1, 2026 a two-second animated test with an 880 Hz tone was processed and sent through the upload endpoint in 6.6 seconds; the user confirmed audible playback on their iPhone. This verifies the current linked account and device, rather than every WhatsApp version. Open your own chat and tap the sticker's sound icon to play. Videos without a usable audio track fail with a visible error.

Baileys is unofficial; using a spare account does not remove the possibility of session restrictions or breakage.

## Verification

`npm.cmd test` checks the local HTTP boundary, Telegram error redaction and pack parsing, queue/account restrictions, static/vector/video conversion, audio/video duration alignment, upload limits, sound-envelope serialization, linked-device copies, audio sidecar verification, and ordinary-message compatibility. Tests do not connect to Telegram or WhatsApp. Actual playback requires device verification.
