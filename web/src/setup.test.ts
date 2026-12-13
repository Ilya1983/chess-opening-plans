import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_MEMORY,
  INITIAL_FEN,
  defaultName,
  LEVELS,
  OPPONENT_RATINGS,
  restoreMemory,
  saveFieldValue,
  closesSaveQuestion,
  setupControls,
  setupStatus,
  type SetupControlsInput,
} from './setup.js';

test('levels run from 1000 to 2200 in steps of 100', () => {
  assert.equal(LEVELS.length, 13);
  assert.equal(LEVELS[0], 1000);
  assert.equal(LEVELS.at(-1), 2200);
  assert.ok(LEVELS.includes(1500));
  assert.ok(!LEVELS.includes(1550));
});

test('opponent ratings run from 600 to 2600 in steps of 100', () => {
  assert.equal(OPPONENT_RATINGS.length, 21);
  assert.equal(OPPONENT_RATINGS[0], 600);
  assert.equal(OPPONENT_RATINGS.at(-1), 2600);
});

test('a tab with nothing stored starts in setup at the initial position', () => {
  assert.deepEqual(restoreMemory(null), DEFAULT_MEMORY);
  assert.equal(DEFAULT_MEMORY.baseFen, INITIAL_FEN);
  assert.equal(DEFAULT_MEMORY.mode, 'setup');
});

test('a stored setup comes back as it was', () => {
  const stored = {
    mode: 'playout',
    baseFen: '8/8/8/8/8/8/8/K6k w - - 0 1',
    moves: ['a1a2'],
    savedName: 'Najdorf',
  };
  assert.deepEqual(restoreMemory(JSON.stringify(stored)), stored);
});

test('the tab leaves the color, level, and override to the remembered settings', () => {
  const stored = { ...DEFAULT_MEMORY, color: 'black', level: 1900, opponentRating: 2400 };
  assert.deepEqual(restoreMemory(JSON.stringify(stored)), DEFAULT_MEMORY);
});

test('broken or out-of-range values fall back to the defaults', () => {
  assert.deepEqual(restoreMemory('not json'), DEFAULT_MEMORY);
  assert.deepEqual(restoreMemory('42'), DEFAULT_MEMORY);
  const m = restoreMemory(JSON.stringify({ mode: 'x', moves: [1], savedName: 7 }));
  assert.deepEqual(m, DEFAULT_MEMORY);
});

const NAJDORF = 'rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N1B3/PPP2PPP/R2QKB1R b KQkq - 1 6';

test('the default name of a start position is its setup moves and the color', () => {
  assert.equal(
    defaultName(INITIAL_FEN, ['e4', 'c5', 'Nf3'], null, 'black'),
    '1.e4 c5 2.Nf3, Black',
  );
  assert.equal(defaultName(INITIAL_FEN, [], null, 'white'), 'Initial position, White');
  assert.equal(defaultName(INITIAL_FEN, [], null, 'black'), 'Initial position, Black');
});

test('a pasted FEN or a board from the piece editor is named Pasted FEN and the color', () => {
  assert.equal(defaultName(NAJDORF, [], null, 'black'), 'Pasted FEN, Black');
  assert.equal(defaultName(NAJDORF, ['e5'], null, 'white'), 'Pasted FEN, White');
});

test('a saved position loaded into setup in its own color keeps its name', () => {
  const najdorf = { name: 'Najdorf, Black', color: 'black' } as const;
  assert.equal(defaultName(NAJDORF, [], najdorf, 'black'), 'Najdorf, Black');
  const typed = { name: 'Najdorf', color: 'black' } as const;
  assert.equal(defaultName(NAJDORF, [], typed, 'black'), 'Najdorf');
});

test('moves after a loaded saved position follow its name, then the color', () => {
  const najdorf = { name: 'Najdorf, Black', color: 'black' } as const;
  assert.equal(
    defaultName(NAJDORF, ['e5', 'Nb3'], najdorf, 'black'),
    'Najdorf 6...e5 7.Nb3, Black',
  );
  assert.equal(
    defaultName(NAJDORF, ['e5', 'Nb3'], najdorf, 'white'),
    'Najdorf 6...e5 7.Nb3, White',
  );
  const typed = { name: 'Najdorf', color: 'black' } as const;
  assert.equal(defaultName(NAJDORF, ['e5'], typed, 'black'), 'Najdorf 6...e5, Black');
});

test('a saved position loaded and played as the other color is named for that color', () => {
  const najdorf = { name: 'Najdorf, Black', color: 'black' } as const;
  assert.equal(defaultName(NAJDORF, [], najdorf, 'white'), 'Najdorf, White');
  const typed = { name: 'Najdorf', color: 'black' } as const;
  assert.equal(defaultName(NAJDORF, [], typed, 'white'), 'Najdorf, White');
});

test('a loaded saved position deleted from the list is named for the color picked', () => {
  const deleted = { name: 'Najdorf, Black', color: null };
  assert.equal(defaultName(NAJDORF, [], deleted, 'black'), 'Najdorf, Black');
  assert.equal(defaultName(NAJDORF, [], deleted, 'white'), 'Najdorf, White');
  assert.equal(defaultName(NAJDORF, ['e5'], deleted, 'white'), 'Najdorf 6...e5, White');
});

test('the Save field follows a color change while it holds the name it offered', () => {
  const asWhite = { input: 'initial', name: 'Initial position, White', color: 'white' as const };
  const asBlack = { input: 'initial', name: 'Initial position, Black', color: 'black' as const };
  assert.equal(
    saveFieldValue('Initial position, White', asWhite, asBlack),
    'Initial position, Black',
  );
});

test('a name the player typed stays through a color change', () => {
  const asWhite = { input: 'initial', name: 'Initial position, White', color: 'white' as const };
  const asBlack = { input: 'initial', name: 'Initial position, Black', color: 'black' as const };
  assert.equal(saveFieldValue('My start', asWhite, asBlack), 'My start');
});

test('a new start position replaces a name the player typed', () => {
  const initial = { input: 'initial', name: 'Initial position, White', color: 'white' as const };
  const afterE4 = { input: 'after e4', name: '1.e4, White', color: 'white' as const };
  assert.equal(saveFieldValue('My start', initial, afterE4), '1.e4, White');
});

test('the Save field takes the first name it is offered', () => {
  assert.equal(
    saveFieldValue('', null, {
      input: 'initial',
      name: 'Initial position, White',
      color: 'white' as const,
    }),
    'Initial position, White',
  );
});

test('a new start position, setup moves, or loaded entry closes the overwrite question', () => {
  const initial = { input: 'initial', name: 'Initial position, White', color: 'white' } as const;
  const afterE4 = { input: 'after e4', name: '1.e4, White', color: 'white' } as const;
  assert.equal(closesSaveQuestion(initial, afterE4), true);
});

test('a color change closes the overwrite question', () => {
  const asWhite = { input: 'initial', name: 'Initial position, White', color: 'white' } as const;
  const asBlack = { input: 'initial', name: 'Initial position, Black', color: 'black' } as const;
  assert.equal(closesSaveQuestion(asWhite, asBlack), true);
});

test('a change of the stored list alone leaves the overwrite question open', () => {
  // The loaded "Najdorf" was overwritten as White, so it is now offered unchanged.
  const before = { input: 'najdorf', name: 'Najdorf, White', color: 'white' } as const;
  const after = { input: 'najdorf', name: 'Najdorf', color: 'white' } as const;
  assert.equal(closesSaveQuestion(before, after), false);
});

test('the first name offered closes the overwrite question', () => {
  const initial = { input: 'initial', name: 'Initial position, White', color: 'white' } as const;
  assert.equal(closesSaveQuestion(null, initial), true);
});

test('the setup status names the side to move, a check, or the end', () => {
  assert.equal(setupStatus('white', false, null), 'White to move');
  assert.equal(setupStatus('black', true, null), 'Black to move, in check');
  assert.equal(
    setupStatus('black', true, 'checkmate'),
    'Checkmate. Undo a move to start a play-out.',
  );
  assert.equal(
    setupStatus('white', false, 'stalemate'),
    'Stalemate. Undo a move to start a play-out.',
  );
});

const ready: SetupControlsInput = { setup: { gameOver: null }, moveCount: 2, busy: false };

test('every setup control works on a board with moves played', () => {
  assert.deepEqual(setupControls(ready), {
    undo: true,
    position: true,
    editor: true,
    settings: true,
    start: true,
  });
});

test('no setup control works while a request is out or the promotion picker is open', () => {
  assert.deepEqual(setupControls({ ...ready, busy: true }), {
    undo: false,
    position: false,
    editor: false,
    settings: false,
    start: false,
  });
});

test('undo needs a move played by hand', () => {
  assert.equal(setupControls({ ...ready, moveCount: 0 }).undo, false);
});

test('a finished position cannot start a play-out', () => {
  const controls = setupControls({ ...ready, setup: { gameOver: 'checkmate' } });
  assert.equal(controls.start, false);
  assert.equal(controls.undo, true);
});

test('before the server answers with a board, the editor and Start are off', () => {
  const controls = setupControls({ setup: null, moveCount: 0, busy: false });
  assert.equal(controls.editor, false);
  assert.equal(controls.start, false);
  assert.equal(controls.position, true);
  assert.equal(controls.settings, true);
});
