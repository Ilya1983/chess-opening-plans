import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moveTarget, type PlayoutLike, type SetupLike } from './move-target.js';

const INITIAL = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const AFTER_E4_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';

const setup: SetupLike = { fen: INITIAL, legalMoves: ['e2e4', 'd2d4'], turn: 'white' };

// White played e4, Maia replied e5: three positions, the player moves in the first and the last.
const playout: PlayoutLike = {
  playerColor: 'white',
  moves: [{ uci: 'e2e4' }, { uci: 'e7e5' }],
  positions: [
    { fen: INITIAL, legalMoves: ['e2e4', 'd2d4'] },
    { fen: AFTER_E4, legalMoves: [] },
    { fen: AFTER_E4_E5, legalMoves: ['g1f3', 'd2d4'] },
  ],
};

test('a move in setup goes to the setup board, for whoever is to move', () => {
  assert.deepEqual(moveTarget('setup', setup, playout, 2), {
    kind: 'setup',
    fen: INITIAL,
    legalMoves: ['e2e4', 'd2d4'],
    turn: 'white',
  });
});

test('a move in the piece editor goes to the editor, even with a play-out kept', () => {
  // Back to setup keeps the play-out, so the editor can open while one exists.
  assert.deepEqual(moveTarget('editor', setup, playout, 2), { kind: 'editor' });
  assert.deepEqual(moveTarget('editor', null, null, 0), { kind: 'editor' });
});

test('a move in the latest play-out position goes to the play-out with no ply', () => {
  assert.deepEqual(moveTarget('playout', setup, playout, 2), {
    kind: 'playout',
    fen: AFTER_E4_E5,
    legalMoves: ['g1f3', 'd2d4'],
    turn: 'white',
    ply: undefined,
  });
});

test('a move in an earlier play-out position carries the ply and position it was made from', () => {
  assert.deepEqual(moveTarget('playout', setup, playout, 0), {
    kind: 'playout',
    fen: INITIAL,
    legalMoves: ['e2e4', 'd2d4'],
    turn: 'white',
    ply: 0,
  });
});

test('a move with nothing to go to is dropped', () => {
  assert.deepEqual(moveTarget('setup', null, playout, 0), { kind: 'none' });
  assert.deepEqual(moveTarget('playout', setup, null, 0), { kind: 'none' });
  assert.deepEqual(moveTarget('playout', setup, playout, 7), { kind: 'none' });
});
