export function clampVideoClip(sourceDuration, requestedStart, requestedDuration) {
  if (!Number.isFinite(sourceDuration) || sourceDuration < 0.3) return null;
  const maxStart = Math.max(0, Math.floor((sourceDuration - 0.3) * 10) / 10);
  const start = Math.floor(Math.min(maxStart, Math.max(0, Number(requestedStart) || 0)) * 10) / 10;
  const maxDuration = Math.max(0.3, Math.floor(Math.min(10, sourceDuration - start) * 10 + 1e-7) / 10);
  const duration = Math.min(maxDuration, Math.max(0.3, Number(requestedDuration) || 0.3));
  return { start, duration, maxStart, maxDuration };
}
