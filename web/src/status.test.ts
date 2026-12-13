import assert from 'node:assert/strict';
import { test } from 'node:test';
import { outcomeText, statusText } from './status.js';

test('a win or loss names who won', () => {
  assert.equal(outcomeText({ result: '1-0', reason: 'checkmate' }, 'white'), 'Checkmate. You win.');
  assert.equal(
    outcomeText({ result: '1-0', reason: 'checkmate' }, 'black'),
    'Checkmate. Maia wins.',
  );
  assert.equal(outcomeText({ result: '0-1', reason: 'checkmate' }, 'black'), 'Checkmate. You win.');
});

test('a draw names its rule', () => {
  assert.equal(
    outcomeText({ result: '1/2-1/2', reason: 'threefold repetition' }, 'white'),
    'Threefold repetition. Draw.',
  );
});

test('a play-out the player ended says so', () => {
  assert.equal(
    outcomeText({ result: '*', reason: 'ended by the player' }, 'white'),
    'Ended by you',
  );
});

test('the status follows the turn and the wait for Maia', () => {
  assert.equal(statusText(null, 'white', 'white', false), 'Your move');
  assert.equal(statusText(null, 'white', 'white', true), 'Maia is thinking…');
  assert.equal(statusText(null, 'white', 'black', false), 'Maia is thinking…');
});
