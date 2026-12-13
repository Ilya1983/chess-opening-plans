// A reload during a play-out: what the page does when its request for the play-out fails.

import { ApiError } from './api.js';
import { NO_ANSWER } from './connection.js';

export interface ReloadFailure {
  /** The page stays on the play-out, loading, and asks again once the app answers. */
  readonly keepAsking: boolean;
  /** The failure shows: as the connection notice when no answer came, or as its message. */
  readonly shown: boolean;
}

/**
 * A 404 means the play-out is gone, and the page goes to setup with no message. No answer at all
 * keeps the play-out loading under the connection notice, since the server may still have it. Any
 * other failure goes to setup with its message.
 */
export function afterReloadFailure(err: unknown): ReloadFailure {
  const status = err instanceof ApiError ? err.status : null;
  if (status === 404) return { keepAsking: false, shown: false };
  return { keepAsking: status === NO_ANSWER, shown: true };
}
