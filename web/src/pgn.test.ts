import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pgnText } from './pgn.js';
import { INITIAL_FEN } from './setup.js';

const NAJDORF = 'rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N1B3/PPP2PPP/R2QKB1R b KQkq - 1 6';

test('a play-out from the initial position has no FEN header', () => {
  const pgn = pgnText({
    startFen: INITIAL_FEN,
    sans: ['e4', 'e5', 'Nf3'],
    playerColor: 'white',
    level: 1500,
    outcome: null,
  });
  assert.equal(
    pgn,
    [
      '[Event "Chess Opening Plans"]',
      '[White "You"]',
      '[Black "Maia 1500"]',
      '[Result "*"]',
      '',
      '1. e4 e5 2. Nf3 *',
      '',
    ].join('\n'),
  );
});

test('a play-out from another position starts there, with Black to move and the result', () => {
  const pgn = pgnText({
    startFen: NAJDORF,
    sans: ['e5', 'Nb3', 'Be7'],
    playerColor: 'black',
    level: 1900,
    outcome: { result: '0-1', reason: 'checkmate' },
  });
  assert.equal(
    pgn,
    [
      '[Event "Chess Opening Plans"]',
      '[White "Maia 1900"]',
      '[Black "You"]',
      '[Result "0-1"]',
      '[SetUp "1"]',
      `[FEN "${NAJDORF}"]`,
      '',
      '6... e5 7. Nb3 Be7 0-1',
      '',
    ].join('\n'),
  );
});

test('a play-out the player ended has the result "*"', () => {
  const pgn = pgnText({
    startFen: INITIAL_FEN,
    sans: [],
    playerColor: 'white',
    level: 1500,
    outcome: { result: '*', reason: 'ended by the player' },
  });
  assert.match(pgn, /\[Result "\*"\]\n\n\*\n$/);
});

test('a play-out with no moves from Black to move has the result alone as move text', () => {
  const pgn = pgnText({
    startFen: NAJDORF,
    sans: [],
    playerColor: 'black',
    level: 1900,
    outcome: null,
  });
  assert.match(pgn, /\]\n\n\*\n$/);
});

test('long move text is wrapped at 80 characters', () => {
  const sans = Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? 'Nf3' : 'Nf6'));
  const pgn = pgnText({
    startFen: INITIAL_FEN,
    sans,
    playerColor: 'white',
    level: 1500,
    outcome: null,
  });
  const movetext = pgn.split('\n\n')[1] ?? '';
  const lines = movetext.trimEnd().split('\n');
  assert.ok(lines.length > 1);
  for (const line of lines) assert.ok(line.length <= 80, line);
  assert.equal(lines.join(' ').split(' ').length, 20 + 40 + 1);
});
