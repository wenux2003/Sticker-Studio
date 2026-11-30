export const COMPRESSION_MODES = Object.freeze({
  balanced: { targetBytes: 500 * 1024, audioKbps: 48 },
  smaller: { targetBytes: 300 * 1024, audioKbps: 32 },
  tiny: { targetBytes: 150 * 1024, audioKbps: 24 }
});

export const VIDEO_PROFILES = Object.freeze([
  { fps: 15, quality: 70, detail: 512 },
  { fps: 15, quality: 50, detail: 512 },
  { fps: 12, quality: 40, detail: 448 },
  { fps: 10, quality: 30, detail: 384 },
  { fps: 8, quality: 22, detail: 320 },
  { fps: 6, quality: 14, detail: 256 },
  { fps: 5, quality: 8, detail: 192 },
  { fps: 4, quality: 3, detail: 128 },
  { fps: 3, quality: 1, detail: 96 }
]);

function weight(profile) {
  return profile.fps * profile.detail ** 1.3 * (profile.quality + 15) ** 0.55;
}

// Measure the real output rather than trusting a source bitrate or file extension.
// Jump toward the budget, then refine skipped profiles to recover visual quality.
export async function fitToBudget(budgetBytes, encode, { maxAttempts = 7 } = {}) {
  let index = 0, oversized = -1, best = null, attempts = 0;
  while (index < VIDEO_PROFILES.length && attempts < maxAttempts) {
    const buffer = await encode(VIDEO_PROFILES[index]);
    attempts++;
    if (buffer.length <= budgetBytes) {
      best = { buffer, profile: VIDEO_PROFILES[index], index, attempts };
      if (index <= oversized + 1) break;
      index = Math.floor((oversized + index) / 2);
    } else {
      oversized = index;
      if (best) {
        if (best.index <= oversized + 1) break;
        index = Math.floor((oversized + best.index) / 2);
      } else {
        const measuredWeight = weight(VIDEO_PROFILES[index]);
        let next = index + 1;
        while (next < VIDEO_PROFILES.length - 1 && buffer.length * weight(VIDEO_PROFILES[next]) / measuredWeight > budgetBytes * 0.9) next++;
        index = next;
      }
    }
  }
  return best ? { ...best, attempts } : null;
}
