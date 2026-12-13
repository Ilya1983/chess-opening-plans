// Where a move made on the board goes: the setup board, the play-out, or the piece editor.

import type { Mode } from './setup.js';
import type { Color } from './status.js';

/** What a move in setup needs from the server's setup board. */
export interface SetupLike {
  readonly fen: string;
  readonly legalMoves: readonly string[];
  readonly turn: Color;
}

/** What a move in a play-out needs from the server's play-out. */
export interface PlayoutLike {
  readonly playerColor: Color;
  readonly moves: readonly unknown[];
  readonly positions: readonly { readonly fen: string; readonly legalMoves: readonly string[] }[];
}

export type MoveTarget =
  | { readonly kind: 'none' }
  /** The editor places pieces freely; the move is not a chess move. */
  | { readonly kind: 'editor' }
  | {
      readonly kind: 'setup';
      /** The position the move is played in. */
      readonly fen: string;
      readonly legalMoves: readonly string[];
      readonly turn: Color;
    }
  | {
      readonly kind: 'playout';
      readonly fen: string;
      readonly legalMoves: readonly string[];
      readonly turn: Color;
      /** The moves before the position the move is from, or undefined at the latest position. */
      readonly ply: number | undefined;
    };

const NONE: MoveTarget = { kind: 'none' };

/**
 * Where a move on the board goes in `mode`, with `view` the play-out position on the board. The
 * page reads it once, when the move is made, so a step to another position while the promotion
 * picker is open cannot change the position the move is from.
 */
export function moveTarget(
  mode: Mode,
  setup: SetupLike | null,
  playout: PlayoutLike | null,
  view: number,
): MoveTarget {
  switch (mode) {
    case 'editor':
      return { kind: 'editor' };
    case 'setup':
      return setup
        ? { kind: 'setup', fen: setup.fen, legalMoves: setup.legalMoves, turn: setup.turn }
        : NONE;
    case 'playout': {
      const shown = playout?.positions[view];
      if (!playout || !shown) return NONE;
      return {
        kind: 'playout',
        fen: shown.fen,
        legalMoves: shown.legalMoves,
        turn: playout.playerColor,
        ply: view < playout.moves.length ? view : undefined,
      };
    }
  }
}
