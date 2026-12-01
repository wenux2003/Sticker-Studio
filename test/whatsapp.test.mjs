import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectionErrorMessage, sendErrorMessage, resolveWebVersion } from '../whatsapp.mjs';

test('blocked network errors explain how to launch outside the sandbox', () => {
  assert.match(connectionErrorMessage({ data: { code: 'EACCES' } }), /regular VS Code terminal/);
  assert.match(connectionErrorMessage({ cause: { code: 'EPERM' } }), /Network access/);
});

test('upload failures explain the failing stage without exposing upload credentials', () => {
  assert.match(sendErrorMessage({ message: 'Media upload failed on all hosts https://private.example?auth=secret' }), /could not upload/);
  assert.match(sendErrorMessage({ code: 'ETIMEDOUT', message: 'private token' }), /timed out/);
  assert.doesNotMatch(sendErrorMessage({ message: 'https://private.example?auth=secret' }), /secret|private/);
});

test('disconnect messages distinguish connectivity from session logout without exposing error details', () => {
  assert.match(connectionErrorMessage({ data: { code: 'ENOTFOUND' } }), /internet connection/);
  assert.match(connectionErrorMessage({}, true), /Session logged out/);
  assert.equal(connectionErrorMessage({ message: 'private credentials', data: { secret: 'secret' } }), 'Connection closed. Try connecting again.');
});

test('connection uses a validated live web version and tolerates an offline endpoint', async () => {
  assert.deepEqual(await resolveWebVersion(async (options) => { assert.ok(options.signal); return { isLatest: true, version: [2, 3000, 1056643362] }; }), [2, 3000, 1056643362]);
  assert.equal(await resolveWebVersion(async () => { throw new Error('offline'); }), undefined);
  assert.equal(await resolveWebVersion(async () => ({ isLatest: true, version: [2, 'bad', 4] })), undefined);
  assert.match(connectionErrorMessage({ output: { statusCode: 405 } }), /saved session has been kept/);
});
