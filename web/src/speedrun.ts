// Speedrun games for saved positions: the count on each saved entry and the section under "This
// start position" when one is loaded. The server answers from the speedrun index.

import type { Mode } from './setup.js';
import type { Color } from './status.js';

/** No index file, an index that holds no games, or one that holds games, as the private backend
 * answers. "unavailable": the server has no backend that answers. */
export type IndexState = 'missing' | 'empty' | 'ready' | 'unavailable';

/** A speedrun game as POST /api/speedrun/games returns it. Optional fields are null. */
export interface SpeedrunGame {
  readonly videoId: string;
  readonly title: string;
  /** The video's release date, YYYY-MM-DD. */
  readonly released: string;
  readonly speedrunner: string;
  readonly startSecond: number;
  /** The color the speedrunner played. */
  readonly color: Color;
  readonly source: 'frames' | 'archive';
  readonly ply: number | null;
  readonly pgn: string | null;
  readonly whiteRating: number | null;
  readonly blackRating: number | null;
  readonly result: '1-0' | '0-1' | '1/2-1/2' | null;
  readonly opponent: string | null;
  readonly gameUrl: string | null;
  /** The video at the game's start. */
  readonly link: string;
}

export interface ResultChip {
  readonly text: 'W' | 'L' | '½';
  readonly kind: 'won' | 'lost' | 'drew';
  readonly title: 'Won' | 'Lost' | 'Drew';
}

/** One line of a game list. A part the game lacks is null and left out. */
export interface GameRow {
  readonly result: ResultChip | null;
  readonly episode: string | null;
  readonly opponentRating: string | null;
  readonly date: string;
  readonly start: string;
  readonly link: string;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2023-04-12" as "12 Apr 2023". */
function dateText(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  return `${day} ${MONTHS[(month ?? 1) - 1]} ${year}`;
}

/** Seconds into the video as "27:38", or "1:02:05" past an hour. */
function timeText(seconds: number): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  const h = Math.floor(seconds / 3600);
  const m = Math.floor(seconds / 60) % 60;
  const s = seconds % 60;
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

function resultChip(result: SpeedrunGame['result'], color: Color): ResultChip | null {
  if (result === null) return null;
  if (result === '1/2-1/2') return { text: '½', kind: 'drew', title: 'Drew' };
  const won = (result === '1-0') === (color === 'white');
  return won
    ? { text: 'W', kind: 'won', title: 'Won' }
    : { text: 'L', kind: 'lost', title: 'Lost' };
}

export function gameRow(g: SpeedrunGame): GameRow {
  const episode = /#(\d+)/.exec(g.title)?.[1];
  const opponentRating = g.color === 'white' ? g.blackRating : g.whiteRating;
  return {
    result: resultChip(g.result, g.color),
    episode: episode ? `#${episode}` : null,
    opponentRating: opponentRating === null ? null : `vs ${opponentRating}`,
    date: dateText(g.released),
    start: `▶ ${timeText(g.startSecond)}`,
    link: g.link,
  };
}

/** The count beside a saved entry's color, or null when no game reached it. */
export function gamesCount(n: number): string | null {
  if (n === 0) return null;
  return `▶ ${n} game${n === 1 ? '' : 's'}`;
}

/** What POST /api/speedrun/games answers: one entry per FEN asked, in order. */
export interface SpeedrunAnswer {
  readonly index: IndexState;
  readonly positions: readonly { readonly fen: string; readonly games: readonly SpeedrunGame[] }[];
}

/**
 * What the page has learned from the server: the index's state and the games per position, and
 * the positions asked about whose answer has not come yet. The server's answers are kept until a
 * reload.
 */
export interface Lookups {
  /** Null until the server first answers. */
  readonly index: IndexState | null;
  /** By `lookupKey`. */
  readonly games: ReadonlyMap<string, readonly SpeedrunGame[]>;
  /** By `lookupKey`: the positions of the requests out. */
  readonly out: ReadonlySet<string>;
}

/** What the page says of speedrun games while the server has no backend that answers. */
export const UNAVAILABLE = 'Speedrun games are unavailable.';

export const NO_LOOKUPS: Lookups = { index: null, games: new Map(), out: new Set() };

/** The key of a position and the color the speedrunner played in it. */
export const lookupKey = (fen: string, color: Color): string => `${color} ${fen}`;

/** The lookups with the server's answer for positions asked with `color`. */
export function withAnswer(lookups: Lookups, color: Color, answer: SpeedrunAnswer): Lookups {
  const games = new Map(lookups.games);
  for (const p of answer.positions) games.set(lookupKey(p.fen, color), p.games);
  return { ...lookups, index: answer.index, games };
}

/** A position and the color the speedrunner played in it. */
export interface Entry {
  readonly fen: string;
  readonly color: Color;
}

/** One request to POST /api/speedrun/games: the positions asked about with one color. */
export interface GamesAsk {
  readonly color: Color;
  readonly fens: readonly string[];
}

export type LookupEvent =
  /** The positions the page wants games for, and whether the app answers now. */
  | { readonly kind: 'wanted'; readonly entries: readonly Entry[]; readonly online: boolean }
  | { readonly kind: 'answered'; readonly ask: GamesAsk; readonly answer: SpeedrunAnswer }
  | { readonly kind: 'failed'; readonly ask: GamesAsk };

/** The lookups after `event`, and the requests to send. Nothing changes is the same lookups. */
export function lookupStep(
  lookups: Lookups,
  event: LookupEvent,
): { lookups: Lookups; asks: readonly GamesAsk[] } {
  switch (event.kind) {
    case 'wanted': {
      if (!event.online) return { lookups, asks: [] };
      const asks = toAsk(event.entries, lookups);
      if (asks.length === 0) return { lookups, asks };
      const out = new Set(lookups.out);
      for (const { color, fens } of asks) for (const fen of fens) out.add(lookupKey(fen, color));
      return { lookups: { ...lookups, out }, asks };
    }
    case 'answered':
      return {
        lookups: withAnswer(settled(lookups, event.ask), event.ask.color, event.answer),
        asks: [],
      };
    case 'failed':
      // Without an answer the positions show no games, and the next wanting asks again.
      return { lookups: settled(lookups, event.ask), asks: [] };
  }
}

/** The lookups with the positions of `ask` no longer out. */
function settled(lookups: Lookups, { color, fens }: GamesAsk): Lookups {
  const out = new Set(lookups.out);
  for (const fen of fens) out.delete(lookupKey(fen, color));
  return { ...lookups, out };
}

/** The count beside a saved entry, or null when there is none to show. */
export function entryCount(lookups: Lookups, entry: Entry): string | null {
  if (lookups.index !== 'ready') return null;
  return gamesCount(lookups.games.get(lookupKey(entry.fen, entry.color))?.length ?? 0);
}

/**
 * What to ask the server for the entries: one request per color, of the positions that have no
 * answer yet and are not out already.
 */
function toAsk(entries: readonly Entry[], lookups: Lookups): GamesAsk[] {
  const requests = (['white', 'black'] as const).map((color) => ({ color, fens: [] as string[] }));
  for (const { fen, color } of entries) {
    const key = lookupKey(fen, color);
    const request = requests.find((r) => r.color === color);
    if (lookups.games.has(key) || lookups.out.has(key) || request?.fens.includes(fen)) continue;
    request?.fens.push(fen);
  }
  return requests.filter((r) => r.fens.length > 0);
}

/** A list collapses to this many rows behind Show all. */
const FIRST_ROWS = 5;
/** An open list longer than this scrolls inside the panel. */
const SCROLL_PAST = 10;

export interface SectionInput {
  readonly mode: Mode;
  /** The saved position loaded into setup, or null. */
  readonly loaded: Entry | null;
  /** The setup board, or null before the server first answers. */
  readonly setupFen: string | null;
  readonly lookups: Lookups;
  /** The player opened Show all. */
  readonly showAll: boolean;
}

/** The "Speedrun games" section under "This start position". */
export type SpeedrunSection =
  | { readonly kind: 'hidden' }
  | { readonly kind: 'note'; readonly heading: string; readonly text: string }
  | {
      readonly kind: 'games';
      readonly heading: string;
      readonly intro: string;
      readonly rows: readonly GameRow[];
      /** "Show all 14" or "Show fewer", or null when every game fits. */
      readonly more: string | null;
      readonly scrolls: boolean;
    };

/**
 * The same position: pieces, side to move, castling, and en passant. The server writes en passant
 * only when a capture is possible, so these four fields are its position key.
 */
const samePosition = (a: string, b: string): boolean =>
  a.split(' ').slice(0, 4).join(' ') === b.split(' ').slice(0, 4).join(' ');

/** Games show for a saved position loaded into setup, while the board is still on it. */
function showsGames({ mode, loaded, setupFen }: SectionInput): boolean {
  switch (mode) {
    case 'setup':
      return loaded !== null && setupFen !== null && samePosition(setupFen, loaded.fen);
    case 'editor':
    case 'playout':
      return false;
  }
}

export function speedrunSection(input: SectionInput): SpeedrunSection {
  const { loaded, lookups, showAll } = input;
  const games = loaded && lookups.games.get(lookupKey(loaded.fen, loaded.color));
  if (!loaded || !games || !showsGames(input)) return { kind: 'hidden' };
  switch (lookups.index) {
    case null:
    case 'missing':
      return { kind: 'hidden' };
    case 'empty':
      return {
        kind: 'note',
        heading: 'Speedrun games',
        text: 'The speedrun index has no games yet.',
      };
    case 'unavailable':
      return { kind: 'note', heading: 'Speedrun games', text: UNAVAILABLE };
    case 'ready':
      break;
  }
  if (games.length === 0) {
    return {
      kind: 'note',
      heading: 'Speedrun games',
      text: 'No speedrun game reached this position.',
    };
  }
  const shown = showAll ? games : games.slice(0, FIRST_ROWS);
  return {
    kind: 'games',
    heading: `Speedrun games · ${games.length}`,
    intro: `Games where the speedrunner played ${loaded.color}. Newest video first.`,
    rows: shown.map(gameRow),
    more: games.length <= FIRST_ROWS ? null : showAll ? 'Show fewer' : `Show all ${games.length}`,
    scrolls: showAll && games.length > SCROLL_PAST,
  };
}
