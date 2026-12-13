import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  answerSound,
  framesBefore,
  moveSound,
  playerSound,
  type Answer,
  type Shown,
} from './sounds.js';

const INITIAL = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
// 1.d4 e5: White's pawn on d4 can take on e5.
const AFTER_D4_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/3P4/8/PPP2PPP/RNBQKBNR w KQkq e6 0 2';
// 1.e4 Nf6 2.e5 d5: White's pawn on e5 can take d5 en passant on d6.
const EN_PASSANT = 'rnbqkb1r/ppp1pppp/5n2/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3';
// White can castle short; Black's knight on b8 can be taken by the pawn on a7, promoting.
const CASTLE_AND_PROMOTE = '1n2k3/P7/8/8/8/8/8/4K2R w K - 0 1';

test('a move to an empty square sounds as a move', () => {
  assert.equal(moveSound(INITIAL, 'e2e4'), 'move');
  assert.equal(moveSound(INITIAL, 'g1f3'), 'move');
});

test('a move onto a piece sounds as a capture', () => {
  assert.equal(moveSound(AFTER_D4_E5, 'd4e5'), 'capture');
});

test('en passant sounds as a capture, though the square it goes to is empty', () => {
  assert.equal(moveSound(EN_PASSANT, 'e5d6'), 'capture');
});

test('castling sounds as a move', () => {
  assert.equal(moveSound(CASTLE_AND_PROMOTE, 'e1g1'), 'move');
});

test('a promotion sounds as a capture when it takes a piece', () => {
  assert.equal(moveSound(CASTLE_AND_PROMOTE, 'a7b8q'), 'capture');
  assert.equal(moveSound(CASTLE_AND_PROMOTE, 'a7a8n'), 'move');
});

// The play-out after 1.e4 e5 as the server answers it, with Maia's reply last.
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const AFTER_E4_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
const e4e5: Answer = {
  moves: [
    { uci: 'e2e4', by: 'player' },
    { uci: 'e7e5', by: 'maia' },
  ],
  positions: [{ fen: INITIAL }, { fen: AFTER_E4 }, { fen: AFTER_E4_E5 }],
};
// 1.d4 e5 2.dxe5 as Black: Maia's 2.dxe5 takes a pawn.
const AFTER_D4 = 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1';
const d4e5dxe5: Answer = {
  moves: [
    { uci: 'd2d4', by: 'maia' },
    { uci: 'e7e5', by: 'player' },
    { uci: 'd4e5', by: 'maia' },
  ],
  positions: [{ fen: INITIAL }, { fen: AFTER_D4 }, { fen: AFTER_D4_E5 }, { fen: 'unused' }],
};

test("Maia's reply to the player's move sounds, as a capture when it takes", () => {
  assert.equal(answerSound('move', e4e5, false), 'move');
  assert.equal(answerSound('move', d4e5dxe5, false), 'capture');
});

test("a player's move that ends the play-out has no reply to sound", () => {
  const mate: Answer = { moves: [{ uci: 'e2e4', by: 'player' }], positions: e4e5.positions };
  assert.equal(answerSound('move', mate, false), null);
});

test('the move a reroll puts on the board sounds', () => {
  assert.equal(answerSound('reroll', e4e5, false), 'move');
  assert.equal(answerSound('reroll', d4e5dxe5, false), 'capture');
});

test("Maia's first move at the start of a play-out sounds", () => {
  const maiaFirst: Answer = { moves: [{ uci: 'd2d4', by: 'maia' }], positions: [{ fen: INITIAL }] };
  assert.equal(answerSound('start', maiaFirst, false), 'move');
  assert.equal(answerSound('start', { moves: [], positions: [{ fen: INITIAL }] }, false), null);
});

test('takebacks, restarts, and the other controls are silent', () => {
  const silent = [
    'takeback',
    'restart',
    'level',
    'end',
    'continue',
    'retry',
    'request review',
  ] as const;
  for (const action of silent) {
    assert.equal(answerSound(action, e4e5, false), null, action);
  }
});

test('nothing sounds while muted', () => {
  assert.equal(answerSound('move', e4e5, true), null);
  assert.equal(answerSound('reroll', d4e5dxe5, true), null);
  assert.equal(playerSound(AFTER_D4_E5, 'd4e5', true), null);
});

test("the player's own move sounds when it is made", () => {
  assert.equal(playerSound(INITIAL, 'e2e4', false), 'move');
  assert.equal(playerSound(AFTER_D4_E5, 'd4e5', false), 'capture');
});

// Play-outs as framesBefore reads them: the player's color, the moves, and every position.
const AFTER_E4_E5_NF3 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2';
const AFTER_E4_E5_NF3_NC6 = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
const at = (fen: string) => ({ fen, check: false });
const asWhite = (ucis: readonly string[], fens: readonly string[]): Shown => ({
  playerColor: 'white',
  moves: ucis.map((uci) => ({ uci })),
  positions: fens.map(at),
});
const start = asWhite([], [INITIAL]);
const e4 = asWhite(['e2e4'], [INITIAL, AFTER_E4]);
const twoPlies = asWhite(['e2e4', 'e7e5'], [INITIAL, AFTER_E4, AFTER_E4_E5]);
const fourPlies = asWhite(
  ['e2e4', 'e7e5', 'g1f3', 'b8c6'],
  [INITIAL, AFTER_E4, AFTER_E4_E5, AFTER_E4_E5_NF3, AFTER_E4_E5_NF3_NC6],
);

test("a takeback of two moves first shows Maia's reply taken back", () => {
  assert.deepEqual(framesBefore('takeback', fourPlies, twoPlies), [
    { fen: AFTER_E4_E5_NF3, check: false, lastMove: 'g1f3', orientation: 'white' },
  ]);
});

test("a takeback of the player's move alone shows no frame before the answer", () => {
  assert.deepEqual(framesBefore('takeback', e4, start), []);
});

test("a reroll first shows Maia's old move taken back", () => {
  const rerolled = asWhite(['e2e4', 'c7c5'], [INITIAL, AFTER_E4, 'unused']);
  assert.deepEqual(framesBefore('reroll', twoPlies, rerolled), [
    { fen: AFTER_E4, check: false, lastMove: 'e2e4', orientation: 'white' },
  ]);
});

test("a restart where Maia moves first shows the start position before Maia's move", () => {
  const asBlack: Shown = { ...asWhite(['e2e4'], [INITIAL, AFTER_E4]), playerColor: 'black' };
  assert.deepEqual(framesBefore('restart', twoPlies, asBlack), [
    { fen: INITIAL, check: false, lastMove: null, orientation: 'black' },
  ]);
  assert.deepEqual(framesBefore('restart', twoPlies, start), []);
});

test('the other answers show no frame before them', () => {
  const others = ['start', 'move', 'level', 'end', 'continue', 'retry', 'request review'] as const;
  for (const action of others) {
    assert.deepEqual(framesBefore(action, twoPlies, fourPlies), [], action);
  }
  assert.deepEqual(framesBefore('reroll', null, twoPlies), []);
  assert.deepEqual(framesBefore('takeback', null, start), []);
});
