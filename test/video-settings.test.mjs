import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampVideoClip } from '../public/video-settings.js';

test('clip controls cannot request ten seconds from an eight-second source', () => {
  assert.deepEqual(clampVideoClip(8, 0, 10), { start: 0, duration: 8, maxStart: 7.7, maxDuration: 8 });
  assert.equal(clampVideoClip(8, 6, 10).duration, 2);
  assert.equal(clampVideoClip(8, 99, 10).duration, 0.3);
  assert.equal(clampVideoClip(60, 0, 60).duration, 10);
  assert.equal(clampVideoClip(Infinity, 0, 5), null);
});
