// Speedrun games in the review of a play-out: the count under each move in the scoresheet, the
// line where the games end, and the games in the detail card.

import { scoresheet } from './playout-view.js';
import { numberedLine, type LineMove } from './review.js';
import {
  gameRow,
  lookupKey,
  UNAVAILABLE,
  type GameRow,
  type Lookups,
  type SpeedrunGame,
} from './speedrun.js';
import type { Color } from './status.js';

/** A play-out and what the server has answered about the speedrun games of its positions. */
export interface PlayoutGames {
  /** Every position of the play-out, the start first: fens[i] comes after the first i moves. */
  readonly fens: readonly string[];
  /** The play-out's moves in SAN. */
  readonly sans: readonly string[];
  /** The player's color, the one the speedrunner played in the games shown. */
  readonly color: Color;
  readonly lookups: Lookups;
}

export interface SheetMarks {
  /** By view: "▶ 9" for a position games reached, or null. */
  readonly counts: readonly (string | null)[];
  /** The scoresheet row that "Speedrun games end here" goes under, or null for no line. */
  readonly endRow: number | null;
}

/**
 * The games of each position by view, or null until the server has answered for every one, so
 * that the last position games reached is known.
 */
function gamesByView(p: PlayoutGames): (readonly SpeedrunGame[])[] | null {
  const games = p.fens.map((fen) => p.lookups.games.get(lookupKey(fen, p.color)));
  return games.every((g) => g !== undefined) ? games : null;
}

/** The last view whose position games reached, or -1 when none did. */
function lastReached(games: readonly (readonly SpeedrunGame[])[]): number {
  let last = -1;
  games.forEach((g, view) => {
    if (g.length > 0) last = view;
  });
  return last;
}

export function sheetMarks(p: PlayoutGames): SheetMarks {
  const games = gamesByView(p);
  // Answers kept from when the index was ready count nothing once it is empty or gone.
  if (!games || p.lookups.index !== 'ready')
    return { counts: p.fens.map(() => null), endRow: null };
  const counts = games.map((g) => (g.length ? `▶ ${g.length}` : null));
  // A line under the start position has no row, and one under the last move would end nothing.
  const last = lastReached(games);
  if (last < 1 || last === p.fens.length - 1) return { counts, endRow: null };
  const rows = scoresheet(p.fens[0] ?? '', p.sans);
  const endRow = rows.findIndex((r) => r.white?.view === last || r.black?.view === last);
  return { counts, endRow };
}

/** The speedrun games section of the review's detail card. */
export type ReviewGamesCard =
  | { readonly kind: 'hidden' }
  | {
      readonly kind: 'note';
      /** The move before the position, or null for the start position. */
      readonly at: LineMove | null;
      readonly text: string;
      /**
       * Past the last game: the move after which it left the play-out, null for the start
       * position, and the view that Go there selects.
       */
      readonly left: { readonly at: LineMove | null; readonly view: number } | null;
    }
  | {
      readonly kind: 'games';
      /** The move before the position, or null for the start position. */
      readonly at: LineMove | null;
      readonly count: number;
      readonly rows: readonly GameRow[];
      /** "Show all 14" or "Show fewer", or null when every game fits. */
      readonly more: string | null;
      readonly scrolls: boolean;
    };

/** The card shows this many games behind Show all. */
const FIRST_ROWS = 3;
/**
 * An open list longer than this scrolls inside the card. The saved position's section scrolls past
 * ten, but in the review the scoresheet shares the right column, and ten rows left it 63 px of a
 * 919 px window and none of an 800 px one.
 */
const SCROLL_PAST = 5;

/** The move that led to the position after `view` moves, numbered, or null for the start. */
function moveBefore(p: PlayoutGames, view: number): LineMove | null {
  const san = p.sans[view - 1];
  if (view < 1 || san === undefined) return null;
  return numberedLine(p.fens[0] ?? '', view - 1, [san])[0] ?? null;
}

export function reviewGamesCard(p: PlayoutGames, view: number, showAll: boolean): ReviewGamesCard {
  const byView = gamesByView(p);
  const games = byView?.[view];
  if (!byView || !games) return { kind: 'hidden' };
  switch (p.lookups.index) {
    case null:
    case 'missing':
      return { kind: 'hidden' };
    case 'empty':
      return {
        kind: 'note',
        at: moveBefore(p, view),
        text: 'The speedrun index has no games yet.',
        left: null,
      };
    case 'unavailable':
      return { kind: 'note', at: moveBefore(p, view), text: UNAVAILABLE, left: null };
    case 'ready':
      break;
  }
  if (games.length === 0) {
    const last = lastReached(byView);
    return {
      kind: 'note',
      at: moveBefore(p, view),
      text: 'No speedrun game reached this position.',
      left: last >= 0 && view > last ? { at: moveBefore(p, last), view: last } : null,
    };
  }
  const shown = showAll ? games : games.slice(0, FIRST_ROWS);
  return {
    kind: 'games',
    at: moveBefore(p, view),
    count: games.length,
    rows: shown.map(gameRow),
    more: games.length <= FIRST_ROWS ? null : showAll ? 'Show fewer' : `Show all ${games.length}`,
    scrolls: showAll && games.length > SCROLL_PAST,
  };
}
