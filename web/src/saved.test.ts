import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_SETTINGS,
  EMPTY_STORE,
  deletePosition,
  forgetDeleted,
  listed,
  markPlayed,
  renamePosition,
  rememberSettings,
  restoreStore,
  undoDelete,
  savedControls,
  savePosition,
  setMuted,
  type SavedPosition,
} from './saved.js';

const NAJDORF = 'rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N1B3/PPP2PPP/R2QKB1R b KQkq - 1 6';
const SICILIAN = 'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';

const najdorf: SavedPosition = {
  name: 'Najdorf 6.Be3',
  fen: NAJDORF,
  color: 'black',
  lastPlayed: '2026-11-10T12:00:00.000Z',
};
const sicilian: SavedPosition = {
  name: '1.e4 c5',
  fen: SICILIAN,
  color: 'white',
  lastPlayed: '2026-11-12T08:30:00.000Z',
};

function saved(...entries: SavedPosition[]) {
  let store = EMPTY_STORE;
  for (const e of entries) {
    const r = savePosition(store, e);
    assert.equal(r.kind, 'saved');
    if (r.kind === 'saved') store = r.store;
  }
  return store;
}

test('saved positions are listed with the last played first', () => {
  const store = saved(najdorf, sicilian);
  assert.deepEqual(
    listed(store).map((p) => p.name),
    ['1.e4 c5', 'Najdorf 6.Be3'],
  );
});

test('saving under a name in the list asks first, and overwrites when told to', () => {
  const store = saved(najdorf, sicilian);
  const asWhite = { ...najdorf, color: 'white' as const, lastPlayed: '2026-11-13T00:00:00.000Z' };

  assert.deepEqual(savePosition(store, asWhite), { kind: 'exists' });

  const r = savePosition(store, asWhite, { overwrite: true });
  assert.equal(r.kind, 'saved');
  if (r.kind !== 'saved') return;
  assert.deepEqual(listed(r.store), [asWhite, sicilian]);
});

test('a name is saved without surrounding spaces, and an empty one is refused', () => {
  const r = savePosition(EMPTY_STORE, { ...najdorf, name: '  Najdorf  ' });
  assert.equal(r.kind === 'saved' && r.store.positions[0]?.name, 'Najdorf');

  assert.deepEqual(savePosition(EMPTY_STORE, { ...najdorf, name: '   ' }), { kind: 'no-name' });
});

test('a played position moves to the top of the list', () => {
  const store = markPlayed(saved(najdorf, sicilian), 'Najdorf 6.Be3', '2026-11-14T09:00:00.000Z');
  assert.deepEqual(listed(store)[0], { ...najdorf, lastPlayed: '2026-11-14T09:00:00.000Z' });
  assert.deepEqual(listed(store)[1], sicilian);
});

test('a delete removes the entry at once and keeps it for Undo', () => {
  const store = deletePosition(saved(najdorf, sicilian), 'Najdorf 6.Be3');
  assert.deepEqual(listed(store), [sicilian]);
  assert.deepEqual(store.deleted, najdorf);
});

test('Undo puts the entry back in its old place in the sort', () => {
  const store = undoDelete(deletePosition(saved(najdorf, sicilian), '1.e4 c5'));
  assert.deepEqual(listed(store), [sicilian, najdorf]);
  assert.equal(store.deleted, null);
});

test('a second delete makes the first one final', () => {
  const store = deletePosition(
    deletePosition(saved(najdorf, sicilian), '1.e4 c5'),
    'Najdorf 6.Be3',
  );
  assert.deepEqual(store.deleted, najdorf);
  assert.deepEqual(listed(undoDelete(store)), [najdorf]);
});

test('OK forgets the deleted entry', () => {
  const store = forgetDeleted(deletePosition(saved(najdorf), 'Najdorf 6.Be3'));
  assert.equal(store.deleted, null);
  assert.deepEqual(listed(undoDelete(store)), []);
});

test('Undo of an entry whose name was saved again since puts it back as " (2)"', () => {
  let store = deletePosition(saved(najdorf), 'Najdorf 6.Be3');
  const r = savePosition(store, { ...najdorf, color: 'white' });
  assert.equal(r.kind, 'saved');
  if (r.kind === 'saved') store = r.store;
  assert.deepEqual(
    listed(undoDelete(store)).map((p) => [p.name, p.color]),
    [
      ['Najdorf 6.Be3', 'white'],
      ['Najdorf 6.Be3 (2)', 'black'],
    ],
  );
});

test('rename changes the name and keeps the place in the sort', () => {
  const r = renamePosition(saved(najdorf, sicilian), 'Najdorf 6.Be3', ' English Attack ');
  assert.equal(r.kind, 'renamed');
  if (r.kind !== 'renamed') return;
  assert.deepEqual(listed(r.store), [sicilian, { ...najdorf, name: 'English Attack' }]);
});

test('rename refuses a name that another entry has, or no name', () => {
  const store = saved(najdorf, sicilian);
  assert.deepEqual(renamePosition(store, 'Najdorf 6.Be3', '1.e4 c5'), { kind: 'taken' });
  assert.deepEqual(renamePosition(store, 'Najdorf 6.Be3', '  '), { kind: 'no-name' });
  assert.equal(renamePosition(store, 'Najdorf 6.Be3', 'Najdorf 6.Be3').kind, 'renamed');
});

test('in setup the list, Save, and Copy FEN work, and Copy PGN is not offered', () => {
  assert.deepEqual(savedControls({ mode: 'setup', playout: false, busy: false }), {
    list: true,
    row: true,
    save: true,
    pgnShown: false,
  });
});

test('during a play-out and after it, Copy PGN sits next to Copy FEN', () => {
  assert.deepEqual(savedControls({ mode: 'playout', playout: true, busy: false }), {
    list: true,
    row: true,
    save: true,
    pgnShown: true,
  });
});

test('in the piece editor the row is hidden and the list does nothing', () => {
  const controls = savedControls({ mode: 'editor', playout: false, busy: false });
  assert.equal(controls.row, false);
  assert.equal(controls.list, false);
});

test('while a request is out or a play-out is starting, nothing saves or loads', () => {
  for (const c of [
    savedControls({ mode: 'setup', playout: false, busy: true }),
    savedControls({ mode: 'playout', playout: true, busy: true }),
    savedControls({ mode: 'playout', playout: false, busy: false }),
  ]) {
    assert.equal(c.list, false);
    assert.equal(c.save, false);
  }
});

test('the remembered settings follow the setup pickers and keep mute', () => {
  const store = { ...saved(najdorf), settings: { ...DEFAULT_SETTINGS, muted: true } };
  const next = rememberSettings(store, { color: 'black', level: 1900, opponentRating: 2000 });
  assert.deepEqual(next.settings, {
    opponentRatingOverride: 2000,
    lastColor: 'black',
    lastLevel: 1900,
    muted: true,
  });
  assert.deepEqual(next.positions, store.positions);
});

test('the mute button turns sound off and on and leaves the other settings and the list', () => {
  const picked = { opponentRatingOverride: 2000, lastColor: 'black', lastLevel: 1900 } as const;
  const store = { ...saved(najdorf), settings: { ...picked, muted: false } };

  const muted = setMuted(store, true);
  assert.deepEqual(muted.settings, { ...picked, muted: true });
  assert.deepEqual(muted.positions, [najdorf]);
  assert.deepEqual(setMuted(muted, false).settings, { ...picked, muted: false });
  // It survives a reload.
  assert.equal(restoreStore(JSON.stringify(muted)).settings.muted, true);
});

test('the store comes back from localStorage as it was written', () => {
  const store = {
    ...saved(najdorf, sicilian),
    deleted: { ...sicilian, name: 'Old' },
    settings: { opponentRatingOverride: 2000, lastColor: 'black', lastLevel: 1900, muted: true },
  } as const;
  assert.deepEqual(restoreStore(JSON.stringify(store)), store);
});

test('a browser with nothing stored, or something unreadable, starts with an empty list', () => {
  assert.deepEqual(restoreStore(null), EMPTY_STORE);
  assert.deepEqual(restoreStore('not json'), EMPTY_STORE);
  assert.deepEqual(restoreStore('[1, 2]'), EMPTY_STORE);
});

test('an entry stored with a level, as before levels left the list, reads without it', () => {
  // The level is the player's setting, so an old entry's level is ignored, whatever it is.
  const stored = {
    positions: [
      { ...najdorf, level: 1900 },
      { ...sicilian, level: 1550 },
    ],
    deleted: { ...sicilian, name: 'Old', level: 2200 },
    settings: DEFAULT_SETTINGS,
  };
  const store = restoreStore(JSON.stringify(stored));
  assert.deepEqual(store, {
    positions: [najdorf, sicilian],
    deleted: { ...sicilian, name: 'Old' },
    settings: DEFAULT_SETTINGS,
  });
  // The next write leaves the level out.
  assert.doesNotMatch(JSON.stringify(store), /level"/);
});

test('an unreadable entry or setting is dropped and the rest is kept', () => {
  const stored = {
    positions: [najdorf, { ...sicilian, color: 'red' }, { name: 'x' }, 7],
    deleted: { name: 'half an entry' },
    settings: { opponentRatingOverride: 3000, lastColor: 'red', lastLevel: 1700, muted: 'yes' },
  };
  assert.deepEqual(restoreStore(JSON.stringify(stored)), {
    positions: [najdorf],
    deleted: null,
    settings: { ...DEFAULT_SETTINGS, lastLevel: 1700 },
  });
});
