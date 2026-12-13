// Export and Import: the saved positions and the settings as a JSON file, for backup and for
// moving between browsers.

import {
  listed,
  readEntry,
  readSettings,
  type SavedPosition,
  type SavedStore,
  type Settings,
} from './saved.js';

export const EXPORT_FORMAT = 'pos-chess-export';
export const EXPORT_VERSION = 1;

const twoDigits = (n: number): string => String(n).padStart(2, '0');

/** The Export file for `today`, in the browser's local date: its name and its text. */
export function exportFile(store: SavedStore, today: Date): { name: string; text: string } {
  const date = `${today.getFullYear()}-${twoDigits(today.getMonth() + 1)}-${twoDigits(today.getDate())}`;
  const s = store.settings;
  const file = {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    savedPositions: listed(store).map(({ name, fen, color, lastPlayed }) => ({
      name,
      fen,
      color,
      lastPlayed,
    })),
    settings: {
      opponentRatingOverride: s.opponentRatingOverride,
      lastColor: s.lastColor,
      lastLevel: s.lastLevel,
      muted: s.muted,
    },
  };
  return { name: `pos-chess-export-${date}.json`, text: `${JSON.stringify(file, null, 2)}\n` };
}

/** What an Import did, for the message under the Import button. */
export interface ImportSummary {
  readonly added: number;
  /** Entries identical to one in the list: same name, FEN, and color. */
  readonly duplicates: number;
  /** Entries added under their name with " (2)" or a higher number appended. */
  readonly renamed: number;
  /** The names of entries whose FEN the server refused. */
  readonly badFen: readonly string[];
}

const positionsText = (n: number): string => `${n} saved position${n === 1 ? '' : 's'}`;

/** The message under the Import button after an Import. */
export function importMessage({ added, duplicates, renamed, badFen }: ImportSummary): string {
  let text = `Imported ${positionsText(added + renamed)}`;
  text += renamed ? `, ${renamed} of them with a number added to a name in use.` : '.';
  if (duplicates) text += ` Skipped ${duplicates} already in the list.`;
  if (badFen.length) {
    text += ` Left out ${badFen.length} whose FEN needs fixing: ${badFen.join(', ')}.`;
  }
  return text;
}

/** An Export file read and checked by the server, ready to merge into the list. */
export interface CheckedFile {
  /** The entries whose FEN the server accepted, with the FEN as the server writes it. */
  readonly entries: readonly SavedPosition[];
  /** The names of entries whose FEN the server refused. */
  readonly badFen: readonly string[];
  readonly settings: Settings;
}

export type ReadResult =
  | { readonly kind: 'read'; readonly file: CheckedFile }
  | { readonly kind: 'rejected'; readonly reason: string };

export interface MergeResult {
  readonly store: SavedStore;
  readonly summary: ImportSummary;
  /** The file's settings when the list was empty and took them, so the pickers follow; else null. */
  readonly settingsTaken: Settings | null;
}

/**
 * The server's FEN check: the FEN as the server writes it, or null when the server refuses it.
 * It throws when the server cannot be asked, which stops the Import.
 */
export type FenCheck = (fen: string) => Promise<string | null>;

const sameContent = (a: SavedPosition, b: SavedPosition): boolean =>
  a.fen === b.fen && a.color === b.color;

const NOT_AN_EXPORT = 'This file is not a Chess Opening Plans export.';

/**
 * Reads an Export file and sends every FEN through `checkFen`. It does not look at the list, which
 * may change while the server answers; `mergeImport` takes the list as it is afterwards.
 */
export async function readImport(text: string, checkFen: FenCheck): Promise<ReadResult> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { kind: 'rejected', reason: NOT_AN_EXPORT };
  }
  if (typeof raw !== 'object' || raw === null || !('format' in raw)) {
    return { kind: 'rejected', reason: NOT_AN_EXPORT };
  }
  const file = raw as Record<string, unknown>;
  if (file['format'] !== EXPORT_FORMAT) return { kind: 'rejected', reason: NOT_AN_EXPORT };
  if (file['version'] !== EXPORT_VERSION) {
    return {
      kind: 'rejected',
      reason: `This export has version ${String(file['version'])}, which this app does not read.`,
    };
  }
  const list = file['savedPositions'];
  const entries = Array.isArray(list) ? list.map(readEntry) : null;
  if (!entries || entries.some((e) => e === null)) {
    return { kind: 'rejected', reason: 'This export has a saved position that cannot be read.' };
  }

  const accepted: SavedPosition[] = [];
  const badFen: string[] = [];
  for (const entry of entries as SavedPosition[]) {
    const fen = await checkFen(entry.fen);
    if (fen === null) badFen.push(entry.name);
    else accepted.push({ ...entry, fen });
  }
  return {
    kind: 'read',
    file: { entries: accepted, badFen, settings: readSettings(file['settings']) },
  };
}

/**
 * Merges a checked file into the list. The file's settings apply only when the list has no saved
 * positions yet.
 */
export function mergeImport(store: SavedStore, file: CheckedFile): MergeResult {
  const positions = [...store.positions];
  let added = 0;
  let duplicates = 0;
  let renamed = 0;
  for (const incoming of file.entries) {
    // The name, then "name (2)", "name (3)": an identical entry under one of them is a duplicate,
    // so importing the same file twice adds nothing.
    let name = incoming.name;
    let duplicate = false;
    for (let n = 2; ; n++) {
      const existing = positions.find((p) => p.name === name);
      if (!existing) break;
      if (sameContent(existing, incoming)) {
        duplicate = true;
        break;
      }
      name = `${incoming.name} (${n})`;
    }
    if (duplicate) {
      duplicates++;
      continue;
    }
    if (name !== incoming.name) renamed++;
    else added++;
    positions.push({ ...incoming, name });
  }
  const settingsTaken = store.positions.length === 0 ? file.settings : null;
  return {
    store: { ...store, positions, settings: settingsTaken ?? store.settings },
    summary: { added, duplicates, renamed, badFen: file.badFen },
    settingsTaken,
  };
}
