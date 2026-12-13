// The PGN that Copy PGN puts on the clipboard: the line on the board from the start position,
// with no review annotations.

import { scoresheet } from './playout-view.js';
import { INITIAL_FEN } from './setup.js';
import type { Color, Outcome } from './status.js';

export interface PgnInput {
  readonly startFen: string;
  /** The moves of the line on the board, in short notation. */
  readonly sans: readonly string[];
  readonly playerColor: Color;
  readonly level: number;
  readonly outcome: Outcome | null;
}

const LINE_LENGTH = 80;

/** Joins the tokens with spaces into lines of at most 80 characters. */
function wrap(tokens: readonly string[]): string {
  const lines: string[] = [];
  let line = '';
  for (const token of tokens) {
    if (line && line.length + 1 + token.length > LINE_LENGTH) {
      lines.push(line);
      line = token;
    } else {
      line = line ? `${line} ${token}` : token;
    }
  }
  if (line) lines.push(line);
  return lines.join('\n');
}

export function pgnText({ startFen, sans, playerColor, level, outcome }: PgnInput): string {
  const maia = `Maia ${level}`;
  const result = outcome?.result ?? '*';
  const headers: [string, string][] = [
    ['Event', 'Chess Opening Plans'],
    ['White', playerColor === 'white' ? 'You' : maia],
    ['Black', playerColor === 'black' ? 'You' : maia],
    ['Result', result],
  ];
  if (startFen !== INITIAL_FEN) headers.push(['SetUp', '1'], ['FEN', startFen]);

  const tokens: string[] = [];
  const rows = sans.length ? scoresheet(startFen, sans) : [];
  for (const { number, white, black } of rows) {
    if (white) tokens.push(`${number}.`, white.san);
    else tokens.push(`${number}...`);
    if (black) tokens.push(black.san);
  }
  tokens.push(result);

  const tags = headers.map(([name, value]) => `[${name} "${value}"]`).join('\n');
  return `${tags}\n\n${wrap(tokens)}\n`;
}
