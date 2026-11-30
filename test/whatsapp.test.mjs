import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connectionErrorMessage } from '../whatsapp.mjs';

test('blocked network errors explain how to launch outside the sandbox', () => {
  assert.match(connectionErrorMessage({ data: { code: 'EACCES' } }), /regular VS Code terminal/);
  assert.match(connectionErrorMessage({ cause: { code: 'EPERM' } }), /Network access/);
});

test('disconnect messages distinguish connectivity from session logout without exposing error details', () => {
  assert.match(connectionErrorMessage({ data: { code: 'ENOTFOUND' } }), /internet connection/);
  assert.match(connectionErrorMessage({}, true), /Session logged out/);
  assert.equal(connectionErrorMessage({ message: 'private credentials', data: { secret: 'secret' } }), 'Connection closed. Try connecting again.');
});
