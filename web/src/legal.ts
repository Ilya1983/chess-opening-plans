// Turns the server's legal moves (UCI strings) into what chessground needs.
// The page carries no chess rules: the server's list is the only source of legality.

import type { Key } from '@lichess-org/chessground/types';

export type PromotionRole = 'queen' | 'rook' | 'bishop' | 'knight';

const PROMOTION_LETTERS: Readonly<Record<string, PromotionRole>> = {
  q: 'queen',
  r: 'rook',
  b: 'bishop',
  n: 'knight',
};

/** chessground's destination map: from-square to the squares it may move to. */
export function destinations(legalMoves: readonly string[]): Map<Key, Key[]> {
  const dests = new Map<Key, Key[]>();
  for (const uci of legalMoves) {
    const from = uci.slice(0, 2) as Key;
    const to = uci.slice(2, 4) as Key;
    const list = dests.get(from) ?? [];
    if (!list.includes(to)) list.push(to);
    dests.set(from, list);
  }
  return dests;
}

/** The pieces a move from `from` to `to` may promote to, queen first. Empty when it is no promotion. */
export function promotionRoles(
  legalMoves: readonly string[],
  from: string,
  to: string,
): PromotionRole[] {
  const order: PromotionRole[] = ['queen', 'knight', 'rook', 'bishop'];
  const found = new Set<PromotionRole>();
  for (const uci of legalMoves) {
    if (uci.length === 5 && uci.startsWith(from + to)) {
      const role = PROMOTION_LETTERS[uci[4] ?? ''];
      if (role) found.add(role);
    }
  }
  return order.filter((r) => found.has(r));
}

/** The UCI string to send for a move, with the promotion letter when there is one. */
export function moveUci(from: string, to: string, promotion?: PromotionRole): string {
  const letter = promotion ? (promotion === 'knight' ? 'n' : promotion[0]) : '';
  return from + to + letter;
}
