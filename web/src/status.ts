// The status line above the board.

export type Color = 'white' | 'black';

export interface Outcome {
  readonly result: string; // "1-0", "0-1", "1/2-1/2", or "*"
  readonly reason: string; // "checkmate", "threefold repetition", "ended by the player", ...
}

export function outcomeText(outcome: Outcome, playerColor: Color): string {
  if (outcome.reason === 'ended by the player') return 'Ended by you';
  const reason = outcome.reason.charAt(0).toUpperCase() + outcome.reason.slice(1);
  if (outcome.result === '1/2-1/2') return `${reason}. Draw.`;
  const whiteWon = outcome.result === '1-0';
  const youWon = whiteWon === (playerColor === 'white');
  return `${reason}. ${youWon ? 'You win.' : 'Maia wins.'}`;
}

export function statusText(
  outcome: Outcome | null,
  playerColor: Color,
  turn: Color,
  waiting: boolean,
): string {
  if (outcome) return outcomeText(outcome, playerColor);
  if (waiting || turn !== playerColor) return 'Maia is thinking…';
  return 'Your move';
}
