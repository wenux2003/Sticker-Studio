const $ = (id) => document.getElementById(id);
let busy = false, connected = false, pack = null, sending = false, jobRunning = false;
const selected = new Set();
function render(state) {
  connected = state.status === 'connected';
  const labels = { disconnected: 'WhatsApp disconnected', connecting: 'Connecting…', 'waiting-for-scan': 'Scan to link WhatsApp', connected: 'WhatsApp connected' };
  $('status').textContent = labels[state.status] || state.status;
  $('status').dataset.connected = String(connected);
  $('qr').hidden = !state.qr;
  if (state.qr) $('qr').src = state.qr;
  else $('qr').removeAttribute('src');
  $('placeholder').hidden = Boolean(state.qr) || connected;
  $('connected').hidden = !connected;
  $('connected').textContent = state.number ? `Linked to +${state.number}` : '';
  $('error').hidden = !state.error;
  $('error').textContent = state.error || '';
  $('connect').disabled = busy || state.status !== 'disconnected';
  $('connect').textContent = connected ? 'Account linked' : state.status === 'disconnected' ? 'Generate QR code' : 'Waiting for WhatsApp…';
  updateSelection();
}
async function request(path, method = 'GET', body) {
  const response = await fetch(path, { method, headers: { 'X-Sticker-Studio': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed.');
  return data;
}
async function action(path) {
  busy = true; $('connect').disabled = true; $('reset').disabled = true;
  try { render(await request(path, 'POST')); }
  catch (error) { $('error').textContent = error.message; $('error').hidden = false; }
  finally { busy = false; $('reset').disabled = false; await poll(); }
}
$('manage-connection').addEventListener('click', () => $('connection-dialog').showModal());
$('close-connection').addEventListener('click', () => $('connection-dialog').close());
$('connect').addEventListener('click', () => action('/api/connect'));
$('reset').addEventListener('click', () => {
  if (confirm('Unlink this app and remove its saved WhatsApp session?')) action('/api/reset');
});
for (const tab of ['telegram', 'video']) {
  $(tab + '-tab').addEventListener('click', () => {
    for (const current of ['telegram', 'video']) {
      $(current + '-panel').hidden = current !== tab;
      $(current + '-tab').classList.toggle('active', current === tab);
      $(current + '-tab').setAttribute('aria-pressed', String(current === tab));
    }
  });
}
async function checkBot() {
  $('check-bot').disabled = true; $('bot-status').textContent = 'Checking Telegram bot…';
  try { const state = await request('/api/telegram/status'); $('bot-status').textContent = `Bot connected · @${state.username}`; }
  catch (error) { $('bot-status').textContent = error.message; }
  finally { $('check-bot').disabled = false; }
}
$('check-bot').addEventListener('click', checkBot);
function showPackError(message) { $('pack-error').textContent = message; $('pack-error').hidden = !message; }
function updateSelection() {
  $('selection-count').textContent = `${selected.size} selected${!connected ? ' · Connect WhatsApp to send' : ''}`;
  $('send-selected').disabled = !connected || !selected.size || sending || jobRunning;
}
function renderPack() {
  selected.clear(); $('sticker-grid').replaceChildren();
  $('pack-title').textContent = pack.title;
  $('pack-count').textContent = `${pack.stickers.length} stickers · Choose up to 30`;
  for (const sticker of pack.stickers) {
    const card = document.createElement('label'); card.className = 'sticker-card';
    const check = document.createElement('input'); check.type = 'checkbox'; check.setAttribute('aria-label', `Select ${sticker.emoji || 'sticker'} (${sticker.kind})`);
    check.addEventListener('change', () => {
      if (check.checked && selected.size >= 30) { check.checked = false; showPackError('You can send up to 30 stickers in one batch.'); return; }
      if (check.checked) selected.add(sticker.id); else selected.delete(sticker.id);
      showPackError(''); updateSelection();
    });
    const img = document.createElement('img'); img.src = sticker.thumbnail; img.loading = 'lazy'; img.alt = sticker.emoji || 'Sticker preview';
    img.addEventListener('error', () => { img.removeAttribute('src'); img.alt = `${sticker.emoji || 'Sticker'} · Preview unavailable`; }, { once: true });
    const meta = document.createElement('div'); meta.className = 'sticker-meta';
    const emoji = document.createElement('span'); emoji.className = 'sticker-emoji'; emoji.textContent = sticker.emoji;
    const kind = document.createElement('span'); kind.textContent = { static: 'Static', video: 'Animated', vector: 'Vector' }[sticker.kind];
    meta.append(emoji, kind); card.append(check, img, meta); card.dataset.id = sticker.id; $('sticker-grid').append(card);
  }
  $('empty-state').hidden = true; $('pack-results').hidden = false; updateSelection();
}
$('pack-form').addEventListener('submit', async (event) => {
  event.preventDefault(); showPackError(''); $('load-pack').disabled = true; $('load-pack').textContent = 'Loading…';
  try { pack = await request('/api/telegram/import', 'POST', { link: $('pack-link').value }); renderPack(); }
  catch (error) { showPackError(error.message); }
  finally { $('load-pack').disabled = false; $('load-pack').textContent = 'Preview pack'; }
});
$('select-all').addEventListener('click', () => {
  selected.clear();
  for (const [index, card] of [...$('sticker-grid').children].entries()) { card.querySelector('input').checked = index < 30; if (index < 30) selected.add(card.dataset.id); }
  updateSelection();
});
$('clear-selection').addEventListener('click', () => { selected.clear(); for (const check of $('sticker-grid').querySelectorAll('input')) check.checked = false; updateSelection(); });
function renderJob(job) {
  if (!job) return;
  jobRunning = job.status === 'running';
  $('job-panel').hidden = false;
  $('job-title').textContent = jobRunning ? 'Bringing your stickers into WhatsApp…' : job.status === 'completed' ? 'Stickers sent to your own chat' : job.processed < job.total ? 'Batch stopped' : 'Batch finished with a problem';
  $('job-progress').max = job.total; $('job-progress').value = job.processed;
  const stages = { download: 'Downloading from Telegram', convert: 'Preparing sticker', send: 'Sending to WhatsApp', pause: 'Pausing briefly' };
  if (job.stage === 'send') stages.send = { prepare: 'Preparing WhatsApp delivery', upload: 'Uploading to WhatsApp', delivery: 'Delivering to your own chat' }[job.sendPhase] || stages.send;
  const elapsed = Math.max(0, Math.round(((job.finishedAt || Date.now()) - (job.startedAt || Date.now())) / 1000));
  const stepElapsed = Math.max(0, Math.round((Date.now() - (job.stageStartedAt || Date.now())) / 1000));
  $('job-detail').textContent = jobRunning
    ? `${job.sent} of ${job.total} sent · Sticker ${job.currentIndex}/${job.total}: ${stages[job.stage] || 'Working'} (${stepElapsed}s) · Total ${elapsed}s`
    : `${job.sent} of ${job.total} sent in ${elapsed}s.${job.processed < job.total ? ` ${job.total - job.processed} not attempted.` : ''} Open the linked account’s own chat to check them.`;
  $('job-errors').replaceChildren();
  for (const error of job.errors) { const li = document.createElement('li'); li.textContent = error.message; $('job-errors').append(li); }
  if (!jobRunning) { selected.clear(); for (const check of $('sticker-grid').querySelectorAll('input')) check.checked = false; }
  updateSelection();
}
$('send-selected').addEventListener('click', async () => {
  if (!pack || sending || jobRunning) return;
  sending = true; updateSelection(); showPackError('');
  try { renderJob(await request('/api/send', 'POST', { packId: pack.id, ids: [...selected] })); }
  catch (error) { showPackError(error.message); }
  finally { sending = false; updateSelection(); }
});
async function poll() {
  try { render(await request('/api/status')); }
  catch { $('status').textContent = 'Server unavailable'; connected = false; updateSelection(); }
  if (jobRunning) { try { renderJob(await request('/api/send/status')); } catch { $('job-detail').textContent = 'Cannot check progress. Check your WhatsApp chat before retrying.'; } }
}
await poll();
checkBot();
try { renderJob(await request('/api/send/status')); } catch { /* No active batch. */ }
setInterval(() => { if (!busy) poll(); }, 2000);
