import './timeline.js';
const $ = (id) => document.getElementById(id);
let activeJob = false;
const theme = document.createElement('button'); theme.className = 'secondary theme-toggle';
function setTheme(value) { document.documentElement.dataset.theme = value; theme.textContent = value === 'dark' ? 'Light mode' : 'Dark mode'; localStorage.setItem('studio-theme', value); }
setTheme(localStorage.getItem('studio-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
theme.onclick = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
document.querySelector('header').append(theme);

const photoTab = document.createElement('button'); photoTab.className = 'tab'; photoTab.textContent = 'Photos'; photoTab.setAttribute('aria-pressed', 'false');
document.querySelector('.tabs').append(photoTab);
const photoPanel = document.createElement('section'); photoPanel.className = 'workspace'; photoPanel.hidden = true;
photoPanel.innerHTML = '<h2>Photo stickers</h2><p class="small">Send a photo as a sticker, or attach sound to make it a sound sticker.</p><form id="photo-form" class="attachment-form"><label>Photo<input id="photo-file" type="file" accept="image/*" required></label><img id="photo-preview" alt="Selected photo" hidden><label>Audio (optional)<input id="photo-audio" type="file" accept="audio/*"></label><audio id="photo-audio-preview" controls hidden></audio><label>Sound length (0.3–10 seconds)<input id="photo-duration" type="number" min="0.3" max="10" step="0.1" value="5"></label><button class="primary" type="submit">Create & send photo sticker</button></form><p id="photo-error" class="error" hidden></p>';
$('job-panel').before(photoPanel);
photoTab.onclick = () => { $('telegram-panel').hidden = true; $('video-panel').hidden = true; photoPanel.hidden = false; for (const button of document.querySelectorAll('.tabs button')) { button.classList.toggle('active', button === photoTab); button.setAttribute('aria-pressed', String(button === photoTab)); } };
for (const id of ['video-tab', 'telegram-tab']) $(id).addEventListener('click', () => { photoPanel.hidden = true; photoTab.classList.remove('active'); photoTab.setAttribute('aria-pressed', 'false'); });
const telegramAudio = document.createElement('div'); telegramAudio.className = 'attachment-form';
telegramAudio.innerHTML = '<details><summary>Add audio (optional)</summary><label>Audio file (optional)<input id="telegram-audio" type="file" accept="audio/*"></label><audio id="telegram-audio-preview" controls hidden></audio><label>Sound length (0.3–10 seconds)<input id="telegram-duration" type="number" min="0.3" max="10" step="0.1" value="5"></label><button id="send-telegram-audio" class="primary" type="button">Send selected stickers</button><p class="small">Without audio, send up to 30 selected stickers normally. To attach audio, select just one sticker.</p><p id="telegram-audio-error" class="error" hidden></p></details>';
$('pack-results').append(telegramAudio);
const removeAudio = document.createElement('button'); removeAudio.type = 'button'; removeAudio.className = 'text-button'; removeAudio.textContent = 'Remove audio';
$('telegram-audio-preview').after(removeAudio);
removeAudio.onclick = () => { $('telegram-audio').value = ''; $('telegram-audio-preview').pause(); $('telegram-audio-preview').removeAttribute('src'); $('telegram-audio-preview').hidden = true; $('telegram-audio-error').hidden = true; };
function previewFile(input, target, duration) { let objectURL; $(input).addEventListener('change', () => { if (objectURL) URL.revokeObjectURL(objectURL); const file = $(input).files[0]; $(target).hidden = !file; if (file) { objectURL = URL.createObjectURL(file); $(target).src = objectURL; } else $(target).removeAttribute('src'); }); if (duration) $(target).addEventListener('loadedmetadata', () => { if (Number.isFinite($(target).duration)) $(duration).value = Math.max(0.3, Math.min(10, Math.floor($(target).duration * 10) / 10)); }); }
previewFile('photo-file', 'photo-preview'); previewFile('photo-audio', 'photo-audio-preview', 'photo-duration'); previewFile('telegram-audio', 'telegram-audio-preview', 'telegram-duration');
async function compose(form, button, errorId) {
  $(errorId).hidden = true; button.disabled = true; button.classList.add('is-loading');
  try { const response = await fetch('/api/compose', { method: 'POST', headers: { 'X-Sticker-Studio': '1' }, body: form }); const job = await response.json(); if (!response.ok) throw new Error(job.error || 'Could not start the sticker.'); window.dispatchEvent(new CustomEvent('studio-job', { detail: job })); }
  catch (error) { $(errorId).textContent = error.message; $(errorId).hidden = false; }
  finally { button.disabled = activeJob; button.classList.remove('is-loading'); }
}
$('photo-form').onsubmit = (event) => { event.preventDefault(); const form = new FormData(); form.set('photo', $('photo-file').files[0]); if ($('photo-audio').files[0]) form.set('audio', $('photo-audio').files[0]); form.set('duration', $('photo-duration').value); compose(form, event.submitter, 'photo-error'); };
$('send-telegram-audio').onclick = (event) => {
  const checked = [...$('sticker-grid').querySelectorAll('input:checked')];
  $('telegram-audio-error').hidden = true;
  if (!$('telegram-audio').files[0]) { if ($('send-selected').disabled) { $('telegram-audio-error').textContent = 'Select stickers and connect WhatsApp before sending.'; $('telegram-audio-error').hidden = false; } else $('send-selected').click(); return; }
  if (checked.length !== 1) { $('telegram-audio-error').textContent = 'With audio attached, select exactly one sticker. Remove the audio to send a normal batch.'; $('telegram-audio-error').hidden = false; return; }
  const form = new FormData(); form.set('packId', $('pack-results').dataset.packId); form.set('stickerId', checked[0].closest('.sticker-card').dataset.id); form.set('audio', $('telegram-audio').files[0]); form.set('duration', $('telegram-duration').value); compose(form, event.currentTarget, 'telegram-audio-error');
};
window.addEventListener('studio-progress', ({ detail }) => { activeJob = detail.status === 'running'; $('job-panel').classList.toggle('working', activeJob); for (const button of document.querySelectorAll('.attachment-form button')) button.disabled = activeJob; });
const loadingObserver = new MutationObserver(() => { for (const id of ['load-pack', 'send-video', 'connect', 'check-bot']) { const button = $(id); button.classList.toggle('is-loading', /Loading|Preparing|Waiting|Checking/.test(button.textContent)); } });
for (const id of ['load-pack', 'send-video', 'connect', 'check-bot']) loadingObserver.observe($(id), { childList: true, characterData: true, subtree: true });
