import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyReviewEvent,
  betterArrow,
  formatEval,
  moveDetail,
  newReview,
  numberedLine,
  percent,
  reviewBar,
  reviewSheet,
  reviewStatus,
  type ReviewEventType,
  type ReviewState,
} from './review.js';

const INITIAL = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const BLACK_TO_MOVE_6 = 'rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N1B3/PPP2PPP/R2QKB1R b KQkq - 1 6';

const apply = (events: [ReviewEventType, unknown][], from: ReviewState = newReview()) =>
  events.reduce((s, [type, data]) => applyReviewEvent(s, type, data), from);

// The events the server sends for 1.e4 e5 ended by End, in the order it sends them: progress while
// the review runs, then every evaluation and every move together.
const E4_E5: [ReviewEventType, unknown][] = [
  ['queued', { ahead: 1 }],
  ['progress', { done: 0, total: 3 }],
  ['progress', { done: 1, total: 3 }],
  ['progress', { done: 2, total: 3 }],
  ['progress', { done: 3, total: 3 }],
  [
    'results',
    {
      positions: [
        { ply: 0, eval: { cp: 20 } },
        { ply: 1, eval: { cp: 30 } },
        { ply: 2, eval: { cp: 25 } },
      ],
      moves: [
        {
          ply: 1,
          probability: 0.001,
          label: 'inaccuracy',
          better: { uci: 'd2d4', san: 'd4', probability: 0.3, line: ['d4', 'd5', 'c4'] },
          level: 1500,
        },
        { ply: 2, probability: 0.42, label: null, better: null, level: 1500 },
      ],
    },
  ],
  ['done', {}],
];
/** Every event up to the last progress, before the results. */
const RUNNING = E4_E5.slice(0, 5);

test('a waiting review shows how many reviews are ahead of it', () => {
  const s = apply(E4_E5.slice(0, 1));
  assert.equal(s.status, 'queued');
  assert.equal(reviewStatus(s), 'Waiting for 1 other review');
  assert.equal(reviewStatus(apply([['queued', { ahead: 3 }]])), 'Waiting for 3 other reviews');
});

test('a running review counts its positions and fills its bar', () => {
  const s = apply(E4_E5.slice(0, 4));
  assert.equal(s.status, 'running');
  assert.equal(reviewStatus(s), 'Reviewing: 2 of 3 positions');
  assert.equal(reviewBar(s), 2 / 3);
});

test('the bar shows only while the review runs', () => {
  assert.equal(reviewBar(apply(E4_E5.slice(0, 1))), null);
  assert.equal(reviewBar(apply(E4_E5.slice(0, 2))), 0);
  assert.equal(reviewBar(apply(E4_E5)), null);
});

test('a running review has no evaluation or move until its results arrive', () => {
  const s = apply(RUNNING);
  assert.equal(reviewStatus(s), 'Reviewing: 3 of 3 positions');
  assert.deepEqual(s.evals, {});
  assert.deepEqual(s.moves, {});
});

test('the results fill in every position and move at once', () => {
  const s = apply(E4_E5);
  assert.equal(reviewStatus(s), 'Review complete · Stockfish, 1,000,000 nodes per position');
  assert.deepEqual(s.evals, { 0: { cp: 20 }, 1: { cp: 30 }, 2: { cp: 25 } });
  assert.equal(s.moves[1]?.label, 'inaccuracy');
  assert.equal(s.moves[2]?.probability, 0.42);
});

test('events replayed after a reconnect change nothing', () => {
  const once = apply(E4_E5);
  assert.deepEqual(apply(E4_E5, once), once);
});

test('a failed review says so', () => {
  const s = apply([
    ['progress', { done: 0, total: 3 }],
    ['failed', { message: 'Stockfish stopped during the review.' }],
  ]);
  assert.equal(s.status, 'failed');
  assert.equal(reviewStatus(s), 'Review failed. Stockfish stopped during the review.');
});

test('evaluations read in pawns from White, and mates in moves', () => {
  assert.equal(formatEval({ cp: 34 }), '+0.34');
  assert.equal(formatEval({ cp: -120 }), '-1.20');
  assert.equal(formatEval({ cp: 0 }), '0.00');
  assert.equal(formatEval({ mate: 3 }), '#3');
  assert.equal(formatEval({ mate: -2 }), '#-2');
  assert.equal(formatEval({ mate: 0 }), '#');
});

test('probabilities read as whole percentages', () => {
  assert.equal(percent(0.4), '40%');
  assert.equal(percent(0.031), '3%');
  assert.equal(percent(0.001), '<1%');
  assert.equal(percent(0), '0%');
});

test('the scoresheet annotates each move with its glyph, evaluation, Maia percentage, and mover', () => {
  const moves = [
    { san: 'e4', by: 'player' },
    { san: 'e5', by: 'maia' },
  ] as const;
  assert.deepEqual(reviewSheet(INITIAL, moves, apply(E4_E5)), [
    {
      number: 1,
      white: {
        view: 1,
        san: 'e4',
        glyph: '?!',
        label: 'inaccuracy',
        eval: '+0.30',
        probability: '<1%',
        mine: true,
      },
      black: {
        view: 2,
        san: 'e5',
        glyph: '',
        label: null,
        eval: '+0.25',
        probability: '42%',
        mine: false,
      },
    },
  ]);
});

test('a labeled move on the board gets an arrow for the better move unless the arrow is off', () => {
  const s = apply(E4_E5);
  assert.deepEqual(betterArrow(s, 1, true), { orig: 'd2', dest: 'd4' });
  assert.equal(betterArrow(s, 1, false), null);
  assert.equal(betterArrow(s, 2, true), null); // 1...e5 has no label
  assert.equal(betterArrow(s, 0, true), null);
  assert.equal(betterArrow(apply(RUNNING), 1, true), null); // not reviewed yet
});

test("a line numbers White's moves and a first move by Black", () => {
  assert.deepEqual(numberedLine(INITIAL, 0, ['d4', 'd5', 'c4']), [
    { number: '1.', san: 'd4' },
    { number: '', san: 'd5' },
    { number: '2.', san: 'c4' },
  ]);
  assert.deepEqual(numberedLine(INITIAL, 3, ['Nc6', 'Bb5', 'a6']), [
    { number: '2…', san: 'Nc6' },
    { number: '3.', san: 'Bb5' },
    { number: '', san: 'a6' },
  ]);
  assert.deepEqual(numberedLine(BLACK_TO_MOVE_6, 2, ['Nbd7', 'Qd2']), [
    { number: '7…', san: 'Nbd7' },
    { number: '8.', san: 'Qd2' },
  ]);
});

const E4_E5_MOVES = [
  { san: 'e4', by: 'player' },
  { san: 'e5', by: 'maia' },
] as const;

test('the detail card of a labeled move has its verdict, both evaluations, and the better line', () => {
  assert.deepEqual(moveDetail(INITIAL, E4_E5_MOVES, apply(E4_E5), 1), {
    kind: 'reviewed',
    move: { number: '1.', san: 'e4' },
    glyph: '?!',
    label: 'inaccuracy',
    verdict: 'Inaccuracy',
    who: 'You',
    before: '+0.20',
    after: '+0.30',
    probability: '<1%',
    level: 1500,
    better: {
      san: 'd4',
      probability: '30%',
      line: [
        { number: '1.', san: 'd4' },
        { number: '', san: 'd5' },
        { number: '2.', san: 'c4' },
      ],
    },
  });
});

test('the detail card of a move with no label names who played it and has no better move', () => {
  const d = moveDetail(INITIAL, E4_E5_MOVES, apply(E4_E5), 2);
  assert.equal(d.kind, 'reviewed');
  if (d.kind !== 'reviewed') return;
  assert.deepEqual(d.move, { number: '1…', san: 'e5' });
  assert.equal(d.who, 'Maia');
  assert.equal(d.verdict, null);
  assert.equal(d.better, null);
  assert.equal(d.probability, '42%');
});

test('the detail card names the level the move was played at, which the server sends', () => {
  const move = { ply: 2, probability: 0.5, label: null, better: null, level: 2000 };
  const s = apply([['results', { positions: [], moves: [move] }]]);
  const d = moveDetail(INITIAL, E4_E5_MOVES, s, 2);
  assert.equal(d.kind === 'reviewed' && d.level, 2000);
});

test('the detail card says a move is being reviewed until its review arrives', () => {
  assert.deepEqual(moveDetail(INITIAL, E4_E5_MOVES, apply(RUNNING), 1), {
    kind: 'pending',
    move: { number: '1.', san: 'e4' },
  });
});

test("the detail card of the start position has the start position's evaluation", () => {
  assert.deepEqual(moveDetail(INITIAL, E4_E5_MOVES, apply(E4_E5), 0), {
    kind: 'start',
    eval: '+0.20',
  });
  assert.deepEqual(moveDetail(INITIAL, E4_E5_MOVES, newReview(), 0), {
    kind: 'start',
    eval: '…',
  });
});

test('scoresheet cells not yet reviewed show an ellipsis, and a Black start leaves the first cell empty', () => {
  const moves = [
    { san: 'e5', by: 'player' },
    { san: 'Nde2', by: 'maia' },
  ] as const;
  const rows = reviewSheet(BLACK_TO_MOVE_6, moves, apply(RUNNING));
  assert.deepEqual(
    rows.map((r) => [r.number, r.white?.eval ?? null, r.white?.probability ?? null, r.black?.eval]),
    [
      [6, null, null, '…'],
      [7, '…', '…', undefined],
    ],
  );
  assert.equal(rows[0]?.black?.probability, '…');
  assert.equal(rows[0]?.black?.mine, true);
});
