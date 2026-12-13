import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  NO_LOOKUPS,
  entryCount,
  gameRow,
  gamesCount,
  lookupKey,
  lookupStep,
  speedrunSection,
  withAnswer,
  type IndexState,
  type SectionInput,
  type SpeedrunGame,
} from './speedrun.js';

/** A game as POST /api/speedrun/games returns it, from the route's test in Python. */
const najdorfGame: SpeedrunGame = {
  videoId: 'vidAAAAAAAA',
  title: 'Beginner to Master Speedrun #61',
  released: '2023-04-12',
  speedrunner: 'The Speedrunner',
  startSecond: 1658,
  color: 'black',
  source: 'archive',
  ply: 10,
  pgn: '1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Be3 e5 0-1',
  whiteRating: 1432,
  blackRating: 1510,
  result: '0-1',
  opponent: 'kalvo12',
  gameUrl: 'https://www.chess.com/game/live/1001',
  link: 'https://www.youtube.com/watch?v=vidAAAAAAAA&t=1658',
};

/** A game read from frames alone: no PGN, result, ratings, or opponent. */
const framesGame: SpeedrunGame = {
  ...najdorfGame,
  title: 'Speedrun finale',
  source: 'frames',
  startSecond: 95,
  pgn: null,
  whiteRating: null,
  blackRating: null,
  result: null,
  opponent: null,
  gameUrl: null,
  link: 'https://www.youtube.com/watch?v=vidAAAAAAAA&t=95',
};

test('a game row shows the result, episode, opponent rating, date, and start', () => {
  assert.deepEqual(gameRow(najdorfGame), {
    result: { text: 'W', kind: 'won', title: 'Won' },
    episode: '#61',
    opponentRating: 'vs 1432',
    date: '12 Apr 2023',
    start: '▶ 27:38',
    link: 'https://www.youtube.com/watch?v=vidAAAAAAAA&t=1658',
  });
});

test('a row leaves out the result, episode, and rating that a game lacks', () => {
  const row = gameRow(framesGame);
  assert.equal(row.result, null);
  assert.equal(row.episode, null);
  assert.equal(row.opponentRating, null);
  assert.equal(row.date, '12 Apr 2023');
  assert.equal(row.start, '▶ 1:35');
});

test('a start past an hour shows the hours', () => {
  assert.equal(gameRow({ ...najdorfGame, startSecond: 3725 }).start, '▶ 1:02:05');
});

test('the chip reads the result from the side the speedrunner played', () => {
  const asWhite = { ...najdorfGame, color: 'white' as const };
  assert.equal(gameRow(asWhite).result?.text, 'L');
  assert.equal(gameRow(asWhite).opponentRating, 'vs 1510');
  assert.equal(gameRow({ ...asWhite, result: '1-0' }).result?.kind, 'won');
  assert.deepEqual(gameRow({ ...najdorfGame, result: '1/2-1/2' }).result, {
    text: '½',
    kind: 'drew',
    title: 'Drew',
  });
});

test('the count on a saved entry names its games, and no games give no count', () => {
  assert.equal(gamesCount(14), '▶ 14 games');
  assert.equal(gamesCount(1), '▶ 1 game');
  assert.equal(gamesCount(0), null);
});

const NAJDORF = 'rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N5/PPP2PPP/R1BQKB1R w KQkq - 0 6';
const NAJDORF_AFTER_BE3 = 'rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N1B3/PPP2PPP/R2QKB1R b KQkq - 1 6';

/** The page after the server answered for the Najdorf as Black with `games`. */
function najdorfLoaded(games: readonly SpeedrunGame[], index: IndexState = 'ready'): SectionInput {
  const lookups = withAnswer(NO_LOOKUPS, 'black', {
    index,
    positions: [{ fen: NAJDORF, games }],
  });
  return {
    mode: 'setup',
    loaded: { fen: NAJDORF, color: 'black' },
    setupFen: NAJDORF,
    lookups,
    showAll: false,
  };
}

const games = (n: number): SpeedrunGame[] =>
  Array.from({ length: n }, (_, i) => ({ ...najdorfGame, startSecond: 100 + i }));

test('a loaded entry shows its first five games and Show all', () => {
  const section = speedrunSection(najdorfLoaded(games(14)));
  assert.equal(section.kind, 'games');
  if (section.kind !== 'games') return;
  assert.equal(section.heading, 'Speedrun games · 14');
  assert.equal(section.intro, 'Games where the speedrunner played black. Newest video first.');
  assert.deepEqual(
    section.rows.map((r) => r.start),
    ['▶ 1:40', '▶ 1:41', '▶ 1:42', '▶ 1:43', '▶ 1:44'],
  );
  assert.equal(section.more, 'Show all 14');
  assert.equal(section.scrolls, false);
});

test('Show all opens every game, and past ten rows the list scrolls', () => {
  const open = speedrunSection({ ...najdorfLoaded(games(14)), showAll: true });
  assert.equal(open.kind === 'games' && open.rows.length, 14);
  assert.equal(open.kind === 'games' && open.more, 'Show fewer');
  assert.equal(open.kind === 'games' && open.scrolls, true);

  const seven = speedrunSection({ ...najdorfLoaded(games(7)), showAll: true });
  assert.equal(seven.kind === 'games' && seven.scrolls, false);
  const three = speedrunSection(najdorfLoaded(games(3)));
  assert.equal(three.kind === 'games' && three.more, null);
});

test('a setup move away from the saved position hides the section, and back shows it', () => {
  const najdorf = najdorfLoaded(games(14));
  assert.equal(speedrunSection({ ...najdorf, setupFen: NAJDORF_AFTER_BE3 }).kind, 'hidden');
  // Back at the same position by other moves: only the move counters differ.
  const backAgain = 'rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N5/PPP2PPP/R1BQKB1R w KQkq - 4 8';
  assert.equal(speedrunSection({ ...najdorf, setupFen: backAgain }).kind, 'games');
});

test('the section shows in setup only', () => {
  const najdorf = najdorfLoaded(games(14));
  assert.equal(speedrunSection({ ...najdorf, mode: 'setup' }).kind, 'games');
  assert.equal(speedrunSection({ ...najdorf, mode: 'editor' }).kind, 'hidden');
  assert.equal(speedrunSection({ ...najdorf, mode: 'playout' }).kind, 'hidden');
});

test('without a loaded saved position, or before the setup board, nothing shows', () => {
  const najdorf = najdorfLoaded(games(14));
  assert.equal(speedrunSection({ ...najdorf, loaded: null }).kind, 'hidden');
  assert.equal(speedrunSection({ ...najdorf, setupFen: null }).kind, 'hidden');
});

test('without an index file nothing about speedrun games shows', () => {
  assert.deepEqual(speedrunSection(najdorfLoaded([], 'missing')), { kind: 'hidden' });
});

test('without a backend the speedrun games are unavailable, and it says so', () => {
  assert.deepEqual(speedrunSection(najdorfLoaded([], 'unavailable')), {
    kind: 'note',
    heading: 'Speedrun games',
    text: 'Speedrun games are unavailable.',
  });
});

test('an index without games says so', () => {
  assert.deepEqual(speedrunSection(najdorfLoaded([], 'empty')), {
    kind: 'note',
    heading: 'Speedrun games',
    text: 'The speedrun index has no games yet.',
  });
});

test('a position no game reached says so', () => {
  assert.deepEqual(speedrunSection(najdorfLoaded([])), {
    kind: 'note',
    heading: 'Speedrun games',
    text: 'No speedrun game reached this position.',
  });
});

test('before the server answers for the position, nothing shows', () => {
  assert.deepEqual(speedrunSection({ ...najdorfLoaded(games(3)), lookups: NO_LOOKUPS }), {
    kind: 'hidden',
  });
});

const INITIAL = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

test('each saved entry counts the games where the speedrunner played its color', () => {
  const lookups = withAnswer(NO_LOOKUPS, 'black', {
    index: 'ready',
    positions: [
      { fen: NAJDORF, games: games(14) },
      { fen: INITIAL, games: [] },
    ],
  });
  assert.equal(entryCount(lookups, { fen: NAJDORF, color: 'black' }), '▶ 14 games');
  assert.equal(entryCount(lookups, { fen: INITIAL, color: 'black' }), null);
  // The Najdorf as White was not asked about yet.
  assert.equal(entryCount(lookups, { fen: NAJDORF, color: 'white' }), null);
});

test('an index that is missing, empty, or unavailable puts no count on any entry', () => {
  for (const index of ['missing', 'empty', 'unavailable'] as const) {
    const lookups = withAnswer(NO_LOOKUPS, 'black', {
      index,
      positions: [{ fen: NAJDORF, games: [] }],
    });
    assert.equal(entryCount(lookups, { fen: NAJDORF, color: 'black' }), null);
  }
});

const WANTED = [
  { fen: NAJDORF, color: 'black' as const },
  { fen: INITIAL, color: 'white' as const },
  { fen: NAJDORF_AFTER_BE3, color: 'black' as const },
  { fen: NAJDORF, color: 'white' as const },
  { fen: INITIAL, color: 'white' as const },
];

test('the page asks once per color for the wanted positions it has no answer for', () => {
  const lookups = withAnswer(NO_LOOKUPS, 'black', {
    index: 'ready',
    positions: [{ fen: NAJDORF, games: [] }],
  });
  const next = lookupStep(lookups, { kind: 'wanted', entries: WANTED, online: true });
  assert.deepEqual(next.asks, [
    { color: 'white', fens: [INITIAL, NAJDORF] },
    { color: 'black', fens: [NAJDORF_AFTER_BE3] },
  ]);
  assert.deepEqual(
    next.lookups.out,
    new Set([
      lookupKey(INITIAL, 'white'),
      lookupKey(NAJDORF, 'white'),
      lookupKey(NAJDORF_AFTER_BE3, 'black'),
    ]),
  );
});

test('no position is asked about twice while its request is out', () => {
  const first = lookupStep(NO_LOOKUPS, {
    kind: 'wanted',
    entries: [{ fen: INITIAL, color: 'white' }],
    online: true,
  });
  const again = lookupStep(first.lookups, { kind: 'wanted', entries: WANTED, online: true });
  assert.deepEqual(again.asks, [
    { color: 'white', fens: [NAJDORF] },
    { color: 'black', fens: [NAJDORF, NAJDORF_AFTER_BE3] },
  ]);
  // With every wanted position answered or out, the lookups stay as they are.
  const nothing = lookupStep(again.lookups, { kind: 'wanted', entries: WANTED, online: true });
  assert.deepEqual(nothing.asks, []);
  assert.equal(nothing.lookups, again.lookups);
});

test('an answer adds its games and the index state, and its positions are no longer out', () => {
  const wanted = [
    { fen: NAJDORF, color: 'black' as const },
    { fen: INITIAL, color: 'black' as const },
    { fen: INITIAL, color: 'white' as const },
  ];
  const asking = lookupStep(NO_LOOKUPS, { kind: 'wanted', entries: wanted, online: true });
  const black = { color: 'black' as const, fens: [NAJDORF, INITIAL] };
  const answered = lookupStep(asking.lookups, {
    kind: 'answered',
    ask: black,
    answer: {
      index: 'ready',
      positions: [
        { fen: NAJDORF, games: games(2) },
        { fen: INITIAL, games: [] },
      ],
    },
  });
  assert.deepEqual(answered, {
    lookups: {
      index: 'ready',
      games: new Map([
        [lookupKey(NAJDORF, 'black'), games(2)],
        [lookupKey(INITIAL, 'black'), []],
      ]),
      out: new Set([lookupKey(INITIAL, 'white')]),
    },
    asks: [],
  });
  // An answered position is not asked about again.
  const again = lookupStep(answered.lookups, { kind: 'wanted', entries: wanted, online: true });
  assert.deepEqual(again.asks, []);
});

test('a position whose request failed is asked again the next time the page wants it', () => {
  const wanted = [{ fen: NAJDORF, color: 'black' as const }];
  const asking = lookupStep(NO_LOOKUPS, { kind: 'wanted', entries: wanted, online: true });
  const ask = { color: 'black' as const, fens: [NAJDORF] };
  const failed = lookupStep(asking.lookups, { kind: 'failed', ask });
  assert.deepEqual(failed, { lookups: NO_LOOKUPS, asks: [] });
  const again = lookupStep(failed.lookups, { kind: 'wanted', entries: wanted, online: true });
  assert.deepEqual(again.asks, [ask]);
});

test('nothing is asked while the app does not answer', () => {
  const offline = lookupStep(NO_LOOKUPS, { kind: 'wanted', entries: WANTED, online: false });
  assert.deepEqual(offline, { lookups: NO_LOOKUPS, asks: [] });
});
