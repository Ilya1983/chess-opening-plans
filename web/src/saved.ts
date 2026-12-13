// The saved positions list and the remembered settings, kept in localStorage. Every change is a
// pure function from one store to the next; the page reads the store, applies one, and writes it.

import { LEVELS, OPPONENT_RATINGS, type Mode } from './setup.js';
import type { Color } from './status.js';

/**
 * A start position kept for reuse. Names are unique in the list. It has no level: the level is the
 * player's setting, remembered in `Settings.lastLevel`.
 */
export interface SavedPosition {
  readonly name: string;
  readonly fen: string;
  readonly color: Color;
  /** When it was last played or saved, as an ISO date, so the list sorts by it. */
  readonly lastPlayed: string;
}

/** What the browser remembers across tabs and restarts. */
export interface Settings {
  readonly opponentRatingOverride: number | null;
  readonly lastColor: Color;
  readonly lastLevel: number;
  readonly muted: boolean;
}

export interface SavedStore {
  readonly positions: readonly SavedPosition[];
  /** The last deleted entry, which the Undo notice can put back. */
  readonly deleted: SavedPosition | null;
  readonly settings: Settings;
}

export const DEFAULT_SETTINGS: Settings = {
  opponentRatingOverride: null,
  lastColor: 'white',
  lastLevel: 1500,
  muted: false,
};

export const EMPTY_STORE: SavedStore = { positions: [], deleted: null, settings: DEFAULT_SETTINGS };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isColor = (v: unknown): v is Color => v === 'white' || v === 'black';

/**
 * A saved position read from storage or a file, or null when any field is missing or wrong. A
 * `level`, which entries had before the level became the player's setting alone, is ignored.
 */
export function readEntry(raw: unknown): SavedPosition | null {
  if (!isRecord(raw)) return null;
  const { name, fen, color, lastPlayed } = raw;
  if (typeof name !== 'string' || !name.trim() || typeof fen !== 'string') return null;
  if (!isColor(color) || typeof lastPlayed !== 'string') return null;
  return { name: name.trim(), fen, color, lastPlayed };
}

/** The settings read from storage or a file. A missing or wrong one is the default. */
export function readSettings(raw: unknown): Settings {
  const r = isRecord(raw) ? raw : {};
  const d = DEFAULT_SETTINGS;
  const override = r['opponentRatingOverride'];
  const level = r['lastLevel'];
  return {
    opponentRatingOverride: OPPONENT_RATINGS.includes(override as number)
      ? (override as number)
      : d.opponentRatingOverride,
    lastColor: isColor(r['lastColor']) ? r['lastColor'] : d.lastColor,
    lastLevel: LEVELS.includes(level as number) ? (level as number) : d.lastLevel,
    muted: typeof r['muted'] === 'boolean' ? r['muted'] : d.muted,
  };
}

/** Reads what the browser stored. What cannot be read is left out. */
export function restoreStore(stored: string | null): SavedStore {
  let raw: unknown;
  try {
    raw = JSON.parse(stored ?? 'null');
  } catch {
    return EMPTY_STORE;
  }
  if (!isRecord(raw)) return EMPTY_STORE;
  const positions = Array.isArray(raw['positions']) ? raw['positions'] : [];
  return {
    positions: positions.map(readEntry).filter((p) => p !== null),
    deleted: readEntry(raw['deleted']),
    settings: readSettings(raw['settings']),
  };
}

/** The list as the left column shows it: the last played first. */
export function listed(store: SavedStore): SavedPosition[] {
  return [...store.positions].sort((a, b) => b.lastPlayed.localeCompare(a.lastPlayed));
}

/** The setup pickers as the browser remembers them for the next tab or restart. */
export function rememberSettings(
  store: SavedStore,
  picked: { readonly color: Color; readonly level: number; readonly opponentRating: number | null },
): SavedStore {
  return {
    ...store,
    settings: {
      ...store.settings,
      opponentRatingOverride: picked.opponentRating,
      lastColor: picked.color,
      lastLevel: picked.level,
    },
  };
}

/** The mute button: sounds off or on, for every tab and the next start. */
export function setMuted(store: SavedStore, muted: boolean): SavedStore {
  return { ...store, settings: { ...store.settings, muted } };
}

/** Records that the entry of that name was played at `when`, which moves it to the top. */
export function markPlayed(store: SavedStore, name: string, when: string): SavedStore {
  return {
    ...store,
    positions: store.positions.map((p) => (p.name === name ? { ...p, lastPlayed: when } : p)),
  };
}

/** The name, or the name with " (2)", " (3)", and so on: the first that no entry has. */
export function freeName(positions: readonly SavedPosition[], name: string): string {
  const taken = new Set(positions.map((p) => p.name));
  let candidate = name;
  for (let n = 2; taken.has(candidate); n++) candidate = `${name} (${n})`;
  return candidate;
}

/** Removes the entry at once. It replaces the entry the Undo notice held before. */
export function deletePosition(store: SavedStore, name: string): SavedStore {
  const entry = store.positions.find((p) => p.name === name);
  if (!entry) return store;
  return { ...store, positions: store.positions.filter((p) => p !== entry), deleted: entry };
}

/** Puts the deleted entry back with its last-played time, under a free name. */
export function undoDelete(store: SavedStore): SavedStore {
  const entry = store.deleted;
  if (!entry) return store;
  const back = { ...entry, name: freeName(store.positions, entry.name) };
  return { ...store, positions: [...store.positions, back], deleted: null };
}

/** OK on the Undo notice: the deleted entry is gone for good. */
export function forgetDeleted(store: SavedStore): SavedStore {
  return { ...store, deleted: null };
}

export type RenameResult =
  | { readonly kind: 'renamed'; readonly store: SavedStore }
  | { readonly kind: 'taken' }
  | { readonly kind: 'no-name' };

/** Gives the entry a new trimmed name, unless another entry has it. */
export function renamePosition(store: SavedStore, from: string, to: string): RenameResult {
  const name = to.trim();
  if (!name) return { kind: 'no-name' };
  if (name !== from && store.positions.some((p) => p.name === name)) return { kind: 'taken' };
  return {
    kind: 'renamed',
    store: {
      ...store,
      positions: store.positions.map((p) => (p.name === from ? { ...p, name } : p)),
    },
  };
}

export interface SavedControlsInput {
  readonly mode: Mode;
  /** The server has answered with the play-out. */
  readonly playout: boolean;
  /** A request is out or the promotion picker is open. */
  readonly busy: boolean;
}

/** Which parts of the saved positions list and the "This start position" row work now. */
export interface SavedControls {
  /** Loading an entry into setup, Play, and the entry menus. */
  readonly list: boolean;
  /** The "This start position" row is shown. */
  readonly row: boolean;
  /** Save and Copy FEN, and Copy PGN where it is shown. */
  readonly save: boolean;
  readonly pgnShown: boolean;
}

export function savedControls({ mode, playout, busy }: SavedControlsInput): SavedControls {
  switch (mode) {
    case 'setup':
      return { list: !busy, row: true, save: !busy, pgnShown: false };
    case 'editor':
      return { list: false, row: false, save: false, pgnShown: false };
    case 'playout': {
      const ready = playout && !busy;
      return { list: ready, row: true, save: ready, pgnShown: true };
    }
  }
}

export type SaveResult =
  | { readonly kind: 'saved'; readonly store: SavedStore }
  | { readonly kind: 'exists' }
  | { readonly kind: 'no-name' };

/**
 * Adds the entry under its trimmed name. An entry of that name already in the list stays, and the
 * result is 'exists', unless `overwrite` replaces it.
 */
export function savePosition(
  store: SavedStore,
  entry: SavedPosition,
  { overwrite = false } = {},
): SaveResult {
  const name = entry.name.trim();
  if (!name) return { kind: 'no-name' };
  const others = store.positions.filter((p) => p.name !== name);
  if (others.length < store.positions.length && !overwrite) return { kind: 'exists' };
  return { kind: 'saved', store: { ...store, positions: [...others, { ...entry, name }] } };
}
