import assert from 'node:assert/strict';
import { test } from 'node:test';
import { figurineParts } from './notation.js';

test('a piece move starts with its figurine', () => {
  assert.deepEqual(figurineParts('Nf3'), [
    { text: '♘', figurine: true },
    { text: 'f3', figurine: false },
  ]);
});

test('pawn moves and castling have no figurine', () => {
  assert.deepEqual(figurineParts('e4'), [{ text: 'e4', figurine: false }]);
  assert.deepEqual(figurineParts('O-O-O'), [{ text: 'O-O-O', figurine: false }]);
});

test('a promotion piece becomes a figurine, a file letter b does not', () => {
  assert.deepEqual(figurineParts('bxa8=Q+'), [
    { text: 'bxa8=', figurine: false },
    { text: '♕', figurine: true },
    { text: '+', figurine: false },
  ]);
});
