// The piece editor's state and the FEN it builds. The server checks the FEN on Done.

import type { Color } from './status.js';

export const EMPTY_BOARD = '8/8/8/8/8/8/8/8';
export const INITIAL_BOARD = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';

/** The four castling rights in FEN order. */
export const CASTLING_RIGHTS = ['K', 'Q', 'k', 'q'] as const;
export type CastlingRight = (typeof CASTLING_RIGHTS)[number];

export const CASTLING_LABELS: Readonly<Record<CastlingRight, string>> = {
  K: 'White O-O',
  Q: 'White O-O-O',
  k: 'Black O-O',
  q: 'Black O-O-O',
};

export interface EditorState {
  /** The piece placement field of a FEN. */
  readonly board: string;
  readonly turn: Color;
  readonly castling: readonly CastlingRight[];
}

/** The editor opened on a position: its pieces, side to move, and castling rights. */
export function editorFromFen(fen: string): EditorState {
  const [board = EMPTY_BOARD, side, castling = '-'] = fen.trim().split(/\s+/);
  return {
    board,
    turn: side === 'b' ? 'black' : 'white',
    castling: CASTLING_RIGHTS.filter((r) => castling.includes(r)),
  };
}

/** The FEN the editor shows and sends: no en passant square, counters at 0 and 1. */
export function editorFen(s: EditorState): string {
  const castling = CASTLING_RIGHTS.filter((r) => s.castling.includes(r)).join('') || '-';
  return `${s.board} ${s.turn === 'white' ? 'w' : 'b'} ${castling} - 0 1`;
}

/** Clear board also clears the castling rights; the side to move stays. */
export function clearBoard(s: EditorState): EditorState {
  return { ...s, board: EMPTY_BOARD, castling: [] };
}

export function initialPosition(): EditorState {
  return { board: INITIAL_BOARD, turn: 'white', castling: [...CASTLING_RIGHTS] };
}

export function toggleCastling(s: EditorState, right: CastlingRight, on: boolean): EditorState {
  const others = s.castling.filter((r) => r !== right);
  return { ...s, castling: on ? [...others, right] : others };
}

const FILES = 'abcdefgh';

/** The 64 squares of a placement field, a8 first and h1 last, with '' for an empty square. */
function squares(board: string): string[] {
  return board
    .split('/')
    .flatMap((rank) =>
      [...rank].flatMap((c) => (/[1-8]/.test(c) ? Array<string>(Number(c)).fill('') : [c])),
    );
}

function placement(cells: readonly string[]): string {
  const ranks: string[] = [];
  for (let i = 0; i < 64; i += 8) {
    ranks.push(
      cells
        .slice(i, i + 8)
        .map((c) => c || '1')
        .join('')
        .replace(/1+/g, (ones) => String(ones.length)),
    );
  }
  return ranks.join('/');
}

/** The index of a square such as 'e4' in `squares`, or -1 for a square off the board. */
function index(square: string): number {
  const file = FILES.indexOf(square[0] ?? '');
  const rank = Number(square[1]);
  if (square.length !== 2 || file < 0 || !(rank >= 1 && rank <= 8)) return -1;
  return (8 - rank) * 8 + file;
}

/**
 * The board after the editor moves the piece on `orig` to `dest`. Whatever stood on `dest` goes
 * and nothing else changes: a free move is not a chess move, so there is no castling or en passant.
 */
export function movePiece(board: string, orig: string, dest: string): string {
  const from = index(orig);
  const to = index(dest);
  const cells = squares(board);
  const piece = cells[from];
  if (from < 0 || to < 0 || from === to || !piece) return board;
  cells[to] = piece;
  cells[from] = '';
  return placement(cells);
}
