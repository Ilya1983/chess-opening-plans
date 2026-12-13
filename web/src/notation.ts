// Figurine algebraic notation: "Nf3" is shown as the knight figurine followed by "f3",
// the way chess books print moves. Pawn moves and castling stay as they are.

const FIGURINES: Readonly<Record<string, string>> = {
  K: '♔',
  Q: '♕',
  R: '♖',
  B: '♗',
  N: '♘',
};

export interface SanPart {
  readonly text: string;
  readonly figurine: boolean;
}

/** Splits a SAN move into text and figurine parts, so the page can style figurines apart. */
export function figurineParts(san: string): SanPart[] {
  const parts: SanPart[] = [];
  let text = '';
  for (let i = 0; i < san.length; i++) {
    const ch = san[i] ?? '';
    const isPieceLetter = ch in FIGURINES && (i === 0 || san[i - 1] === '=');
    if (isPieceLetter) {
      if (text) parts.push({ text, figurine: false });
      parts.push({ text: FIGURINES[ch] ?? ch, figurine: true });
      text = '';
    } else {
      text += ch;
    }
  }
  if (text) parts.push({ text, figurine: false });
  return parts;
}
