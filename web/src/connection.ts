// The page's connection to the app: whether the server answers, and what the page offers when a
// restart of the server has lost the play-out.

import type { PlayoutState, StartSettings } from './api.js';
import type { Mode } from './setup.js';

/** The status of an ApiError for a request the server never answered. */
export const NO_ANSWER = 0;

export type Link =
  | { readonly kind: 'online' }
  /** The server does not answer. The page keeps trying until it does. */
  | { readonly kind: 'lost' }
  /** The server answers but has lost the play-out, as a restart does. */
  | { readonly kind: 'gone'; readonly restart: StartSettings };

/** A new play-out from the lost one's start position, with its color, level, and override. */
export function restartSettings(p: PlayoutState): StartSettings {
  return {
    fen: p.startFen,
    color: p.playerColor,
    level: p.level,
    opponentRating: p.opponentRatingOverride,
  };
}

/**
 * What a failed request says about the link to the app, or null when it is an ordinary refusal to
 * show as an error. `playout` is the play-out on the page when the request was about it.
 */
export function linkAfterFailure(status: number, playout: PlayoutState | null): Link | null {
  if (status === NO_ANSWER) return { kind: 'lost' };
  if (status === 404 && playout) return { kind: 'gone', restart: restartSettings(playout) };
  return null;
}

/** What the page asks the server once it answers again after a lost connection. */
export type Recheck =
  | { readonly kind: 'nothing' }
  /** The play-out on screen, which a restart of the server may have lost. */
  | { readonly kind: 'shown'; readonly playout: PlayoutState }
  /** The play-out a reload was asking for when no answer came. */
  | { readonly kind: 'reload' };

const NOTHING: Recheck = { kind: 'nothing' };

/**
 * Only the play-out mode needs a check: the play-out on screen, or the one a reload is still
 * asking for. `reloading` is true while the page asks for the play-out after a reload.
 */
export function recheck(mode: Mode, playout: PlayoutState | null, reloading: boolean): Recheck {
  switch (mode) {
    case 'setup':
    case 'editor':
      return NOTHING;
    case 'playout':
      if (playout) return { kind: 'shown', playout };
      return reloading ? { kind: 'reload' } : NOTHING;
  }
}

/** The notice over the page, or null while the app answers. */
export function linkNotice(
  link: Link,
): { readonly text: string; readonly offerRestart: boolean } | null {
  switch (link.kind) {
    case 'online':
      return null;
    case 'lost':
      return { text: 'Lost connection to the app. Trying to reconnect…', offerRestart: false };
    case 'gone':
      return { text: 'The app restarted, and the play-out is gone.', offerRestart: true };
  }
}
