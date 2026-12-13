// Stepping through a play-out: which position the board shows, the scoresheet, and the status line.

import { statusText, type Color, type Outcome } from './status.js';

/** The view is the number of moves played before the position on the board: 0 is the start. */
export function clampView(view: number, moveCount: number): number {
  return Math.max(0, Math.min(moveCount, view));
}

export interface SheetCell {
  readonly san: string;
  /** The view that shows the position after this move. */
  readonly view: number;
}

export interface SheetRow {
  readonly number: number;
  /** White's move, or null when the play-out starts with Black to move. */
  readonly white: SheetCell | null;
  readonly black: SheetCell | undefined;
}

/** The move list in rows of a move number, White's move, and Black's move. */
export function scoresheet(startFen: string, sans: readonly string[]): SheetRow[] {
  const [, side, , , , fullmove] = startFen.split(' ');
  const cells: (SheetCell | null)[] = side === 'b' ? [null] : [];
  sans.forEach((san, i) => cells.push({ san, view: i + 1 }));
  const rows: SheetRow[] = [];
  let number = Number(fullmove ?? '1') || 1;
  for (let i = 0; i < cells.length; i += 2, number++) {
    rows.push({ number, white: cells[i] ?? null, black: cells[i + 1] ?? undefined });
  }
  return rows;
}

export interface StatusInput {
  readonly outcome: Outcome | null;
  readonly playerColor: Color;
  readonly turn: Color;
  readonly waiting: boolean;
  readonly view: number;
  readonly moveCount: number;
  /** Whether the player may move in the position the board shows. */
  readonly canMoveHere: boolean;
}

/** The status line above the board during a play-out. */
export function playoutStatus(s: StatusInput): string {
  if (s.outcome || s.waiting || s.view >= s.moveCount) {
    return statusText(s.outcome, s.playerColor, s.turn, s.waiting);
  }
  return s.canMoveHere
    ? 'Viewing an earlier position. A move here discards the later moves.'
    : 'Viewing an earlier position.';
}

export const otherColor = (c: Color): Color => (c === 'white' ? 'black' : 'white');

/** What the controls need from the play-out, or null while a play-out is starting. */
export interface ControlsInput {
  readonly playout: {
    readonly outcome: Outcome | null;
    readonly canTakeback: boolean;
    readonly canReroll: boolean;
    readonly moveCount: number;
    /** The server allows Continue from here in the position on the board. */
    readonly canContinueHere: boolean;
    readonly reviewFailed: boolean;
    /** The server takes reviews: it has a backend that runs them. */
    readonly reviewsOpen: boolean;
    /** How many positions the play-out has. */
    readonly positions: number;
    /** The most positions a review takes, or null where the server sets no limit. */
    readonly longestReview: number | null;
  } | null;
  /** A request is out or the promotion picker is open. */
  readonly busy: boolean;
  readonly view: number;
}

/** Which play-out controls work now. Restart covers both restart buttons. */
export interface Controls {
  readonly takeback: boolean;
  readonly reroll: boolean;
  readonly end: boolean;
  readonly level: boolean;
  readonly restart: boolean;
  readonly backToSetup: boolean;
  readonly continueHere: boolean;
  readonly retry: boolean;
  /** Request review: the play-out has ended, the server takes reviews, and the play-out is no
   * longer than the longest review. The server keeps a review it already runs. */
  readonly requestReview: boolean;
}

export function playoutControls({ playout: p, busy, view }: ControlsInput): Controls {
  if (!p || busy) {
    return {
      takeback: false,
      reroll: false,
      end: false,
      level: false,
      restart: false,
      backToSetup: false,
      continueHere: false,
      retry: false,
      requestReview: false,
    };
  }
  return {
    takeback: p.canTakeback,
    reroll: p.canReroll && view === p.moveCount,
    end: p.outcome === null,
    level: p.outcome === null,
    restart: true,
    backToSetup: true,
    continueHere: p.canContinueHere,
    retry: p.reviewFailed,
    requestReview: p.outcome !== null && p.reviewsOpen && fitsReview(p.positions, p.longestReview),
  };
}

const fitsReview = (positions: number, longestReview: number | null): boolean =>
  longestReview === null || positions <= longestReview;

/** The line beside Request review. */
export interface ReviewNote {
  readonly text: string;
  /** It counts down, so it changes every second. */
  readonly ticking: boolean;
}

/**
 * Why Request review does not work for an ended play-out now, or null when it does: the server
 * takes no reviews, the play-out is longer than the longest review, or the visitor waits for the
 * next review they can request. `nextReviewAt` and `now` are in ms since the epoch.
 */
export function reviewNote(
  r: {
    readonly reviews: 'open' | 'unavailable' | null;
    readonly positions: number;
    readonly longestReview: number | null;
    readonly nextReviewAt: number | null;
  },
  now: number,
): ReviewNote | null {
  if (r.reviews !== 'open') return { text: 'Reviews are unavailable.', ticking: false };
  if (!fitsReview(r.positions, r.longestReview)) {
    return {
      text: `This play-out has ${r.positions} positions. Reviews take at most ${r.longestReview}.`,
      ticking: false,
    };
  }
  if (r.nextReviewAt === null || r.nextReviewAt <= now) return null;
  const seconds = Math.ceil((r.nextReviewAt - now) / 1000);
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  return { text: `Next review in ${clock}.`, ticking: true };
}

/** What the end of a play-out and its review hide in the play-out panel: true hides that part. */
export interface ReviewHides {
  /** The Level picker, the player's color, and the move list. */
  readonly live: boolean;
  /** The Level picker alone. */
  readonly level: boolean;
  readonly takeback: boolean;
  readonly end: boolean;
  /** The row of Takeback, Reroll, and End. */
  readonly playRow: boolean;
  readonly requestReview: boolean;
  /** The line beside Request review that says why it does not work now. */
  readonly reviewNote: boolean;
}

/**
 * An ended play-out keeps its move list, with Request review in the Level picker's place, until
 * the review shows. The review then takes the move list's place. From the end, the controls that
 * are off go. Reroll stays while it can still reopen a play-out that Maia's move ended. While
 * Request review does not work, a line beside it says why.
 */
export function reviewHides(r: {
  readonly ended: boolean;
  /** The review of the ended play-out is on screen. */
  readonly reviewShown: boolean;
  /** Reroll works now. */
  readonly reroll: boolean;
  /** A note says why Request review does not work now. */
  readonly note: boolean;
}): ReviewHides {
  return {
    live: r.reviewShown,
    level: r.ended,
    takeback: r.ended,
    end: r.ended,
    playRow: r.ended && !r.reroll,
    requestReview: !r.ended || r.reviewShown,
    reviewNote: !r.ended || r.reviewShown || !r.note,
  };
}

/** A step through the play-out: a step button's `data-nav-to`, or an arrow key. */
export type Step = 'first' | 'back' | 'forward' | 'latest';

const STEPS: readonly string[] = ['first', 'back', 'forward', 'latest'];

export const isStep = (s: string | undefined): s is Step => s !== undefined && STEPS.includes(s);

/** The view a step goes to. */
export function navTarget(to: Step, view: number, moveCount: number): number {
  if (to === 'first') return 0;
  if (to === 'back') return clampView(view - 1, moveCount);
  if (to === 'forward') return clampView(view + 1, moveCount);
  return moveCount;
}
