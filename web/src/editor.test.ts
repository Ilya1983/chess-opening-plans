import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  EMPTY_BOARD,
  INITIAL_BOARD,
  clearBoard,
  editorFen,
  editorFromFen,
  initialPosition,
  movePiece,
  toggleCastling,
} from './editor.js';

const NAJDORF = 'rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N1B3/PPP2PPP/R2QKB1R b KQkq - 1 6';

test('the editor opens on the setup board with its side to move and castling rights', () => {
  assert.deepEqual(editorFromFen(NAJDORF), {
    board: 'rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N1B3/PPP2PPP/R2QKB1R',
    turn: 'black',
    castling: ['K', 'Q', 'k', 'q'],
  });
  assert.deepEqual(editorFromFen('8/8/8/8/8/8/8/K6k w - - 0 1').castling, []);
});

test('the FEN drops the en passant square and resets the counters', () => {
  const after = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2';
  assert.equal(
    editorFen(editorFromFen(after)),
    'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1',
  );
});

test('castling rights come out in FEN order, or a dash when there are none', () => {
  const s = { board: EMPTY_BOARD, turn: 'white' as const, castling: ['q' as const, 'K' as const] };
  assert.equal(editorFen(s), '8/8/8/8/8/8/8/8 w Kq - 0 1');
  assert.equal(editorFen({ ...s, castling: [] }), '8/8/8/8/8/8/8/8 w - - 0 1');
});

test('clear board empties the board and the castling rights but keeps the side to move', () => {
  const s = clearBoard(editorFromFen(NAJDORF));
  assert.equal(editorFen(s), '8/8/8/8/8/8/8/8 b - - 0 1');
});

test('initial position sets the standard array, White to move, all castling rights', () => {
  assert.equal(editorFen(initialPosition()), `${INITIAL_BOARD} w KQkq - 0 1`);
});

test('a castling right turns on and off', () => {
  let s = clearBoard(initialPosition());
  s = toggleCastling(s, 'k', true);
  s = toggleCastling(s, 'K', true);
  assert.equal(editorFen(s).split(' ')[2], 'Kk');
  s = toggleCastling(s, 'K', false);
  assert.equal(editorFen(s).split(' ')[2], 'k');
});

test('a piece moves to its square and takes whatever stood there', () => {
  assert.equal(
    movePiece(INITIAL_BOARD, 'g1', 'f3'),
    'rnbqkbnr/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKB1R',
  );
  assert.equal(movePiece(INITIAL_BOARD, 'd1', 'd7'), 'rnbqkbnr/pppQpppp/8/8/8/8/PPPPPPPP/RNB1KBNR');
});

test('a king moved two squares does not take its rook along', () => {
  assert.equal(movePiece('8/8/8/8/8/8/8/4K2R', 'e1', 'g1'), '8/8/8/8/8/8/8/6KR');
});

test('a pawn moved diagonally past an enemy pawn leaves that pawn', () => {
  assert.equal(movePiece('8/8/8/3pP3/8/8/8/8', 'e5', 'd6'), '8/8/3P4/3p4/8/8/8/8');
});

test('a move from an empty square changes nothing', () => {
  assert.equal(movePiece(EMPTY_BOARD, 'e2', 'e4'), EMPTY_BOARD);
});

test('a move from or to a square off the board changes nothing', () => {
  assert.equal(movePiece(INITIAL_BOARD, 'e9', 'e4'), INITIAL_BOARD);
  assert.equal(movePiece(INITIAL_BOARD, 'e2', 'z4'), INITIAL_BOARD);
});
