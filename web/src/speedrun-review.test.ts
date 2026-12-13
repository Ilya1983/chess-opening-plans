import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NO_LOOKUPS, withAnswer, type IndexState, type SpeedrunGame } from './speedrun.js';
import { reviewGamesCard, sheetMarks, type PlayoutGames } from './speedrun-review.js';

// 1.e4 e5 2.Qh5 Nc6 3.Bc4 from the initial position, as the server writes the positions.
const FENS = [
  'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
  'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
  'rnbqkbnr/pppp1ppp/8/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 1 2',
  'r1bqkbnr/pppp1ppp/2n5/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR w KQkq - 2 3',
  'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3',
];
const SANS = ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4'];

/** A game as POST /api/speedrun/games returns it, from the route's test in Python. */
const game = (n: number): SpeedrunGame => ({
  videoId: 'vidAAAAAAAA',
  title: `Beginner to Master Speedrun #${n}`,
  released: '2023-04-12',
  speedrunner: 'The Speedrunner',
  startSecond: 1658 + n,
  color: 'white',
  source: 'archive',
  ply: 0,
  pgn: null,
  whiteRating: 1510,
  blackRating: 1432,
  result: '1-0',
  opponent: 'kalvo12',
  gameUrl: null,
  link: `https://www.youtube.com/watch?v=vidAAAAAAAA&t=${1658 + n}`,
});
const games = (n: number): SpeedrunGame[] => Array.from({ length: n }, (_, i) => game(i + 1));

/** The play-out above, with the server's answer of `counts` games for its positions. */
function playout(counts: readonly number[], index: IndexState = 'ready'): PlayoutGames {
  const positions = FENS.map((fen, i) => ({ fen, games: games(counts[i] ?? 0) }));
  return {
    fens: FENS,
    sans: SANS,
    color: 'white',
    lookups: withAnswer(NO_LOOKUPS, 'white', { index, positions }),
  };
}

test('each move shows how many speedrun games reached the position after it', () => {
  const marks = sheetMarks(playout([23, 11, 4, 0, 1, 0]));
  // By view: the start position, then the position after each move.
  assert.deepEqual(marks.counts, ['▶ 23', '▶ 11', '▶ 4', null, '▶ 1', null]);
});

test('the end line goes under the row of the last move whose position games reached', () => {
  // Rows: 1. e4 e5, 2. Qh5 Nc6, 3. Bc4. The last game reaches the position after 2...Nc6.
  assert.equal(sheetMarks(playout([23, 11, 4, 0, 1, 0])).endRow, 1);
  assert.equal(sheetMarks(playout([23, 11, 4, 0, 0, 0])).endRow, 0);
});

test('a play-out that starts with Black to move counts its rows from the first, with dots', () => {
  // Rows: 1. … e5, 2. Qh5 Nc6, 3. Bc4.
  const fromE4 = (counts: number[]): PlayoutGames => {
    const p = playout([0, ...counts]);
    return { ...p, fens: FENS.slice(1), sans: SANS.slice(1) };
  };
  assert.equal(sheetMarks(fromE4([11, 4, 0, 0, 0])).endRow, 0);
  assert.equal(sheetMarks(fromE4([11, 4, 0, 1, 0])).endRow, 1);
});

test('no end line when games reach the last position, only the start, or nothing', () => {
  assert.equal(sheetMarks(playout([23, 11, 4, 0, 1, 1])).endRow, null);
  assert.equal(sheetMarks(playout([23, 0, 0, 0, 0, 0])).endRow, null);
  assert.equal(sheetMarks(playout([0, 0, 0, 0, 0, 0])).endRow, null);
});

test('no counts and no end line until the server has answered for every position', () => {
  const p = playout([23, 11, 4, 0, 1, 0]);
  const games = new Map(p.lookups.games);
  games.delete(`white ${FENS[5]}`);
  const marks = sheetMarks({ ...p, lookups: { ...p.lookups, games } });
  assert.deepEqual(marks, { counts: [null, null, null, null, null, null], endRow: null });
});

test('the card lists the first three games after the selected move, and Show all the rest', () => {
  const card = reviewGamesCard(playout([23, 11, 4, 0, 1, 0]), 2, false);
  assert.equal(card.kind, 'games');
  if (card.kind !== 'games') return;
  assert.deepEqual(card.at, { number: '1…', san: 'e5' });
  assert.equal(card.count, 4);
  assert.deepEqual(
    card.rows.map((r) => r.episode),
    ['#1', '#2', '#3'],
  );
  assert.equal(card.rows[0]?.start, '▶ 27:39');
  assert.equal(card.more, 'Show all 4');
  assert.equal(card.scrolls, false);

  const open = reviewGamesCard(playout([23, 11, 4, 0, 1, 0]), 2, true);
  assert.equal(open.kind === 'games' && open.rows.length, 4);
  assert.equal(open.kind === 'games' && open.more, 'Show fewer');
});

test('past the last game the card says where it left the play-out, and Go there goes back', () => {
  const card = reviewGamesCard(playout([23, 11, 4, 0, 1, 0]), 5, false);
  assert.deepEqual(card, {
    kind: 'note',
    at: { number: '3.', san: 'Bc4' },
    text: 'No speedrun game reached this position.',
    left: { at: { number: '2…', san: 'Nc6' }, view: 4 },
  });
});

test('a position before the last game that no game reached has no Go there', () => {
  // Games reach the position after 2...Nc6 by another move order, and not the one after 2.Qh5.
  const card = reviewGamesCard(playout([23, 11, 4, 0, 1, 0]), 3, false);
  assert.equal(card.kind === 'note' && card.left, null);
});

test('when the games end at the start position, Go there goes to the start', () => {
  const card = reviewGamesCard(playout([23, 0, 0, 0, 0, 0]), 1, false);
  assert.deepEqual(card.kind === 'note' && card.left, { at: null, view: 0 });
});

test('when no game reached any position of the play-out, the card says so alone', () => {
  const card = reviewGamesCard(playout([0, 0, 0, 0, 0, 0]), 0, false);
  assert.deepEqual(card, {
    kind: 'note',
    at: null,
    text: 'No speedrun game reached this position.',
    left: null,
  });
});

test('an index without games says so on every position, with no counts', () => {
  const empty = playout([0, 0, 0, 0, 0, 0], 'empty');
  assert.deepEqual(reviewGamesCard(empty, 2, false), {
    kind: 'note',
    at: { number: '1…', san: 'e5' },
    text: 'The speedrun index has no games yet.',
    left: null,
  });
  assert.deepEqual(sheetMarks(empty).counts, [null, null, null, null, null, null]);
});

test('without a backend the card says the speedrun games are unavailable, with no counts', () => {
  const unavailable = playout([0, 0, 0, 0, 0, 0], 'unavailable');
  assert.deepEqual(reviewGamesCard(unavailable, 2, false), {
    kind: 'note',
    at: { number: '1…', san: 'e5' },
    text: 'Speedrun games are unavailable.',
    left: null,
  });
  assert.deepEqual(sheetMarks(unavailable).counts, [null, null, null, null, null, null]);
});

test('without an index file, or before the server answers, the card shows no games', () => {
  assert.deepEqual(reviewGamesCard(playout([0, 0, 0, 0, 0, 0], 'missing'), 2, false), {
    kind: 'hidden',
  });
  const unanswered: PlayoutGames = { ...playout([]), lookups: NO_LOOKUPS };
  assert.deepEqual(reviewGamesCard(unanswered, 2, false), { kind: 'hidden' });
});

test('an open list of more than five games scrolls inside the card', () => {
  // Five, not the saved position's ten: the review's right column also holds the scoresheet.
  const scrolls = (n: number, showAll: boolean) => {
    const card = reviewGamesCard(playout([n]), 0, showAll);
    return card.kind === 'games' && card.scrolls;
  };
  assert.equal(scrolls(5, true), false);
  assert.equal(scrolls(6, true), true);
  assert.equal(scrolls(6, false), false);
});

test('three games or fewer have no Show all', () => {
  const card = reviewGamesCard(playout([3]), 0, false);
  assert.equal(card.kind === 'games' && card.more, null);
});

test('no counts and no end line once the index is empty or gone, whatever came before', () => {
  // Answers kept from a review while the index was ready, then the last position asked after the
  // index file was emptied or removed.
  const ready = withAnswer(NO_LOOKUPS, 'white', {
    index: 'ready',
    positions: FENS.slice(0, 5).map((fen) => ({ fen, games: games(1) })),
  });
  for (const index of ['empty', 'missing'] as const) {
    const lookups = withAnswer(ready, 'white', {
      index,
      positions: [{ fen: FENS[5] ?? '', games: [] }],
    });
    assert.deepEqual(sheetMarks({ ...playout([]), lookups }), {
      counts: [null, null, null, null, null, null],
      endRow: null,
    });
  }
});
