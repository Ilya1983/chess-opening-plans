import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EMPTY_STORE, type SavedPosition, type SavedStore } from './saved.js';
import {
  exportFile,
  importMessage,
  mergeImport,
  readImport,
  type CheckedFile,
} from './transfer.js';

const NAJDORF = 'rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N1B3/PPP2PPP/R2QKB1R b KQkq - 1 6';
const SICILIAN = 'rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';

const najdorf: SavedPosition = {
  name: 'Najdorf',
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

const store: SavedStore = {
  positions: [najdorf, sicilian],
  deleted: { ...sicilian, name: 'Deleted one' },
  settings: { opponentRatingOverride: 2000, lastColor: 'black', lastLevel: 1900, muted: true },
};

test('Export writes the list and the settings in the agreed layout, without the deleted entry', () => {
  const file = exportFile(store, new Date(2026, 10, 14, 23, 30));
  assert.equal(file.name, 'pos-chess-export-2026-11-14.json');
  assert.deepEqual(JSON.parse(file.text), {
    format: 'pos-chess-export',
    version: 1,
    savedPositions: [
      {
        name: '1.e4 c5',
        fen: SICILIAN,
        color: 'white',
        lastPlayed: '2026-11-12T08:30:00.000Z',
      },
      {
        name: 'Najdorf',
        fen: NAJDORF,
        color: 'black',
        lastPlayed: '2026-11-10T12:00:00.000Z',
      },
    ],
    settings: { opponentRatingOverride: 2000, lastColor: 'black', lastLevel: 1900, muted: true },
  });
});

/** The server's FEN check as the page sees it: every FEN here checks out unchanged. */
const allGood = async (fen: string): Promise<string | null> => fen;

/** A file as another browser's Export writes it. */
function file(positions: readonly SavedPosition[], settings: object = store.settings): string {
  return JSON.stringify({
    format: 'pos-chess-export',
    version: 1,
    savedPositions: positions,
    settings,
  });
}

/** Reads and checks a file with every FEN accepted, as the page does before it merges. */
async function checked(text: string): Promise<CheckedFile> {
  const r = await readImport(text, allGood);
  if (r.kind !== 'read') throw new Error(`The file was rejected: ${r.reason}`);
  return r.file;
}

test('Import into a browser with no saved positions takes the list and the settings', async () => {
  const r = mergeImport(EMPTY_STORE, await checked(exportFile(store, new Date()).text));
  assert.deepEqual(r.store, { ...store, deleted: null, positions: [sicilian, najdorf] });
  assert.deepEqual(r.summary, { added: 2, duplicates: 0, renamed: 0, badFen: [] });
  assert.deepEqual(r.settingsTaken, store.settings);
});

const local: SavedStore = {
  positions: [najdorf],
  deleted: null,
  settings: { opponentRatingOverride: null, lastColor: 'white', lastLevel: 1500, muted: false },
};

test('Import merges: an identical entry is skipped and the others are added', async () => {
  const r = mergeImport(local, await checked(file([najdorf, sicilian])));
  assert.deepEqual(r.store.positions, [najdorf, sicilian]);
  assert.deepEqual(r.summary, { added: 1, duplicates: 1, renamed: 0, badFen: [] });
});

test('Import keeps the browser settings when it already has saved positions', async () => {
  const r = mergeImport(local, await checked(file([sicilian])));
  assert.equal(r.store.settings, local.settings);
  assert.equal(r.settingsTaken, null);
});

test('the merge looks at the list it is given, not the list when the file was read', async () => {
  const file1 = await checked(file([sicilian]));
  assert.deepEqual(mergeImport(EMPTY_STORE, file1).settingsTaken, store.settings);
  // An entry saved while the FENs were being checked keeps the browser's settings and stays.
  const r = mergeImport(local, file1);
  assert.equal(r.settingsTaken, null);
  assert.deepEqual(r.store.positions, [najdorf, sicilian]);
});

test('an entry with a name in the list and different content comes in as " (2)"', async () => {
  const asWhite = { ...najdorf, color: 'white' as const };
  const r = mergeImport(local, await checked(file([asWhite])));
  assert.deepEqual(r.store.positions, [najdorf, { ...asWhite, name: 'Najdorf (2)' }]);
  assert.deepEqual(r.summary, { added: 0, duplicates: 0, renamed: 1, badFen: [] });

  const again = mergeImport(r.store, await checked(file([asWhite])));
  assert.equal(again.store.positions.length, 2);
});

test('Import reads entries with or without a level and leaves the level out', async () => {
  // Exports written before levels left the list carry one; the level is the player's setting.
  const old = [
    { ...najdorf, level: 1900 },
    { ...sicilian, level: 1550 },
  ];
  const r = mergeImport(EMPTY_STORE, await checked(file(old as SavedPosition[])));
  assert.deepEqual(r.store.positions, [najdorf, sicilian]);
  assert.deepEqual(r.summary, { added: 2, duplicates: 0, renamed: 0, badFen: [] });
});

test('an entry with the same name, FEN, and color is a duplicate, whatever level it had', async () => {
  const withLevel = { ...najdorf, level: 2100 } as SavedPosition;
  const r = mergeImport(local, await checked(file([withLevel])));
  assert.deepEqual(r.store.positions, [najdorf]);
  assert.deepEqual(r.summary, { added: 0, duplicates: 1, renamed: 0, badFen: [] });
});

test('every FEN goes to the server, and an entry it refuses is left out by name', async () => {
  const sent: string[] = [];
  const refusesSicilian = async (fen: string) => {
    sent.push(fen);
    return fen === SICILIAN ? null : fen;
  };
  const r = await readImport(file([najdorf, sicilian]), refusesSicilian);
  assert.deepEqual(sent, [NAJDORF, SICILIAN]);
  assert.equal(r.kind, 'read');
  if (r.kind !== 'read') return;
  const merged = mergeImport(EMPTY_STORE, r.file);
  assert.deepEqual(merged.store.positions, [najdorf]);
  assert.deepEqual(merged.summary.badFen, ['1.e4 c5']);
});

test('an entry is saved with the FEN as the server writes it', async () => {
  const r = await readImport(file([najdorf]), async () => 'server fen');
  assert.equal(
    r.kind === 'read' && mergeImport(EMPTY_STORE, r.file).store.positions[0]?.fen,
    'server fen',
  );
});

test('Import rejects a file of an unknown format or version, or with an unreadable entry', async () => {
  const cases: [string, string][] = [
    ['not json', 'This file is not a Chess Opening Plans export.'],
    ['[]', 'This file is not a Chess Opening Plans export.'],
    [
      JSON.stringify({ format: 'other', version: 1 }),
      'This file is not a Chess Opening Plans export.',
    ],
    [
      JSON.stringify({ format: 'pos-chess-export', version: 2, savedPositions: [] }),
      'This export has version 2, which this app does not read.',
    ],
    [
      file([{ ...najdorf, color: 'red' } as unknown as SavedPosition]),
      'This export has a saved position that cannot be read.',
    ],
    [
      JSON.stringify({ format: 'pos-chess-export', version: 1 }),
      'This export has a saved position that cannot be read.',
    ],
  ];
  for (const [text, reason] of cases) {
    assert.deepEqual(await readImport(text, allGood), { kind: 'rejected', reason }, text);
  }
});

test('an Export file made before the rename still imports', async () => {
  // The text Export wrote at 2a1ce09, before the rename.
  const before = `{
  "format": "pos-chess-export",
  "version": 1,
  "savedPositions": [
    {
      "name": "Najdorf",
      "fen": "${NAJDORF}",
      "color": "black",
      "lastPlayed": "2026-11-10T12:00:00.000Z"
    }
  ],
  "settings": {
    "opponentRatingOverride": null,
    "lastColor": "black",
    "lastLevel": 1900,
    "muted": false
  }
}
`;
  assert.deepEqual(await readImport(before, allGood), {
    kind: 'read',
    file: {
      entries: [najdorf],
      badFen: [],
      settings: { opponentRatingOverride: null, lastColor: 'black', lastLevel: 1900, muted: false },
    },
  });
});

test('the Import message says what came in and what did not', () => {
  assert.equal(
    importMessage({ added: 2, duplicates: 0, renamed: 0, badFen: [] }),
    'Imported 2 saved positions.',
  );
  assert.equal(
    importMessage({ added: 1, duplicates: 3, renamed: 1, badFen: ['Old line', 'Typo'] }),
    'Imported 2 saved positions, 1 of them with a number added to a name in use. ' +
      'Skipped 3 already in the list. ' +
      'Left out 2 whose FEN needs fixing: Old line, Typo.',
  );
  assert.equal(
    importMessage({ added: 0, duplicates: 1, renamed: 0, badFen: [] }),
    'Imported 0 saved positions. Skipped 1 already in the list.',
  );
  assert.equal(
    importMessage({ added: 1, duplicates: 0, renamed: 0, badFen: [] }),
    'Imported 1 saved position.',
  );
});

test('a month and day under ten get a leading zero in the file name', () => {
  assert.equal(
    exportFile(EMPTY_STORE, new Date(2027, 0, 5)).name,
    'pos-chess-export-2027-01-05.json',
  );
});
