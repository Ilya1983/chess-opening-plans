// The evaluation graph under the board in the review: each position's winning chances from
// White's side, dots on labeled moves, and a marker on the position the board shows.

import type { Eval, Label, ReviewState } from './review.js';

/** Space between the graph's edge and its first and last points, and its top and bottom. */
const PAD = 6;

/** Lichess's winning chances for White, from -1 to 1 (scalachess eval.scala, as in review.py). */
export function winningChances(e: Eval, whiteToMove: boolean): number {
  if ('mate' in e) {
    // Mate 0 is a checkmate on the board, lost for the side to move.
    if (e.mate === 0) return whiteToMove ? -1 : 1;
    return e.mate > 0 ? 1 : -1;
  }
  return 2 / (1 + Math.exp(-0.00368208 * e.cp)) - 1;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface GraphInput {
  readonly width: number;
  readonly height: number;
  readonly review: ReviewState;
  /** The start position and the position after each move. */
  readonly positions: number;
  /** White is to move in the start position. */
  readonly whiteFirst: boolean;
  /** The position the board shows. */
  readonly view: number;
}

export interface Graph {
  /** The y of the line at equal. */
  readonly center: number;
  /** Runs of reviewed positions, drawn as one line each, so unreviewed ones leave gaps. */
  readonly segments: readonly (readonly Point[])[];
  /** A dot on the position after each labeled move. */
  readonly dots: readonly (Point & { readonly label: Label })[];
  /** The bands of positions not yet reviewed. */
  readonly pending: readonly { readonly x: number; readonly width: number }[];
  /** The x of the brass line on the position the board shows. */
  readonly marker: number;
}

/** The x of position `i` of `positions` across a graph `width` wide. */
function xAt(i: number, width: number, positions: number): number {
  if (positions < 2) return width / 2;
  return PAD + ((width - 2 * PAD) * i) / (positions - 1);
}

export function evalGraph(g: GraphInput): Graph {
  const center = g.height / 2;
  const x = (i: number) => xAt(i, g.width, g.positions);
  const y = (i: number, e: Eval) => {
    const whiteToMove = (i % 2 === 0) === g.whiteFirst;
    return center - (center - PAD) * winningChances(e, whiteToMove);
  };
  const step = g.positions < 2 ? g.width : (g.width - 2 * PAD) / (g.positions - 1);
  const segments: Point[][] = [];
  const pending: { x: number; width: number }[] = [];
  const dots: (Point & { label: Label })[] = [];
  let run: Point[] | null = null;
  for (let i = 0; i < g.positions; i++) {
    const e = g.review.evals[i];
    if (!e) {
      run = null;
      pending.push({ x: x(i) - step / 2, width: step });
      continue;
    }
    const p = { x: x(i), y: y(i, e) };
    if (!run) segments.push((run = []));
    run.push(p);
    const label = g.review.moves[i]?.label;
    if (label) dots.push({ ...p, label });
  }
  return { center, segments, dots, pending, marker: x(g.view) };
}

/** The position nearest to a click at `x` on a graph `width` wide. */
export function viewAtX(x: number, width: number, positions: number): number {
  if (positions < 2) return 0;
  const i = Math.round(((x - PAD) / (width - 2 * PAD)) * (positions - 1));
  return Math.max(0, Math.min(positions - 1, i));
}
