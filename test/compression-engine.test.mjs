import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitToBudget, VIDEO_PROFILES } from '../compression-engine.mjs';

test('measured compression keeps a fitting result while probing better-quality profiles', async () => {
  const sizes = [1600, 1200, 850, 620, 420, 250, 160, 90, 50];
  let attempts = 0;
  const result = await fitToBudget(300, async (profile) => { attempts++; return Buffer.alloc(sizes[VIDEO_PROFILES.indexOf(profile)]); });
  assert.ok(result.buffer.length <= 300);
  assert.equal(result.index, 5);
  assert.equal(result.attempts, attempts);
  assert.ok(attempts <= 7);
});

test('an unreachable size target stops within the attempt limit', async () => {
  let attempts = 0;
  const result = await fitToBudget(10, async () => { attempts++; return Buffer.alloc(1000); }, { maxAttempts: 2 });
  assert.equal(result, null); assert.ok(attempts <= 2);
});
