const $ = (id) => document.getElementById(id);
let busy = false;
function render(state) {
  const labels = { disconnected: 'Disconnected', connecting: 'Connecting…', 'waiting-for-scan': 'Scan to link', connected: 'Connected' };
  $('status').textContent = labels[state.status] || state.status;
  $('status').dataset.connected = String(state.status === 'connected');
  $('qr').hidden = !state.qr;
  if (state.qr) $('qr').src = state.qr;
  else $('qr').removeAttribute('src');
  $('placeholder').hidden = Boolean(state.qr) || state.status === 'connected';
  $('connected').hidden = state.status !== 'connected';
  $('connected').textContent = state.number ? `Linked to +${state.number}` : '';
  $('error').hidden = !state.error;
  $('error').textContent = state.error || '';
  $('connect').disabled = busy || state.status !== 'disconnected';
  $('connect').textContent = state.status === 'connected' ? 'Account linked' : state.status === 'disconnected' ? 'Generate QR code' : 'Waiting for WhatsApp…';
}
async function request(path, method = 'GET') {
  const response = await fetch(path, { method, headers: { 'X-Sticker-Studio': '1' } });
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
$('connect').addEventListener('click', () => action('/api/connect'));
$('reset').addEventListener('click', () => {
  if (confirm('Unlink this app and remove its saved WhatsApp session?')) action('/api/reset');
});
async function poll() {
  try { render(await request('/api/status')); }
  catch { $('error').textContent = 'Cannot reach the local server. Start it with npm.cmd start.'; $('error').hidden = false; }
}
await poll();
setInterval(() => { if (!busy) poll(); }, 2000);
