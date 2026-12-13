import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evalGraph, viewAtX, winningChances } from './eval-graph.js';
import { applyReviewEvent, newReview, type Eval, type MoveReview } from './review.js';

/** The review after its results: the evaluations by ply, and the moves' reviews. */
const review = (evals: Eval[] | Record<number, Eval>, moves: Partial<MoveReview>[] = []) =>
  applyReviewEvent(newReview(), 'results', {
    positions: Object.entries(evals).map(([ply, e]) => ({ ply: Number(ply), eval: e })),
    moves,
  });

// 212 px wide with 6 px of padding leaves 200 px, so three positions sit at x 6, 106, and 206.
// 150 px high puts equal at y 75 and a won position 6 px from the top or the bottom.
const SIZE = { width: 212, height: 150 };

test("winning chances follow Lichess's curve, and a mate counts as won or lost", () => {
  // tanh(0.00368208 * 100 / 2), worked out by hand: 0.18205.
  assert.ok(Math.abs(winningChances({ cp: 100 }, true) - 0.18205) < 1e-4);
  assert.ok(Math.abs(winningChances({ cp: -100 }, true) + 0.18205) < 1e-4);
  assert.equal(winningChances({ cp: 0 }, true), 0);
  assert.equal(winningChances({ mate: 3 }, false), 1);
  assert.equal(winningChances({ mate: -1 }, true), -1);
  // Mate 0 is a checkmate on the board: the side to move has lost.
  assert.equal(winningChances({ mate: 0 }, true), -1);
  assert.equal(winningChances({ mate: 0 }, false), 1);
});

test('the graph puts each position across the width and its winning chances up from the center', () => {
  const s = review([{ cp: 0 }, { cp: 100 }, { mate: 0 }]);
  const g = evalGraph({ ...SIZE, review: s, positions: 3, whiteFirst: true, view: 1 });
  assert.equal(g.center, 75);
  assert.equal(g.marker, 106);
  assert.equal(g.segments.length, 1);
  const [a, b, c] = g.segments[0] ?? [];
  assert.deepEqual(a, { x: 6, y: 75 });
  assert.equal(b?.x, 106);
  assert.ok(Math.abs((b?.y ?? 0) - 62.44) < 0.01); // 75 - 69 * 0.18205
  // After two moves White is to move and mated: the bottom of the graph.
  assert.deepEqual(c, { x: 206, y: 144 });
  assert.deepEqual(g.pending, []);
});

test('positions not yet reviewed leave a gap in the line and a shaded band', () => {
  const s = review({ 0: { cp: 0 }, 2: { cp: 0 } });
  const g = evalGraph({ ...SIZE, review: s, positions: 3, whiteFirst: true, view: 2 });
  assert.deepEqual(g.segments, [[{ x: 6, y: 75 }], [{ x: 206, y: 75 }]]);
  assert.deepEqual(g.pending, [{ x: 56, width: 100 }]);
  assert.equal(g.marker, 206);
});

test('a labeled move puts a dot in its label color on the position after it', () => {
  const s = review(
    [{ cp: 0 }, { mate: -1 }, { mate: -1 }],
    [
      { ply: 1, probability: 0.1, label: 'blunder', better: null },
      { ply: 2, probability: 0.5, label: null, better: null },
    ],
  );
  const g = evalGraph({ ...SIZE, review: s, positions: 3, whiteFirst: true, view: 0 });
  assert.deepEqual(g.dots, [{ x: 106, y: 144, label: 'blunder' }]);
  assert.equal(g.marker, 6);
});

test('a click on the graph picks the nearest position', () => {
  assert.equal(viewAtX(0, 212, 3), 0);
  assert.equal(viewAtX(55, 212, 3), 0);
  assert.equal(viewAtX(57, 212, 3), 1);
  assert.equal(viewAtX(150, 212, 3), 1);
  assert.equal(viewAtX(212, 212, 3), 2);
  assert.equal(viewAtX(500, 212, 3), 2);
  assert.equal(viewAtX(100, 212, 1), 0);
});
