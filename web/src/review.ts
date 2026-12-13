// The review of an ended play-out: its events from the server, and the scoresheet they fill.

import { scoresheet, type SheetCell } from './playout-view.js';

export type Label = 'inaccuracy' | 'mistake' | 'blunder';

/** A score from White's side. Mate counts moves; mate 0 is a checkmate on the board. */
export type Eval = { readonly cp: number } | { readonly mate: number };

export interface BetterMove {
  readonly uci: string;
  readonly san: string;
  readonly probability: number;
  /** The better move and the moves Stockfish expects after it, up to 5 plies, in SAN. */
  readonly line: readonly string[];
}

/** The review of the move that led to the position after `ply` moves. */
export interface MoveReview {
  readonly ply: number;
  /** How likely Maia thinks a player of the level is to play the move. */
  readonly probability: number;
  readonly label: Label | null;
  readonly better: BetterMove | null;
  /** The level in force when the move was played, which the probabilities are computed at. */
  readonly level: number;
}

export interface ReviewState {
  readonly status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  /** Reviews ahead of this one while it waits. */
  readonly ahead: number;
  readonly done: number;
  readonly total: number;
  /** By ply: the evaluation of the position after that many moves. */
  readonly evals: Readonly<Record<number, Eval>>;
  readonly moves: Readonly<Record<number, MoveReview>>;
  readonly message: string;
}

/**
 * The server sends `progress` while the review runs, then `results`, with every evaluation and
 * every move's review, then `done`. A review that fails or is stopped sends no results.
 */
export const REVIEW_EVENTS = [
  'queued',
  'progress',
  'results',
  'done',
  'failed',
  'cancelled',
] as const;
export type ReviewEventType = (typeof REVIEW_EVENTS)[number];

/** After these the server ends the stream. */
export const isLastEvent = (type: ReviewEventType): boolean =>
  type === 'done' || type === 'failed' || type === 'cancelled';

export const newReview = (): ReviewState => ({
  status: 'queued',
  ahead: 0,
  done: 0,
  total: 0,
  evals: {},
  moves: {},
  message: '',
});

/** The review after one event. Every event sets values, so a replayed event changes nothing. */
export function applyReviewEvent(
  s: ReviewState,
  type: ReviewEventType,
  data: unknown,
): ReviewState {
  switch (type) {
    case 'queued':
      return { ...s, status: 'queued', ahead: (data as { ahead: number }).ahead };
    case 'progress': {
      const { done, total } = data as { done: number; total: number };
      return { ...s, status: s.status === 'queued' ? 'running' : s.status, done, total };
    }
    case 'results': {
      const { positions, moves } = data as {
        positions: { ply: number; eval: Eval }[];
        moves: MoveReview[];
      };
      return {
        ...s,
        evals: Object.fromEntries(positions.map((p) => [p.ply, p.eval])),
        moves: Object.fromEntries(moves.map((m) => [m.ply, m])),
      };
    }
    case 'done':
      return { ...s, status: 'done' };
    case 'failed':
      return { ...s, status: 'failed', message: (data as { message: string }).message };
    case 'cancelled':
      return { ...s, status: 'cancelled' };
  }
}

/** The line above the review list. */
export function reviewStatus(s: ReviewState): string {
  switch (s.status) {
    case 'queued':
      return `Waiting for ${s.ahead} other review${s.ahead === 1 ? '' : 's'}`;
    case 'running':
      return `Reviewing: ${s.done} of ${s.total} positions`;
    case 'done':
      // The search the server runs: review.NODES nodes per position.
      return 'Review complete · Stockfish, 1,000,000 nodes per position';
    case 'failed':
      return `Review failed. ${s.message}`.trim();
    case 'cancelled':
      return 'Review stopped';
  }
}

/** How full the progress bar is, from 0 to 1, or null when no review is running. */
export function reviewBar(s: ReviewState): number | null {
  if (s.status !== 'running') return null;
  return s.total > 0 ? s.done / s.total : 0;
}

export function formatEval(e: Eval): string {
  if ('mate' in e) return e.mate === 0 ? '#' : `#${e.mate}`;
  const pawns = (e.cp / 100).toFixed(2);
  return e.cp > 0 ? `+${pawns}` : pawns;
}

export function percent(p: number): string {
  const rounded = Math.round(p * 100);
  return rounded === 0 && p > 0 ? '<1%' : `${rounded}%`;
}

const GLYPHS: Record<Label, string> = { inaccuracy: '?!', mistake: '?', blunder: '??' };
const VERDICTS: Record<Label, string> = {
  inaccuracy: 'Inaccuracy',
  mistake: 'Mistake',
  blunder: 'Blunder',
};

/**
 * The green arrow on the board for the better move, from where the piece stood before the labeled
 * move that led to the position after `view` moves. Null with the arrow off or no better move.
 */
export function betterArrow(
  s: ReviewState,
  view: number,
  on: boolean,
): { readonly orig: string; readonly dest: string } | null {
  const uci = s.moves[view]?.better?.uci;
  if (!on || !uci) return null;
  return { orig: uci.slice(0, 2), dest: uci.slice(2, 4) };
}

/** A move in a numbered line: White's moves carry "12.", a first move by Black "12…". */
export interface LineMove {
  readonly number: string;
  readonly san: string;
}

/** Numbers `sans`, whose first move is move `index` of the play-out (0 is its first move). */
export function numberedLine(startFen: string, index: number, sans: readonly string[]): LineMove[] {
  const [, side, , , , fullmove] = startFen.split(' ');
  const first = Number(fullmove ?? '1') || 1;
  const offset = side === 'b' ? 1 : 0;
  return sans.map((san, k) => {
    const half = offset + index + k;
    const no = first + Math.floor(half / 2);
    const white = half % 2 === 0;
    return { number: white ? `${no}.` : k === 0 ? `${no}…` : '', san };
  });
}

/** The detail card for the position on the board, or the move that led to it. */
export type MoveDetail =
  | { readonly kind: 'start'; readonly eval: string }
  | { readonly kind: 'pending'; readonly move: LineMove }
  | {
      readonly kind: 'reviewed';
      /** The move's number, as in a line, and its SAN. */
      readonly move: LineMove;
      readonly glyph: string;
      readonly label: Label | null;
      /** Inaccuracy, Mistake, or Blunder. */
      readonly verdict: string | null;
      readonly who: 'You' | 'Maia';
      /** The evaluations before and after the move. */
      readonly before: string;
      readonly after: string;
      readonly probability: string;
      /** The level Maia's percentages are at: the one in force when the move was played. */
      readonly level: number;
      readonly better: {
        readonly san: string;
        readonly probability: string;
        /** The better move and the moves after it, numbered. */
        readonly line: readonly LineMove[];
      } | null;
    };

export function moveDetail(
  startFen: string,
  moves: readonly { readonly san: string; readonly by: 'player' | 'maia' }[],
  s: ReviewState,
  view: number,
): MoveDetail {
  const evalAt = (ply: number): string => {
    const e = s.evals[ply];
    return e ? formatEval(e) : PENDING;
  };
  const played = moves[view - 1];
  if (!played) return { kind: 'start', eval: evalAt(0) };
  const [move] = numberedLine(startFen, view - 1, [played.san]) as [LineMove];
  const m = s.moves[view];
  if (!m) return { kind: 'pending', move };
  return {
    kind: 'reviewed',
    move,
    glyph: m.label ? GLYPHS[m.label] : '',
    label: m.label,
    verdict: m.label ? VERDICTS[m.label] : null,
    who: played.by === 'player' ? 'You' : 'Maia',
    before: evalAt(view - 1),
    after: evalAt(view),
    probability: percent(m.probability),
    level: m.level,
    better: m.better && {
      san: m.better.san,
      probability: percent(m.better.probability),
      line: numberedLine(startFen, view - 1, m.better.line),
    },
  };
}
const PENDING = '…';

/** One move in the review's scoresheet. */
export interface ReviewCell {
  /** The view that shows the position after this move. */
  readonly view: number;
  readonly san: string;
  readonly glyph: string;
  readonly label: Label | null;
  /** The evaluation after the move, or an ellipsis until it arrives. */
  readonly eval: string;
  /** Maia's percentage for the move at the level, or an ellipsis until it arrives. */
  readonly probability: string;
  /** The player made the move. */
  readonly mine: boolean;
}

export interface ReviewRow {
  readonly number: number;
  /** White's move, or null when the play-out starts with Black to move. */
  readonly white: ReviewCell | null;
  readonly black: ReviewCell | undefined;
}

/** The play-out's move table, each move annotated with what the review says about it so far. */
export function reviewSheet(
  startFen: string,
  moves: readonly { readonly san: string; readonly by: 'player' | 'maia' }[],
  s: ReviewState,
): ReviewRow[] {
  const cell = (c: SheetCell | null | undefined): ReviewCell | null | undefined => {
    if (!c) return c;
    const m = s.moves[c.view];
    const e = s.evals[c.view];
    const label = m?.label ?? null;
    return {
      view: c.view,
      san: c.san,
      glyph: label ? GLYPHS[label] : '',
      label,
      eval: e ? formatEval(e) : PENDING,
      probability: m ? percent(m.probability) : PENDING,
      mine: moves[c.view - 1]?.by === 'player',
    };
  };
  return scoresheet(
    startFen,
    moves.map((m) => m.san),
  ).map((r) => ({
    number: r.number,
    white: cell(r.white) ?? null,
    black: cell(r.black) ?? undefined,
  }));
}
