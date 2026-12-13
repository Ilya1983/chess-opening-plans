import assert from 'node:assert/strict';
import { test } from 'node:test';
import { playoutOfAnswer, type PlayoutAnswer } from './playout-answer.js';

const INITIAL = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const answer: PlayoutAnswer = {
  fen: INITIAL,
  startFen: INITIAL,
  turn: 'white',
  playerColor: 'white',
  level: 1500,
  opponentRating: 1500,
  opponentRatingOverride: null,
  legalMoves: [],
  lastMove: null,
  check: false,
  outcome: { result: '*', reason: 'ended by the player' },
  moves: [],
  positions: [{ fen: INITIAL, check: false, legalMoves: [], canContinue: false }],
  canTakeback: false,
  canReroll: false,
  reviewId: null,
  reviews: 'open',
  longestReview: 150,
  nextReviewIn: 20_000,
};

test("the time left to the next review becomes a deadline by the browser's own clock", () => {
  // A browser clock decades off the server's: the server sends only the time left.
  const state = playoutOfAnswer(answer, 1000);
  assert.equal(state.nextReviewAt, 21_000);
  assert.equal('nextReviewIn' in state, false);
  assert.equal(state.longestReview, 150);
  assert.equal(state.fen, INITIAL);
});

test('an answer with no time left gives no deadline', () => {
  assert.equal(playoutOfAnswer({ ...answer, nextReviewIn: null }, 1000).nextReviewAt, null);
});
