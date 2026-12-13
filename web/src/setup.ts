// Setup: the pickers' values, the status line, which controls work, and what the tab remembers
// across a reload.

import { scoresheet } from './playout-view.js';
import type { Color } from './status.js';

export const INITIAL_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const steps = (from: number, to: number): number[] =>
  Array.from({ length: (to - from) / 100 + 1 }, (_, i) => from + i * 100);

/** The level picker: 1000 to 2200 in steps of 100. */
export const LEVELS: readonly number[] = steps(1000, 2200);
/** The opponent rating override: 600 to 2600, the range Maia-3 was trained on. */
export const OPPONENT_RATINGS: readonly number[] = steps(600, 2600);

export type Mode = 'setup' | 'editor' | 'playout';

/**
 * What a tab keeps in sessionStorage, so a reload returns to the same setup board and mode. The
 * color, level, and opponent rating are remembered settings for every tab, in `saved.ts`.
 */
export interface SetupMemory {
  readonly mode: Mode;
  readonly baseFen: string;
  readonly moves: readonly string[];
  /** The saved position loaded into setup, whose name the Save field offers. */
  readonly savedName: string | null;
}

export const DEFAULT_MEMORY: SetupMemory = {
  mode: 'setup',
  baseFen: INITIAL_FEN,
  moves: [],
  savedName: null,
};

/** Reads what the tab stored. Anything missing or out of range falls back to the default. */
export function restoreMemory(stored: string | null): SetupMemory {
  let raw: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(stored ?? 'null');
    if (typeof parsed !== 'object' || parsed === null) return DEFAULT_MEMORY;
    raw = parsed as Record<string, unknown>;
  } catch {
    return DEFAULT_MEMORY;
  }
  const d = DEFAULT_MEMORY;
  const moves = raw['moves'];
  return {
    mode: raw['mode'] === 'playout' ? 'playout' : 'setup',
    baseFen: typeof raw['baseFen'] === 'string' ? raw['baseFen'] : d.baseFen,
    moves:
      Array.isArray(moves) && moves.every((m) => typeof m === 'string')
        ? (moves as string[])
        : d.moves,
    savedName: typeof raw['savedName'] === 'string' ? raw['savedName'] : null,
  };
}

/** Moves in short notation with their numbers, such as "1.e4 c5 2.Nf3" or "6...e5 7.Nb3". */
function numbered(fen: string, sans: readonly string[]): string {
  return scoresheet(fen, sans)
    .map(({ number, white, black }) => {
      const first = white ? `${number}.${white.san}` : `${number}...${black?.san ?? ''}`;
      return white && black ? `${first} ${black.san}` : first;
    })
    .join(' ');
}

/** The saved position loaded into setup. Its color is null once it is no longer in the list. */
export interface LoadedName {
  readonly name: string;
  readonly color: Color | null;
}

/** A loaded saved position's name without a trailing ", White" or ", Black". */
const withoutColor = (name: string): string => name.replace(/, (White|Black)$/, '');

/**
 * The name the Save field offers for the setup board, ending with the color the player takes: the
 * setup moves from the initial position ("1.e4 c5 2.Nf3, Black"), "Initial position", or "Pasted
 * FEN". A saved position loaded into setup in its own color with no moves after it keeps its name,
 * so Save asks to overwrite it. With moves after it or the other color, the name loses its color
 * and gains the moves and the color picked: "Najdorf 6...e5 7.Nb3, White". A loaded position no
 * longer in the list is named for the color picked, since its own color is not known.
 */
export function defaultName(
  baseFen: string,
  sans: readonly string[],
  loaded: LoadedName | null,
  color: Color,
): string {
  if (loaded !== null && sans.length === 0 && loaded.color === color) return loaded.name;
  const moves = sans.length ? numbered(baseFen, sans) : '';
  const position =
    loaded !== null
      ? [withoutColor(loaded.name), moves].filter(Boolean).join(' ')
      : baseFen !== INITIAL_FEN
        ? 'Pasted FEN'
        : moves || 'Initial position';
  return `${position}, ${capitalized(color)}`;
}

/** A name the Save field offered, with the setup input apart from the color, and the color. */
export interface NameOffer {
  readonly input: string;
  readonly name: string;
  readonly color: Color;
}

/**
 * What the Save field holds after the offered name changes. A new start position, setup moves, or
 * loaded saved position replace the field. A color change alone replaces only the name it offered,
 * so a name the player typed stays.
 */
export function saveFieldValue(field: string, last: NameOffer | null, next: NameOffer): string {
  if (last === null || next.input !== last.input) return next.name;
  return field === last.name ? next.name : field;
}

/**
 * Whether a new offer closes the "Overwrite it?" question and clears the message under Save: when
 * the player changed the setup input or the color. A name that changed only because the stored
 * list did, such as the loaded entry overwritten in the other color, leaves both as they are.
 */
export function closesSaveQuestion(last: NameOffer | null, next: NameOffer): boolean {
  return last === null || next.input !== last.input || next.color !== last.color;
}

export const capitalized = (c: Color): string => (c === 'white' ? 'White' : 'Black');

/** The status line above the board in setup. */
export function setupStatus(turn: Color, check: boolean, gameOver: string | null): string {
  if (gameOver === 'checkmate') return 'Checkmate. Undo a move to start a play-out.';
  if (gameOver === 'stalemate') return 'Stalemate. Undo a move to start a play-out.';
  return `${capitalized(turn)} to move${check ? ', in check' : ''}`;
}

export interface SetupControlsInput {
  /** The server's setup board, or null before its first answer. */
  readonly setup: { readonly gameOver: string | null } | null;
  /** The moves played by hand on the setup board. */
  readonly moveCount: number;
  /** A request is out or the promotion picker is open. */
  readonly busy: boolean;
}

/** Which setup controls work now. */
export interface SetupControls {
  readonly undo: boolean;
  /** Load FEN and Initial position. */
  readonly position: boolean;
  readonly editor: boolean;
  /** Play as, Level, Opponent rating, and its Clear button. */
  readonly settings: boolean;
  readonly start: boolean;
}

export function setupControls({ setup, moveCount, busy }: SetupControlsInput): SetupControls {
  return {
    undo: !busy && moveCount > 0,
    position: !busy,
    editor: !busy && setup !== null,
    settings: !busy,
    start: !busy && setup !== null && setup.gameOver === null,
  };
}
