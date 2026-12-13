import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError } from './api.js';
import { NO_ANSWER } from './connection.js';
import { afterReloadFailure } from './reload.js';

// The app's answer for a tab whose play-out it does not have, from `find` in src/chess_opening_plans/app.py.
const gone = new ApiError(404, 'No play-out for this tab. It may have been lost on a restart.');

test('a play-out the server no longer has sends the page to setup with no message', () => {
  assert.deepEqual(afterReloadFailure(gone), { keepAsking: false, shown: false });
});

test('a request with no answer keeps the page asking, with the failure shown', () => {
  const noAnswer = new ApiError(NO_ANSWER, 'Lost connection to the app.');
  assert.deepEqual(afterReloadFailure(noAnswer), { keepAsking: true, shown: true });
});

test('any other failure sends the page to setup with its message', () => {
  for (const err of [
    new ApiError(500, 'Internal Server Error'),
    new ApiError(422, 'tab: Field required'),
    new TypeError('Unexpected end of JSON input'),
  ]) {
    assert.deepEqual(afterReloadFailure(err), { keepAsking: false, shown: true }, String(err));
  }
});
