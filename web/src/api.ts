// Talks to the server. URLs are relative, so the page works the same behind HTTPS later.

import { NO_ANSWER } from './connection.js';
import { playoutOfAnswer, type PlayoutAnswer } from './playout-answer.js';
import type { SpeedrunAnswer } from './speedrun.js';
import type { Color, Outcome } from './status.js';

export interface PlayedMove {
  readonly uci: string;
  readonly san: string;
  readonly by: 'player' | 'maia';
}

/** One position of a play-out. Legal moves are listed only where the player may move. */
export interface Position {
  readonly fen: string;
  readonly check: boolean;
  readonly legalMoves: readonly string[];
  /** The play-out has ended, and Continue from here may reopen it at this position. */
  readonly canContinue: boolean;
}

export interface PlayoutState {
  readonly fen: string;
  readonly startFen: string;
  readonly turn: Color;
  readonly playerColor: Color;
  readonly level: number;
  readonly opponentRating: number;
  readonly opponentRatingOverride: number | null;
  readonly legalMoves: readonly string[];
  readonly lastMove: string | null;
  readonly check: boolean;
  readonly outcome: Outcome | null;
  readonly moves: readonly PlayedMove[];
  /** Every position from the start: positions[i] comes after the first i moves. */
  readonly positions: readonly Position[];
  readonly canTakeback: boolean;
  readonly canReroll: boolean;
  /** The review of the ended play-out, whose events stream from `reviewEventsUrl`. */
  readonly reviewId: string | null;
  /** Once the play-out has ended: whether the server takes a review of it. It has no backend that
   * runs reviews when "unavailable". Null while the play-out runs. */
  readonly reviews: 'open' | 'unavailable' | null;
  /** The most positions a review takes, or null where the server sets no limit. */
  readonly longestReview: number | null;
  /** When the visitor can request the next review, in ms since the epoch by this browser's clock,
   * or null when they can now or the server sets no limit. The server sends the time left, which
   * the page turns into this deadline when the answer arrives. */
  readonly nextReviewAt: number | null;
}

/** The setup board after the setup moves, from the server. */
export interface SetupState {
  readonly fen: string;
  readonly turn: Color;
  readonly sans: readonly string[];
  readonly lastMove: string | null;
  readonly legalMoves: readonly string[];
  readonly check: boolean;
  readonly gameOver: 'checkmate' | 'stalemate' | null;
}

export interface StartSettings {
  readonly fen: string;
  readonly color: Color;
  readonly level: number;
  readonly opponentRating: number | null;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** This tab's id. It survives a reload of the tab but not closing it. */
export function tabId(): string {
  const key = 'pos-chess-tab';
  let id = sessionStorage.getItem(key);
  if (!id) {
    id = crypto.randomUUID();
    sessionStorage.setItem(key, id);
  }
  return id;
}

async function call<T>(path: string, body?: object): Promise<T> {
  const init: RequestInit = body
    ? {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }
    : {};
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    // fetch rejects only when no answer came: the app has stopped or cannot be reached.
    throw new ApiError(NO_ANSWER, 'Lost connection to the app.');
  }
  if (!response.ok) {
    const detail = await response.json().catch(() => ({ detail: response.statusText }));
    throw new ApiError(response.status, String(detail.detail ?? response.statusText));
  }
  return (await response.json()) as T;
}

/** A call that answers with a play-out's state, turned into the page's state as it arrives. */
const playout = async (path: string, body?: object): Promise<PlayoutState> =>
  playoutOfAnswer(await call<PlayoutAnswer>(path, body), Date.now());

export const api = {
  /** Answers while the app runs. The page asks every few seconds to notice when it stops. */
  health: () => call<object>('api/health'),
  get: (tab: string) => playout(`api/playout?tab=${encodeURIComponent(tab)}`),
  setup: (fen: string, moves: readonly string[]) => call<SetupState>('api/setup', { fen, moves }),
  start: (tab: string, settings: StartSettings) =>
    playout('api/playout/start', { tab, ...settings }),
  /** With `ply`, the move is played after the first `ply` moves and the later moves go. */
  move: (tab: string, uci: string, ply?: number) => playout('api/playout/move', { tab, uci, ply }),
  takeback: (tab: string) => playout('api/playout/takeback', { tab }),
  reroll: (tab: string) => playout('api/playout/reroll', { tab }),
  level: (tab: string, level: number) => playout('api/playout/level', { tab, level }),
  restart: (tab: string, otherColor: boolean) =>
    playout('api/playout/restart', { tab, otherColor }),
  end: (tab: string) => playout('api/playout/end', { tab }),
  /** Continue from here: reopens the ended play-out at the position after `ply` moves. */
  continueFrom: (tab: string, ply: number) => playout('api/playout/continue', { tab, ply }),
  retryReview: (tab: string) => playout('api/review/retry', { tab }),
  /** Request review: the server starts the review of the ended play-out. */
  requestReview: (tab: string) => playout('api/review/request', { tab }),
  cancelReview: (tab: string) => call<object>('api/review/cancel', { tab }),
  /** The speedrun games that reached each position, where the speedrunner played `color`. */
  speedrunGames: (fens: readonly string[], color: Color) =>
    call<SpeedrunAnswer>('api/speedrun/games', { fens, color }),
  /** The tab's review as server-sent events. */
  reviewEventsUrl: (tab: string) => `api/review?tab=${encodeURIComponent(tab)}`,
};
