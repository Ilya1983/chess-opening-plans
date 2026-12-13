// The server's answer with a play-out's state, turned into the page's state when it arrives.

import type { PlayoutState } from './api.js';

/** A play-out's state as the server sends it: the time left to the next review in place of its
 * deadline, since the server's clock and the browser's may differ. */
export type PlayoutAnswer = Omit<PlayoutState, 'nextReviewAt'> & {
  /** The time in ms until the visitor can request the next review, or null. */
  readonly nextReviewIn: number | null;
};

/** The page's state of a play-out from the server's answer, which arrived at `now`, in ms since
 * the epoch by this browser's clock. */
export function playoutOfAnswer(answer: PlayoutAnswer, now: number): PlayoutState {
  const { nextReviewIn, ...rest } = answer;
  return { ...rest, nextReviewAt: nextReviewIn === null ? null : now + nextReviewIn };
}
