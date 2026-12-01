const nodes = new Map();
let enabled = !matchMedia('(prefers-reduced-motion: reduce)').matches;
let active = 0;
const waiting = [];
const toggle = document.createElement('button'); toggle.type = 'button'; toggle.className = 'secondary';
function label() { toggle.textContent = enabled ? 'Pause previews' : 'Play previews'; toggle.setAttribute('aria-pressed', String(enabled)); }
label(); document.querySelector('.selection-actions').prepend(toggle);
async function load(img, state) {
  if (state.loading || state.url || !state.visible || !enabled) return;
  state.loading = true;
  if (active >= 2) await new Promise((resolve) => waiting.push(resolve)); else active++;
  try {
    if (!img.isConnected || !state.visible || !enabled) return;
    img.closest('.sticker-card').setAttribute('aria-busy', 'true');
    const response = await fetch(`${state.thumbnail}?animated=1`, { signal: state.controller.signal });
    if (!response.ok) throw new Error('Animation unavailable');
    const blob = await response.blob();
    if (!img.isConnected) return;
    state.url = URL.createObjectURL(blob);
    if (state.visible && enabled) img.src = state.url;
  } catch (error) {
    if (error.name !== 'AbortError') img.title = 'Live preview unavailable. This thumbnail can still be selected.';
  } finally {
    state.loading = false; img.closest('.sticker-card')?.removeAttribute('aria-busy');
    const next = waiting.shift(); if (next) next(); else active--;
  }
}
const observer = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    const img = entry.target, state = nodes.get(img); if (!state) continue;
    state.visible = entry.isIntersecting;
    if (state.visible && enabled) { if (state.url) img.src = state.url; else load(img, state); }
    else img.src = state.thumbnail;
  }
}, { rootMargin: '80px' });
toggle.onclick = () => {
  enabled = !enabled; label();
  for (const [img, state] of nodes) {
    if (enabled && state.visible) { if (state.url) img.src = state.url; else load(img, state); }
    else img.src = state.thumbnail;
  }
};
export function resetLivePreviews() {
  observer.disconnect();
  for (const state of nodes.values()) { state.controller.abort(); if (state.url) URL.revokeObjectURL(state.url); }
  nodes.clear();
}
export function observeLivePreview(img, sticker) {
  if (sticker.kind === 'static') return;
  nodes.set(img, { thumbnail: sticker.thumbnail, visible: false, loading: false, url: null, controller: new AbortController() });
  observer.observe(img);
}
