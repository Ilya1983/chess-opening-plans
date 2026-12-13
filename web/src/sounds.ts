// Which sound a move makes, when the page plays one, and the frames it shows before an answer.

import type { Color } from './status.js';

export type Sound = 'move' | 'capture';

/** The piece letter on a square such as 'e4' in a FEN, or undefined when the square is empty. */
function pieceOn(fen: string, square: string): string | undefined {
  const rows = (fen.split(' ')[0] ?? '').split('/');
  const file = 'abcdefgh'.indexOf(square[0] ?? '');
  const row = rows[8 - Number(square[1])] ?? '';
  let at = 0;
  for (const c of row) {
    const width = /\d/.test(c) ? Number(c) : 1;
    if (file < at + width) return /\d/.test(c) ? undefined : c;
    at += width;
  }
  return undefined;
}

/**
 * The sound of playing `uci` in the position `fen`: a capture when it takes a piece, en passant
 * included, and a move otherwise. Castling is written king to its square, so it is a move.
 */
export function moveSound(fen: string, uci: string): Sound {
  const from = uci.slice(0, 2);
  const to = uci.slice(2, 4);
  if (pieceOn(fen, to)) return 'capture';
  const pawn = pieceOn(fen, from)?.toLowerCase() === 'p';
  return pawn && from[0] !== to[0] ? 'capture' : 'move';
}

/** What the page asked the server for in a play-out. */
export type PlayoutAction =
  | 'start'
  | 'move'
  | 'takeback'
  | 'reroll'
  | 'restart'
  | 'level'
  | 'end'
  | 'continue'
  | 'retry'
  | 'request review';

/** What the sound of an answer needs from the server's play-out. */
export interface Answer {
  readonly moves: readonly { readonly uci: string; readonly by: 'player' | 'maia' }[];
  readonly positions: readonly { readonly fen: string }[];
}

/** The answers that can bring a move by Maia worth a sound. Takebacks and restarts are silent. */
const SOUNDING: readonly PlayoutAction[] = ['start', 'move', 'reroll'];

/**
 * The sound for the server's answer to `action`: Maia's move when the answer ends with one, after
 * the player's move, at the start, or from a reroll. Null when nothing is to sound.
 */
export function answerSound(action: PlayoutAction, answer: Answer, muted: boolean): Sound | null {
  const n = answer.moves.length;
  const last = answer.moves[n - 1];
  const before = answer.positions[n - 1];
  if (muted || !SOUNDING.includes(action) || last?.by !== 'maia' || !before) return null;
  return moveSound(before.fen, last.uci);
}

/** The sound of the player's move in `fen`, played as the piece lands. */
export function playerSound(fen: string, uci: string, muted: boolean): Sound | null {
  return muted ? null : moveSound(fen, uci);
}

/** What the frames before an answer need from a play-out. */
export interface Shown {
  readonly playerColor: Color;
  readonly moves: readonly { readonly uci: string }[];
  readonly positions: readonly { readonly fen: string; readonly check: boolean }[];
}

/** A position the board shows while a request is out, so that moves slide one at a time. */
export interface Frame {
  readonly fen: string;
  readonly check: boolean;
  /** The move to highlight, or null for none. */
  readonly lastMove: string | null;
  readonly orientation: Color;
}

/** The position before the last move of `p`, with the move before that highlighted. */
function beforeLastMove(p: Shown): Frame[] {
  const n = p.moves.length;
  const pos = p.positions[n - 1];
  if (!pos) return [];
  return [
    {
      fen: pos.fen,
      check: pos.check,
      lastMove: p.moves[n - 2]?.uci ?? null,
      orientation: p.playerColor,
    },
  ];
}

/**
 * The frames the board shows before the answer `next` to `action`, from the play-out `before` on
 * the page when the request went out. A takeback of two moves slides Maia's reply back first, then
 * the player's move. A reroll slides Maia's old move back before its new move is played. A restart
 * where Maia moves first shows the start position before its move slides in.
 */
export function framesBefore(action: PlayoutAction, before: Shown | null, next: Shown): Frame[] {
  switch (action) {
    case 'takeback':
      return before && before.moves.length - next.moves.length === 2 ? beforeLastMove(before) : [];
    case 'reroll':
      return before ? beforeLastMove(before) : [];
    case 'restart': {
      const first = next.positions[0];
      if (next.moves.length === 0 || !first) return [];
      return [
        { fen: first.fen, check: first.check, lastMove: null, orientation: next.playerColor },
      ];
    }
    case 'start':
    case 'move':
    case 'level':
    case 'end':
    case 'continue':
    case 'retry':
    case 'request review':
      return [];
  }
}
