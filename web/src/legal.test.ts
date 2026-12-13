import assert from 'node:assert/strict';
import { test } from 'node:test';
import { destinations, moveUci, promotionRoles } from './legal.js';

test('destinations group legal moves by their from-square', () => {
  const d = destinations(['e2e4', 'e2e3', 'g1f3', 'g1h3']);
  assert.deepEqual(d.get('e2'), ['e4', 'e3']);
  assert.deepEqual(d.get('g1'), ['f3', 'h3']);
  assert.equal(d.size, 2);
});

test('the four promotion moves give one destination', () => {
  const d = destinations(['a7a8q', 'a7a8r', 'a7a8b', 'a7a8n']);
  assert.deepEqual(d.get('a7'), ['a8']);
});

test('promotion roles come queen first, then knight, rook, bishop', () => {
  const legal = ['a7a8b', 'a7a8n', 'a7a8q', 'a7a8r', 'a7b8q'];
  assert.deepEqual(promotionRoles(legal, 'a7', 'a8'), ['queen', 'knight', 'rook', 'bishop']);
  assert.deepEqual(promotionRoles(legal, 'a7', 'b8'), ['queen']);
});

test('a plain move has no promotion roles', () => {
  assert.deepEqual(promotionRoles(['e2e4'], 'e2', 'e4'), []);
});

test('the UCI string carries the promotion letter, n for a knight', () => {
  assert.equal(moveUci('e2', 'e4'), 'e2e4');
  assert.equal(moveUci('a7', 'a8', 'knight'), 'a7a8n');
  assert.equal(moveUci('h2', 'h1', 'queen'), 'h2h1q');
});
