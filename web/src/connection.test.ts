import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PlayoutState } from './api.js';
import { NO_ANSWER, linkAfterFailure, linkNotice, recheck, restartSettings } from './connection.js';

const NAJDORF = 'rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N1B3/PPP2PPP/R2QKB1R b KQkq - 1 6';
const AFTER_E5 = 'rnbqkb1r/1p3ppp/p2p1n2/4p3/3NP3/2N1B3/PPP2PPP/R2QKB1R w KQkq - 0 7';

// A play-out from the Najdorf as Black at 1600 against an opponent rating of 1800, one move in.
const playout: PlayoutState = {
  fen: AFTER_E5,
  startFen: NAJDORF,
  turn: 'white',
  playerColor: 'black',
  level: 1600,
  opponentRating: 1800,
  opponentRatingOverride: 1800,
  legalMoves: [],
  lastMove: 'e7e5',
  check: false,
  outcome: null,
  moves: [{ uci: 'e7e5', san: 'e5', by: 'player' }],
  positions: [
    { fen: NAJDORF, check: false, legalMoves: ['e7e5'], canContinue: false },
    { fen: AFTER_E5, check: false, legalMoves: [], canContinue: false },
  ],
  canTakeback: true,
  canReroll: false,
  reviewId: null,
  reviews: null,
  longestReview: null,
  nextReviewAt: null,
};

test('a restart from the start position keeps the color, level, and opponent rating', () => {
  assert.deepEqual(restartSettings(playout), {
    fen: NAJDORF,
    color: 'black',
    level: 1600,
    opponentRating: 1800,
  });
  const noOverride = { ...playout, opponentRating: 1600, opponentRatingOverride: null };
  assert.equal(restartSettings(noOverride).opponentRating, null);
});

test('a request the server never answered means the connection is lost', () => {
  assert.deepEqual(linkAfterFailure(NO_ANSWER, playout), { kind: 'lost' });
  assert.deepEqual(linkAfterFailure(NO_ANSWER, null), { kind: 'lost' });
});

test('a play-out the server no longer has is gone, with a restart from its start position', () => {
  assert.deepEqual(linkAfterFailure(404, playout), {
    kind: 'gone',
    restart: restartSettings(playout),
  });
});

test('other refusals are ordinary errors', () => {
  assert.equal(linkAfterFailure(409, playout), null);
  assert.equal(linkAfterFailure(400, null), null);
  // Without a play-out on the page there is nothing to restart.
  assert.equal(linkAfterFailure(404, null), null);
});

test('once the app answers again, only a play-out on screen is checked with the server', () => {
  assert.deepEqual(recheck('playout', playout, false), { kind: 'shown', playout });
  // While Start is out there is no play-out to check.
  assert.deepEqual(recheck('playout', null, false), { kind: 'nothing' });
  // Back to setup keeps the play-out, but setup and the editor do not depend on it.
  assert.deepEqual(recheck('setup', playout, false), { kind: 'nothing' });
  assert.deepEqual(recheck('editor', playout, false), { kind: 'nothing' });
});

test("once the app answers again, a reload's request for the play-out is sent again", () => {
  assert.deepEqual(recheck('playout', null, true), { kind: 'reload' });
});

test('the notice says what happened and offers the restart only when the play-out is gone', () => {
  assert.equal(linkNotice({ kind: 'online' }), null);
  assert.deepEqual(linkNotice({ kind: 'lost' }), {
    text: 'Lost connection to the app. Trying to reconnect…',
    offerRestart: false,
  });
  assert.deepEqual(linkNotice({ kind: 'gone', restart: restartSettings(playout) }), {
    text: 'The app restarted, and the play-out is gone.',
    offerRestart: true,
  });
});
