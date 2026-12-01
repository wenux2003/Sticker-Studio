import { clampVideoClip } from './video-settings.js';

const $ = (id) => document.getElementById(id);
const video = $('video-preview');
const timeline = document.createElement('section'); timeline.className = 'video-timeline';
timeline.innerHTML = '<div class="timeline-times"><output id="timeline-clock">00:00.00 / 00:00.00</output><span id="timeline-length">Choose a video</span></div><div class="timeline-controls"><button id="timeline-play" type="button" aria-label="Play selected clip">▶</button><div id="timeline-track" class="timeline-track"><div class="timeline-rail"></div><div id="timeline-selection" class="timeline-selection" title="Drag to move the selected clip"></div><button id="timeline-start" class="timeline-handle" data-handle="start" type="button" role="slider" aria-label="Clip start"></button><button id="timeline-end" class="timeline-handle" data-handle="end" type="button" role="slider" aria-label="Clip end"></button><button id="timeline-head" class="timeline-head" data-handle="head" type="button" role="slider" aria-label="Playback position"></button></div><button id="timeline-mute" type="button" aria-label="Mute video">♪</button></div><p class="small">Drag the coral handles to trim. Drag the highlighted section to move it. Up to 10 seconds.</p>';
document.querySelector('.trim-fields').before(timeline);
const track = $('timeline-track');
let drag = null;
function duration() { return Number.isFinite(video.duration) ? video.duration : 0; }
function selection() { const start = Number($('video-start').value); return { start, end: Math.min(duration(), start + Number($('video-duration').value)) }; }
export function timeLabel(value) { const centiseconds = Math.max(0, Math.round((value || 0) * 100)); return `${String(Math.floor(centiseconds / 6000)).padStart(2, '0')}:${String(Math.floor(centiseconds / 100) % 60).padStart(2, '0')}.${String(centiseconds % 100).padStart(2, '0')}`; }
function paint() {
  const total = duration(), { start, end } = selection();
  const percent = (time) => `${total ? time / total * 100 : 0}%`;
  $('timeline-start').style.left = percent(start); $('timeline-end').style.left = percent(end); $('timeline-head').style.left = percent(video.currentTime);
  $('timeline-selection').style.left = percent(start); $('timeline-selection').style.width = percent(Math.max(0, end - start));
  $('timeline-clock').textContent = `${timeLabel(video.currentTime)} / ${timeLabel(total)}`;
  $('timeline-length').textContent = total ? `${timeLabel(start)} – ${timeLabel(end)} · ${(end - start).toFixed(1)}s selected` : 'Choose a video';
  $('timeline-play').textContent = video.paused ? '▶' : '❚❚'; $('timeline-play').setAttribute('aria-label', video.paused ? 'Play selected clip' : 'Pause video');
  for (const [name, value] of [['start', start], ['end', end], ['head', video.currentTime]]) {
    const handle = $('timeline-' + name); handle.disabled = !total;
    handle.setAttribute('aria-valuemin', '0'); handle.setAttribute('aria-valuemax', String(total)); handle.setAttribute('aria-valuenow', String(value)); handle.setAttribute('aria-valuetext', timeLabel(value));
  }
  $('timeline-play').disabled = !total;
}
function change(start, end, seek = start) {
  const clip = clampVideoClip(duration(), Math.round(start * 10) / 10, Math.round((end - start) * 10) / 10);
  if (!clip) return;
  $('video-start').value = clip.start; $('video-duration').value = clip.duration;
  $('video-start').dispatchEvent(new Event('change')); video.currentTime = Math.max(0, Math.min(duration(), seek)); paint();
}
function position(event) { const rect = track.getBoundingClientRect(); return Math.max(0, Math.min(duration(), (event.clientX - rect.left) / rect.width * duration())); }
track.addEventListener('pointerdown', (event) => {
  if (duration() < 0.3) return;
  const { start, end } = selection();
  const type = event.target.dataset.handle || (event.target.id === 'timeline-selection' ? 'selection' : 'head');
  drag = { type, start, end, origin: position(event) }; video.pause(); track.setPointerCapture(event.pointerId); event.preventDefault();
  if (type === 'head') { video.currentTime = position(event); paint(); }
});
track.addEventListener('pointermove', (event) => {
  if (!drag) return;
  const time = position(event), { start, end } = selection();
  if (drag.type === 'start') change(Math.max(0, end - 10, Math.min(end - 0.3, time)), end);
  else if (drag.type === 'end') change(start, Math.min(duration(), start + 10, Math.max(start + 0.3, time)), time);
  else if (drag.type === 'selection') { const length = drag.end - drag.start; const next = Math.max(0, Math.min(duration() - length, drag.start + time - drag.origin)); change(next, next + length); }
  else { video.currentTime = time; paint(); }
});
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) track.addEventListener(event, () => { drag = null; });
for (const name of ['start', 'end', 'head']) $('timeline-' + name).addEventListener('keydown', (event) => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || !duration()) return;
  event.preventDefault(); const { start, end } = selection(); const current = name === 'start' ? start : name === 'end' ? end : video.currentTime;
  const time = event.key === 'Home' ? 0 : event.key === 'End' ? duration() : current + (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 1 : 0.1);
  if (name === 'start') change(Math.max(0, end - 10, Math.min(end - 0.3, time)), end);
  else if (name === 'end') change(start, Math.min(duration(), start + 10, Math.max(start + 0.3, time)));
  else video.currentTime = Math.max(0, Math.min(duration(), time)); paint();
});
$('timeline-play').onclick = async () => { if (!video.paused) video.pause(); else { const { start, end } = selection(); if (video.currentTime < start || video.currentTime >= end - 0.05) video.currentTime = start; try { await video.play(); } catch { $('timeline-length').textContent = 'Video preview unavailable in this browser.'; } } };
$('timeline-mute').onclick = () => { video.muted = !video.muted; $('timeline-mute').textContent = video.muted ? '×♪' : '♪'; $('timeline-mute').setAttribute('aria-label', video.muted ? 'Unmute video' : 'Mute video'); };
for (const event of ['loadedmetadata', 'timeupdate', 'seeking', 'play', 'pause', 'emptied', 'durationchange']) video.addEventListener(event, paint);
for (const id of ['video-start', 'video-duration']) $(id).addEventListener('change', paint);
paint();
