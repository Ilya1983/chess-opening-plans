// The page's flow: what the page shows and what it waits for, as one value. Every player action
// and every server answer is an event, and `step` returns the next page and the effects main.ts
// runs: requests to the server, sounds, and changes to the saved store. The decision functions of
// the other modules decide inside `step`, so the page acts on what it draws.

import { ApiError, type PlayoutState, type SetupState, type StartSettings } from './api.js';
import { linkAfterFailure, recheck, type Link } from './connection.js';
import {
  clearBoard,
  editorFen,
  editorFromFen,
  initialPosition,
  movePiece,
  toggleCastling,
  type CastlingRight,
  type EditorState,
} from './editor.js';
import { moveUci, promotionRoles, type PromotionRole } from './legal.js';
import { moveTarget } from './move-target.js';
import { clampView, navTarget, playoutControls, type Controls, type Step } from './playout-view.js';
import { afterReloadFailure } from './reload.js';
import { savedControls, type SavedControls, type SavedPosition } from './saved.js';
import {
  INITIAL_FEN,
  setupControls,
  type Mode,
  type SetupControls,
  type SetupMemory,
} from './setup.js';
import { answerSound, playerSound, type PlayoutAction, type Sound } from './sounds.js';
import {
  NO_LOOKUPS,
  lookupStep,
  type Entry,
  type GamesAsk,
  type LookupEvent,
  type Lookups,
  type SpeedrunAnswer,
} from './speedrun.js';
import type { Color } from './status.js';

/** What the player chose in setup: the start position and the saved position it came from. */
export interface SetupInput {
  readonly baseFen: string;
  readonly moves: readonly string[];
  /** The saved position loaded into setup, whose name the Save field offers. */
  readonly savedName: string | null;
}

/** The setup input and the server's answer for exactly that input. */
export interface SetupBoard extends SetupInput {
  readonly board: SetupState;
}

/** The setup pickers, which the browser remembers for every tab and the next start. */
export interface Picked {
  readonly color: Color;
  readonly level: number;
  readonly opponentRating: number | null;
}

/** A play-out request as the server takes it. */
export type PlayoutCall =
  | { readonly kind: 'start'; readonly settings: StartSettings }
  /** With `ply`, the move is played after the first `ply` moves and the later moves go. */
  | { readonly kind: 'move'; readonly uci: string; readonly ply: number | null }
  | { readonly kind: 'takeback' }
  | { readonly kind: 'reroll' }
  | { readonly kind: 'restart'; readonly otherColor: boolean }
  | { readonly kind: 'level'; readonly level: number }
  | { readonly kind: 'end' }
  | { readonly kind: 'continue'; readonly ply: number }
  | { readonly kind: 'retry' }
  | { readonly kind: 'request review' };

/** What the page does with the setup board the server answers with. */
export type SetupThen =
  /** A setup move, Undo, or Initial position. */
  | { readonly kind: 'board' }
  /** Load FEN, which sets Play as to the side to move. */
  | { readonly kind: 'fen' }
  /** The piece editor's Done, which sets Play as to the side to move and leaves the editor. */
  | { readonly kind: 'editor' }
  /**
   * A saved position loaded, with its color, and started at once for Play. `back` is the play-out
   * the load was made from, which a refusal goes back to.
   */
  | {
      readonly kind: 'load';
      readonly color: Color;
      readonly play: boolean;
      readonly back: PlayoutFlow | null;
    }
  /** After a reload, the setup board the tab remembers. */
  | { readonly kind: 'restore' }
  /** After a reload whose remembered setup board no longer checks out, the initial position. */
  | { readonly kind: 'initial' };

/** A request to the server. `id` tells an answer to the request out from a stale one. */
export type Request =
  | {
      readonly id: number;
      readonly kind: 'setup';
      readonly input: SetupInput;
      readonly then: SetupThen;
    }
  | {
      readonly id: number;
      readonly kind: 'playout';
      readonly action: PlayoutAction;
      readonly call: PlayoutCall;
    }
  /** The tab's play-out: after a reload, or to check the one on screen after a lost connection. */
  | { readonly id: number; readonly kind: 'get'; readonly then: 'reload' | 'recheck' };

/** What the setup board or the play-out waits for. */
export type Activity =
  | { readonly kind: 'idle' }
  | { readonly kind: 'asking'; readonly request: Request }
  /**
   * The promotion picker is open for the move from `orig` to `dest`, made in the position `fen`
   * and, in a play-out, after `ply` moves, or null at the latest position.
   */
  | {
      readonly kind: 'promoting';
      readonly orig: string;
      readonly dest: string;
      readonly roles: readonly PromotionRole[];
      readonly fen: string;
      readonly ply: number | null;
    };

/**
 * After a reload, the page asks for what the tab remembers: the setup board, and then the
 * play-out when the tab was in one. `request` is null while the page waits for the app to answer.
 */
export interface LoadingFlow {
  readonly kind: 'loading';
  readonly memory: SetupMemory;
  readonly setup: SetupBoard | null;
  readonly request: Request | null;
}

export interface SetupFlow {
  readonly kind: 'setup';
  readonly setup: SetupBoard;
  readonly activity: Activity;
  /** Show all is open on the speedrun games of the saved position loaded into setup. */
  readonly gamesOpen: boolean;
}

/** The piece editor. `checking` is the server's check of Done. */
export interface EditorFlow {
  readonly kind: 'editor';
  readonly setup: SetupBoard;
  readonly editor: EditorState;
  readonly checking: Request | null;
}

/**
 * Start is out. A refusal goes back to `from`. `played` is the saved position started as it is,
 * which moves to the top of the list once the play-out starts.
 */
export interface StartingFlow {
  readonly kind: 'starting';
  readonly from: SetupBoard;
  readonly request: Request;
  readonly played: string | null;
}

/** A play-out, with `view` the number of moves played before the position on the board. */
export interface PlayoutFlow {
  readonly kind: 'playout';
  readonly setup: SetupBoard;
  readonly playout: PlayoutState;
  readonly view: number;
  readonly activity: Activity;
  /** The view whose speedrun games in the review have Show all open, or null. */
  readonly gamesOpenAt: number | null;
}

export type Flow = LoadingFlow | SetupFlow | EditorFlow | StartingFlow | PlayoutFlow;

/** The error lines: under the board, under Load FEN, and in the piece editor. */
export type ErrorLine = 'page' | 'fen' | 'editor';

export interface Page {
  readonly flow: Flow;
  readonly picked: Picked;
  readonly link: Link;
  /** The one error line that shows, or null. */
  readonly error: { readonly where: ErrorLine; readonly text: string } | null;
  /** How many requests the page has sent. The next one gets the next id. */
  readonly sent: number;
  /** The speedrun games the server has answered with, and the lookups out. */
  readonly lookups: Lookups;
}

/** What main.ts does after a step. Sounds play unless the player muted them. */
export type Effect =
  | { readonly kind: 'ask'; readonly request: Request }
  | { readonly kind: 'sound'; readonly sound: Sound }
  | { readonly kind: 'mark played'; readonly name: string }
  | { readonly kind: 'cancel review' }
  | { readonly kind: 'clear fen field' }
  | { readonly kind: 'ask games'; readonly ask: GamesAsk };

export type PlayoutControl =
  | 'takeback'
  | 'reroll'
  | 'end'
  | 'restart'
  | 'restart other'
  | 'continue'
  | 'retry'
  | 'request review';

export type EditorChange =
  | { readonly kind: 'clear' }
  | { readonly kind: 'initial' }
  | { readonly kind: 'turn'; readonly turn: Color }
  | { readonly kind: 'castling'; readonly right: CastlingRight; readonly on: boolean };

/** What the player does on the page. */
export type PlayerEvent =
  | { readonly kind: 'board move'; readonly orig: string; readonly dest: string }
  /**
   * chessground changed its board. `board` is its piece placement, and `moved` the piece move
   * that changed it, or null for a piece dropped from the tray or off the board.
   */
  | {
      readonly kind: 'board changed';
      readonly board: string;
      readonly moved: { readonly orig: string; readonly dest: string } | null;
    }
  | { readonly kind: 'promotion picked'; readonly role: PromotionRole }
  | { readonly kind: 'promotion cancelled' }
  | { readonly kind: 'undo' }
  | { readonly kind: 'initial position' }
  | { readonly kind: 'load fen'; readonly fen: string }
  | { readonly kind: 'play as'; readonly color: Color }
  | { readonly kind: 'level'; readonly level: number }
  | { readonly kind: 'opponent rating'; readonly rating: number | null }
  | { readonly kind: 'open editor' }
  | { readonly kind: 'edit'; readonly change: EditorChange }
  | { readonly kind: 'editor done' }
  | { readonly kind: 'editor cancel' }
  | { readonly kind: 'load saved'; readonly entry: SavedPosition }
  | { readonly kind: 'play saved'; readonly entry: SavedPosition }
  | { readonly kind: 'start' }
  | { readonly kind: 'back to setup' }
  | { readonly kind: 'playout control'; readonly control: PlayoutControl }
  | { readonly kind: 'playout level'; readonly level: number }
  | { readonly kind: 'step'; readonly to: Step }
  | { readonly kind: 'go to'; readonly view: number }
  | { readonly kind: 'restart after loss' }
  /** Show all, or Show fewer, on the speedrun games that show. */
  | { readonly kind: 'show all' };

/** A change to the saved store that the page follows, made by the saved list or Import. */
export type StoreEvent =
  | { readonly kind: 'renamed'; readonly from: string; readonly to: string }
  | { readonly kind: 'settings taken'; readonly picked: Picked }
  /** The saved positions changed, so the page may want games for a new one. */
  | { readonly kind: 'saved changed' };

/** What the server answers. */
export type ServerEvent =
  | { readonly kind: 'setup answered'; readonly request: Request; readonly board: SetupState }
  | { readonly kind: 'playout answered'; readonly request: Request; readonly playout: PlayoutState }
  | { readonly kind: 'failed'; readonly request: Request; readonly error: unknown }
  | { readonly kind: 'link answered' }
  | { readonly kind: 'link failed'; readonly error: unknown }
  | { readonly kind: 'cancel failed'; readonly error: unknown }
  | { readonly kind: 'games answered'; readonly ask: GamesAsk; readonly answer: SpeedrunAnswer }
  | { readonly kind: 'games failed'; readonly ask: GamesAsk };

export type Event = PlayerEvent | StoreEvent | ServerEvent;

export interface Next {
  readonly page: Page;
  readonly effects: readonly Effect[];
}

const same = (page: Page): Next => ({ page, effects: [] });
const IDLE: Activity = { kind: 'idle' };

/** The setup board with nothing out. Show all starts closed. */
const setupFlow = (setup: SetupBoard, gamesOpen = false): SetupFlow => ({
  kind: 'setup',
  setup,
  activity: IDLE,
  gamesOpen,
});

/** The play-out at its latest position with nothing out. Show all starts closed. */
const playoutFlow = (setup: SetupBoard, playout: PlayoutState): PlayoutFlow => ({
  kind: 'playout',
  setup,
  playout,
  view: playout.moves.length,
  activity: IDLE,
  gamesOpenAt: null,
});
const ONLINE: Link = { kind: 'online' };

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * The page after a failed request: the connection notice when the app did not answer or has lost
 * the play-out `about`, otherwise the failure's message on the error line `where`.
 */
function failure(page: Page, err: unknown, where: ErrorLine, about: PlayoutState | null): Page {
  const link = err instanceof ApiError ? linkAfterFailure(err.status, about) : null;
  return link ? { ...page, link } : { ...page, error: { where, text: message(err) } };
}

/**
 * The error line as a new request goes out: every request clears the error under the board, and
 * `all` also clears the ones under Load FEN and in the piece editor.
 */
function cleared(error: Page['error'], all: boolean): Page['error'] {
  return all || error?.where === 'page' ? null : error;
}

/** A new request with the next id, and the page that has sent it, with its error line cleared. */
function sending<R extends Request>(
  page: Page,
  all: boolean,
  request: (id: number) => R,
): [Page, R] {
  const id = page.sent + 1;
  return [{ ...page, sent: id, error: cleared(page.error, all) }, request(id)];
}

const asking = (request: Request): Activity => ({ kind: 'asking', request });
const ask = (request: Request): Effect => ({ kind: 'ask', request });
const sound = (s: Sound | null): Effect[] => (s ? [{ kind: 'sound', sound: s }] : []);

/** The page with the setup pickers changed, the same page when nothing changes. */
function picking(page: Page, changes: Partial<Picked>): Page {
  const next = { ...page.picked, ...changes };
  const { color, level, opponentRating } = page.picked;
  if (next.color === color && next.level === level && next.opponentRating === opponentRating) {
    return page;
  }
  return { ...page, picked: next };
}

const inputOf = ({ baseFen, moves, savedName }: SetupInput): SetupInput => ({
  baseFen,
  moves,
  savedName,
});

/** Asks for the setup board of `input` from the setup flow. `all` clears every error line. */
function askSetup(
  page: Page,
  flow: SetupFlow,
  input: SetupInput,
  then: SetupThen,
  all: boolean,
): Next {
  const [sent, request] = sending(page, all, (id) => ({ id, kind: 'setup' as const, input, then }));
  return {
    page: { ...sent, flow: { ...flow, activity: asking(request) } },
    effects: [ask(request)],
  };
}

/** A move on the setup board, played in the position `fen`. */
function setupMove(page: Page, flow: SetupFlow, fen: string, uci: string): Next {
  const input = { ...inputOf(flow.setup), moves: [...flow.setup.moves, uci] };
  const next = askSetup(page, flow, input, { kind: 'board' }, false);
  return { ...next, effects: [...sound(playerSound(fen, uci, false)), ...next.effects] };
}

/** The next page after `event`, and the effects to run. An event no case allows changes nothing. */
export function step(page: Page, event: Event): Next {
  switch (event.kind) {
    case 'setup answered':
    case 'playout answered':
    case 'failed':
      return requestOut(page)?.id === event.request.id ? answered(page, event) : same(page);
    case 'link answered':
      return linkAnswered(page);
    case 'link failed':
      return same(page.link.kind === 'gone' ? page : failure(page, event.error, 'page', null));
    case 'cancel failed':
      return same({ ...page, error: { where: 'page', text: message(event.error) } });
    case 'renamed':
      return same(renamed(page, event.from, event.to));
    case 'settings taken':
      return same(picking(page, event.picked));
    case 'saved changed':
      return same(page);
    case 'games answered':
      return same(looking(page, { kind: 'answered', ask: event.ask, answer: event.answer }).page);
    case 'games failed':
      return same(looking(page, { kind: 'failed', ask: event.ask }).page);
    case 'promotion picked':
    case 'promotion cancelled':
      return promotion(page, event);
    case 'restart after loss':
      return restartAfterLoss(page);
    case 'show all':
      // A list of games opens and closes while the page waits, since it changes no request.
      return same(showingAll(page));
    default:
      return busy(page) ? same(page) : act(page, event);
  }
}

/**
 * `step`, and then the requests for the speedrun games the page wants with `saved` the saved
 * positions in the list. A lookup that failed is asked again on the next event, not on its failure.
 */
export function stepAndAsk(page: Page, event: Event, saved: readonly Entry[]): Next {
  const next = step(page, event);
  if (event.kind === 'games failed') return next;
  const asked = askGames(next.page, saved);
  return { page: asked.page, effects: [...next.effects, ...asked.effects] };
}

/** Asks for the speedrun games the page wants that have no answer and no request out. */
export function askGames(page: Page, saved: readonly Entry[]): Next {
  const entries = wantedGames(page, saved);
  return looking(page, { kind: 'wanted', entries, online: page.link.kind === 'online' });
}

/** The page after the speedrun lookups take `event`, the same page when they do not change. */
function looking(page: Page, event: LookupEvent): Next {
  const next = lookupStep(page.lookups, event);
  return {
    page: next.lookups === page.lookups ? page : { ...page, lookups: next.lookups },
    effects: next.asks.map((ask) => ({ kind: 'ask games', ask })),
  };
}

/** The page after the saved position `from` got the name `to`: the setup board follows it. */
function renamed(page: Page, from: string, to: string): Page {
  const rename = (s: SetupBoard): SetupBoard =>
    s.savedName === from ? { ...s, savedName: to } : s;
  const flow = page.flow;
  let next: Flow;
  switch (flow.kind) {
    case 'loading':
      next = flow.setup ? { ...flow, setup: rename(flow.setup) } : flow;
      break;
    case 'starting':
      next = { ...flow, from: rename(flow.from) };
      break;
    case 'setup':
    case 'editor':
    case 'playout':
      next = { ...flow, setup: rename(flow.setup) };
      break;
  }
  return setupOf(next) === setupOf(flow) ? page : { ...page, flow: next };
}

/**
 * The page as it starts: it asks for the setup board the tab remembers, and then for the play-out
 * when the tab was in one.
 */
export function initialPage(memory: SetupMemory, picked: Picked): Next {
  const flow: LoadingFlow = { kind: 'loading', memory, setup: null, request: null };
  const page: Page = { flow, picked, link: ONLINE, error: null, sent: 0, lookups: NO_LOOKUPS };
  return askLoading(page, flow, restoring(memory));
}

/** The page with Show all opened or closed on the speedrun games that show. */
function showingAll(page: Page): Page {
  const flow = page.flow;
  switch (flow.kind) {
    case 'setup':
      return { ...page, flow: { ...flow, gamesOpen: !flow.gamesOpen } };
    case 'playout': {
      const gamesOpenAt = flow.gamesOpenAt === flow.view ? null : flow.view;
      return { ...page, flow: { ...flow, gamesOpenAt } };
    }
    case 'loading':
    case 'editor':
    case 'starting':
      return page;
  }
}

/** Whether Show all is open on the speedrun games of the setup board or the play-out's view. */
export function showsAllGames(flow: Flow): boolean {
  switch (flow.kind) {
    case 'setup':
      return flow.gamesOpen;
    case 'playout':
      return flow.gamesOpenAt === flow.view;
    case 'loading':
    case 'editor':
    case 'starting':
      return false;
  }
}

/** The promotion picker while it is open, or null. */
export function promotionOf(page: Page): Extract<Activity, { kind: 'promoting' }> | null {
  const flow = page.flow;
  switch (flow.kind) {
    case 'setup':
    case 'playout':
      return flow.activity.kind === 'promoting' ? flow.activity : null;
    case 'loading':
    case 'editor':
    case 'starting':
      return null;
  }
}

/** Whether the piece editor's tray gives pieces to drag onto the board now. */
export function takesTrayPieces(page: Page): boolean {
  switch (page.flow.kind) {
    case 'editor':
      return !busy(page);
    case 'loading':
    case 'setup':
    case 'starting':
    case 'playout':
      return false;
  }
}

const restoring =
  (memory: SetupMemory) =>
  (id: number): Request => ({
    id,
    kind: 'setup',
    input: inputOf(memory),
    then: { kind: 'restore' },
  });

const reloadingPlayout = (id: number): Request => ({ id, kind: 'get', then: 'reload' });

/** Sends the loading flow's next request. */
function askLoading(page: Page, flow: LoadingFlow, request: (id: number) => Request): Next {
  const [sent, r] = sending(page, false, request);
  return { page: { ...sent, flow: { ...flow, request: r } }, effects: [ask(r)] };
}

/** Whether the page asks the app if it answers. Once the play-out is gone, the notice waits. */
export const checksLink = (page: Page): boolean => page.link.kind !== 'gone';

/**
 * The app answers the link check. After a lost connection, the page checks the play-out on screen,
 * or asks again for what a reload was asking for.
 */
function linkAnswered(page: Page): Next {
  if (page.link.kind !== 'lost' || requestOut(page) !== null) return same(page);
  const online: Page = { ...page, link: ONLINE };
  const flow = page.flow;
  const check = (reloading: boolean) => recheck(modeOf(flow), playoutOf(flow), reloading).kind;
  switch (flow.kind) {
    case 'loading':
      // With no setup board yet, the remembered one is asked for again first.
      if (flow.setup === null) return askLoading(online, flow, restoring(flow.memory));
      return check(true) === 'reload' ? askLoading(online, flow, reloadingPlayout) : same(online);
    case 'playout': {
      if (check(false) !== 'shown') return same(online);
      // The notice stays until the server says whether it still has the play-out.
      const [sent, request] = sending(page, false, (id) => ({
        id,
        kind: 'get' as const,
        then: 'recheck' as const,
      }));
      return {
        page: { ...sent, flow: { ...flow, activity: asking(request) } },
        effects: [ask(request)],
      };
    }
    case 'setup':
    case 'editor':
    case 'starting':
      return same(online);
  }
}

/** The mode the page shows: the session memory's and the decision functions' word for the flow. */
export function modeOf(flow: Flow): Mode {
  switch (flow.kind) {
    case 'loading':
      return flow.memory.mode;
    case 'setup':
      return 'setup';
    case 'editor':
      return 'editor';
    case 'starting':
    case 'playout':
      return 'playout';
  }
}

/** The play-out on the page, or null. */
export function playoutOf(flow: Flow): PlayoutState | null {
  switch (flow.kind) {
    case 'playout':
      return flow.playout;
    case 'loading':
    case 'setup':
    case 'editor':
    case 'starting':
      return null;
  }
}

/** The moves played before the play-out position on the board, and 0 with no play-out. */
export function viewOf(flow: Flow): number {
  switch (flow.kind) {
    case 'playout':
      return flow.view;
    case 'loading':
    case 'setup':
    case 'editor':
    case 'starting':
      return 0;
  }
}

/** The piece editor's position, or null outside the editor, where the board takes legal moves. */
export function editorOf(flow: Flow): EditorState | null {
  switch (flow.kind) {
    case 'editor':
      return flow.editor;
    case 'loading':
    case 'setup':
    case 'starting':
    case 'playout':
      return null;
  }
}

/**
 * The positions the page wants speedrun games for: the saved positions in the list, and while the
 * review of an ended play-out shows, every position of the play-out in the player's color.
 */
export function wantedGames(page: Page, saved: readonly Entry[]): Entry[] {
  const flow = page.flow;
  switch (flow.kind) {
    case 'playout': {
      const p = flow.playout;
      if (p.reviewId === null) return [...saved];
      return [...p.positions.map((pos) => ({ fen: pos.fen, color: p.playerColor })), ...saved];
    }
    case 'loading':
    case 'setup':
    case 'editor':
    case 'starting':
      return [...saved];
  }
}

/** The setup board the flow holds, or null before the server first answers with one. */
export function setupOf(flow: Flow): SetupBoard | null {
  switch (flow.kind) {
    case 'loading':
      return flow.setup;
    case 'starting':
      return flow.from;
    case 'setup':
    case 'editor':
    case 'playout':
      return flow.setup;
  }
}

/**
 * Which setup controls work now, on the page's setup board. `step` takes the same controls the
 * page draws.
 */
export function setupControlsOf(page: Page): SetupControls {
  const setup = setupOf(page.flow);
  return setupControls({
    setup: setup?.board ?? null,
    moveCount: setup?.moves.length ?? 0,
    busy: busy(page),
  });
}

/**
 * Which play-out controls work now, on the page's play-out at its view. The review is main.ts's,
 * so the caller says whether it failed.
 */
export function playoutControlsOf(page: Page, reviewFailed: boolean): Controls {
  const p = playoutOf(page.flow);
  const view = viewOf(page.flow);
  return playoutControls({
    playout: p && {
      outcome: p.outcome,
      canTakeback: p.canTakeback,
      canReroll: p.canReroll,
      moveCount: p.moves.length,
      canContinueHere: p.positions[view]?.canContinue ?? false,
      reviewFailed,
      reviewsOpen: p.reviews === 'open',
      positions: p.positions.length,
      longestReview: p.longestReview,
    },
    busy: busy(page),
    view,
  });
}

/** Which parts of the saved positions list and the "This start position" row work now. */
export function savedControlsOf(page: Page): SavedControls {
  return savedControls({
    mode: modeOf(page.flow),
    playout: playoutOf(page.flow) !== null,
    busy: busy(page),
  });
}

/** The request out, or null. */
export function requestOut(page: Page): Request | null {
  const flow = page.flow;
  switch (flow.kind) {
    case 'loading':
    case 'starting':
      return flow.request;
    case 'editor':
      return flow.checking;
    case 'setup':
    case 'playout':
      return flow.activity.kind === 'asking' ? flow.activity.request : null;
  }
}

/**
 * While busy, the board keeps what it shows and takes no moves, and the controls are off: a
 * request is out, the promotion picker is open, the page is loading or starting, or the app does
 * not answer.
 */
export function busy(page: Page): boolean {
  if (page.link.kind !== 'online') return true;
  const flow = page.flow;
  switch (flow.kind) {
    case 'loading':
    case 'starting':
      return true;
    case 'editor':
      return flow.checking !== null;
    case 'setup':
    case 'playout':
      return flow.activity.kind !== 'idle';
  }
}

/**
 * The promotion picker's two events, the only player events that count while it is open. The move
 * is played from the position it was made in, whatever the board showed since.
 */
function promotion(
  page: Page,
  event: Extract<PlayerEvent, { readonly kind: 'promotion picked' | 'promotion cancelled' }>,
): Next {
  const flow = page.flow;
  switch (flow.kind) {
    case 'setup': {
      const a = flow.activity;
      if (a.kind !== 'promoting') return same(page);
      const idle: Page = { ...page, flow: { ...flow, activity: IDLE } };
      if (event.kind === 'promotion cancelled') return same(idle);
      return setupMove(page, flow, a.fen, moveUci(a.orig, a.dest, event.role));
    }
    case 'playout': {
      const a = flow.activity;
      if (a.kind !== 'promoting') return same(page);
      const idle: Page = { ...page, flow: { ...flow, activity: IDLE } };
      if (event.kind === 'promotion cancelled') return same(idle);
      return playoutMove(page, flow, a.fen, moveUci(a.orig, a.dest, event.role), a.ply);
    }
    case 'loading':
    case 'editor':
    case 'starting':
      return same(page);
  }
}

/** Whether the server lists a move from `orig` to `dest`, a promotion to any piece included. */
const legal = (legalMoves: readonly string[], m: { orig: string; dest: string }): boolean =>
  legalMoves.some((uci) => uci.startsWith(m.orig + m.dest));

/** A player event on a page that is not busy. */
function act(page: Page, event: PlayerEvent): Next {
  const flow = page.flow;
  switch (flow.kind) {
    case 'setup':
      return inSetup(page, flow, event);
    case 'playout':
      return inPlayout(page, flow, event);
    case 'editor':
      return inEditor(page, flow, event);
    case 'loading':
    case 'starting':
      return same(page);
  }
}

/**
 * Asks for the saved position `entry` on the setup board, which shows `setup` with its controls
 * off until the server answers. `back` is the play-out the load leaves, which a refusal goes back
 * to. Play starts the position once it loads.
 */
function loadSaved(
  page: Page,
  flow: SetupFlow,
  entry: SavedPosition,
  play: boolean,
  back: PlayoutFlow | null,
): Next {
  const input = { baseFen: entry.fen, moves: [], savedName: entry.name };
  return askSetup(page, flow, input, { kind: 'load', color: entry.color, play, back }, true);
}

function inEditor(page: Page, flow: EditorFlow, event: PlayerEvent): Next {
  const editor = flow.editor;
  const editing = (next: EditorState, clears = false): Next => {
    const error = clears && page.error?.where === 'editor' ? null : page.error;
    return same({ ...page, error, flow: { ...flow, editor: next } });
  };
  switch (event.kind) {
    case 'board changed': {
      // chessground castles and takes en passant on free moves too. The board after a piece move
      // is worked out from the editor's own board instead.
      const m = event.moved;
      return editing({
        ...editor,
        board: m ? movePiece(editor.board, m.orig, m.dest) : event.board,
      });
    }
    case 'edit': {
      const change = event.change;
      switch (change.kind) {
        case 'clear':
          return editing(clearBoard(editor), true);
        case 'initial':
          return editing(initialPosition(), true);
        case 'turn':
          return editing({ ...editor, turn: change.turn });
        case 'castling':
          return editing(toggleCastling(editor, change.right, change.on));
      }
      break;
    }
    case 'editor done': {
      // Done runs the same check as Load FEN.
      const input = { baseFen: editorFen(editor), moves: [], savedName: null };
      const [sent, request] = sending(page, true, (id) => ({
        id,
        kind: 'setup' as const,
        input,
        then: { kind: 'editor' as const },
      }));
      return { page: { ...sent, flow: { ...flow, checking: request } }, effects: [ask(request)] };
    }
    case 'editor cancel':
      return same({ ...page, flow: setupFlow(flow.setup) });
    default:
      return same(page);
  }
}

/** Asks the server for `call` from the play-out. Each request clears the error under the board. */
function askPlayout(page: Page, flow: PlayoutFlow, action: PlayoutAction, call: PlayoutCall): Next {
  const [sent, request] = sending(page, false, (id) => ({
    id,
    kind: 'playout' as const,
    action,
    call,
  }));
  return {
    page: { ...sent, flow: { ...flow, activity: asking(request) } },
    effects: [ask(request)],
  };
}

/** A move in the play-out, played in the position `fen` after `ply` moves, or null at the latest. */
function playoutMove(
  page: Page,
  flow: PlayoutFlow,
  fen: string,
  uci: string,
  ply: number | null,
): Next {
  const next = askPlayout(page, flow, 'move', { kind: 'move', uci, ply });
  return { ...next, effects: [...sound(playerSound(fen, uci, false)), ...next.effects] };
}

/** The app lost the play-out: a new one starts from the start position the page still holds. */
function restartAfterLoss(page: Page): Next {
  const flow = page.flow;
  const link = page.link;
  switch (flow.kind) {
    case 'playout':
      if (link.kind !== 'gone' || flow.activity.kind !== 'idle') return same(page);
      return askPlayout({ ...page, link: ONLINE }, flow, 'restart', {
        kind: 'start',
        settings: link.restart,
      });
    case 'loading':
    case 'setup':
    case 'editor':
    case 'starting':
      return same(page);
  }
}

function inPlayout(page: Page, flow: PlayoutFlow, event: PlayerEvent): Next {
  const p = flow.playout;
  const view = flow.view;
  // The review is main.ts's; Retry asks the server whenever the play-out has ended.
  const controls = playoutControlsOf(page, p.outcome !== null);
  const viewing = (to: number): Next => {
    const next = clampView(to, p.moves.length);
    return same(next === view ? page : { ...page, flow: { ...flow, view: next } });
  };
  switch (event.kind) {
    case 'board move': {
      const target = moveTarget('playout', flow.setup.board, p, view);
      if (target.kind !== 'playout' || !legal(target.legalMoves, event)) return same(page);
      const { orig, dest } = event;
      const ply = target.ply ?? null;
      const roles = promotionRoles(target.legalMoves, orig, dest);
      if (roles.length > 0) {
        const activity: Activity = { kind: 'promoting', orig, dest, roles, fen: target.fen, ply };
        return same({ ...page, flow: { ...flow, activity } });
      }
      return playoutMove(page, flow, target.fen, moveUci(orig, dest), ply);
    }
    case 'playout control':
      switch (event.control) {
        case 'takeback':
          return controls.takeback
            ? askPlayout(page, flow, 'takeback', { kind: 'takeback' })
            : same(page);
        case 'reroll':
          return controls.reroll
            ? askPlayout(page, flow, 'reroll', { kind: 'reroll' })
            : same(page);
        case 'end':
          return controls.end ? askPlayout(page, flow, 'end', { kind: 'end' }) : same(page);
        case 'restart':
        case 'restart other': {
          const otherColor = event.control === 'restart other';
          return controls.restart
            ? askPlayout(page, flow, 'restart', { kind: 'restart', otherColor })
            : same(page);
        }
        case 'continue':
          return controls.continueHere
            ? askPlayout(page, flow, 'continue', { kind: 'continue', ply: view })
            : same(page);
        case 'retry':
          return controls.retry ? askPlayout(page, flow, 'retry', { kind: 'retry' }) : same(page);
        case 'request review':
          return controls.requestReview
            ? askPlayout(page, flow, 'request review', { kind: 'request review' })
            : same(page);
      }
      break;
    case 'playout level':
      return controls.level
        ? askPlayout(page, flow, 'level', { kind: 'level', level: event.level })
        : same(page);
    case 'step':
      return viewing(navTarget(event.to, view, p.moves.length));
    case 'go to':
      return viewing(event.view);
    case 'back to setup':
      if (!controls.backToSetup) return same(page);
      return {
        page: { ...page, flow: setupFlow(flow.setup) },
        effects: [{ kind: 'cancel review' }],
      };
    case 'load saved':
    case 'play saved':
      if (!savedControlsOf(page).list) return same(page);
      return loadSaved(page, setupFlow(flow.setup), event.entry, event.kind === 'play saved', flow);
    default:
      return same(page);
  }
}

function inSetup(page: Page, flow: SetupFlow, event: PlayerEvent): Next {
  const setup = flow.setup;
  const controls = setupControlsOf(page);
  switch (event.kind) {
    case 'board move': {
      const target = moveTarget('setup', setup.board, null, 0);
      if (target.kind !== 'setup' || !legal(target.legalMoves, event)) return same(page);
      const { orig, dest } = event;
      const roles = promotionRoles(target.legalMoves, orig, dest);
      if (roles.length > 0) {
        const activity: Activity = {
          kind: 'promoting',
          orig,
          dest,
          roles,
          fen: target.fen,
          ply: null,
        };
        return same({ ...page, flow: { ...flow, activity } });
      }
      return setupMove(page, flow, target.fen, moveUci(orig, dest));
    }
    case 'play as':
      return same(controls.settings ? picking(page, { color: event.color }) : page);
    case 'level':
      return same(controls.settings ? picking(page, { level: event.level }) : page);
    case 'opponent rating':
      return same(controls.settings ? picking(page, { opponentRating: event.rating }) : page);
    case 'undo': {
      if (!controls.undo) return same(page);
      const input = { ...inputOf(setup), moves: setup.moves.slice(0, -1) };
      return askSetup(page, flow, input, { kind: 'board' }, false);
    }
    case 'initial position': {
      if (!controls.position) return same(page);
      const input = { baseFen: INITIAL_FEN, moves: [], savedName: null };
      return askSetup(page, flow, input, { kind: 'board' }, true);
    }
    case 'load fen': {
      if (!controls.position) return same(page);
      const fen = event.fen.trim();
      if (!fen) return same({ ...page, error: { where: 'fen', text: 'Paste a FEN first.' } });
      const input = { baseFen: fen, moves: [], savedName: null };
      return askSetup(page, flow, input, { kind: 'fen' }, true);
    }
    case 'start':
      return controls.start ? start(page, setup) : same(page);
    case 'open editor': {
      if (!controls.editor) return same(page);
      const editor = editorFromFen(setup.board.fen);
      const error = page.error?.where === 'editor' ? null : page.error;
      return same({ ...page, error, flow: { kind: 'editor', setup, editor, checking: null } });
    }
    case 'load saved':
    case 'play saved':
      if (!savedControlsOf(page).list) return same(page);
      return loadSaved(page, flow, event.entry, event.kind === 'play saved', null);
    default:
      return same(page);
  }
}

/** The answer to the request out. */
function answered(page: Page, event: AnswerEvent): Next {
  const flow = page.flow;
  const request = event.request;
  switch (flow.kind) {
    case 'setup':
      return request.kind === 'setup' ? setupAnswered(page, flow, request, event) : same(page);
    case 'starting':
      return startAnswered(page, flow, event);
    case 'playout':
      return playoutAnswered(page, flow, event);
    case 'editor':
      return editorAnswered(page, flow, event);
    case 'loading':
      return loadingAnswered(page, flow, event);
  }
}

function playoutAnswered(page: Page, flow: PlayoutFlow, event: AnswerEvent): Next {
  const idle: PlayoutFlow = { ...flow, activity: IDLE };
  const request = event.request;
  switch (event.kind) {
    case 'failed':
      return same(failure({ ...page, flow: idle }, event.error, 'page', flow.playout));
    case 'setup answered':
      return same(page);
    case 'playout answered':
      break;
  }
  const playout = event.playout;
  // A new review closes Show all.
  const gamesOpenAt = playout.reviewId === flow.playout.reviewId ? flow.gamesOpenAt : null;
  switch (request.kind) {
    case 'playout': {
      // Request review changes no move, so the board stays on the move the player selected. Every
      // other answer shows the last position.
      const view =
        request.action === 'request review'
          ? clampView(flow.view, playout.moves.length)
          : playout.moves.length;
      return {
        page: showing(page, { ...idle, playout, view, gamesOpenAt }),
        effects: sound(answerSound(request.action, playout, false)),
      };
    }
    case 'get': {
      // The play-out on screen, checked after a lost connection, stays at the position shown.
      const view = clampView(flow.view, playout.moves.length);
      return same({ ...page, link: ONLINE, flow: { ...idle, playout, view, gamesOpenAt } });
    }
    case 'setup':
      return same(page);
  }
}

/** Asks for a play-out from the setup board with the setup pickers. */
function start(page: Page, from: SetupBoard): Next {
  const settings = { fen: from.board.fen, ...page.picked };
  const [sent, request] = sending(page, false, (id) => ({
    id,
    kind: 'playout' as const,
    action: 'start' as const,
    call: { kind: 'start' as const, settings },
  }));
  // A saved position loaded into setup and played as it is moves to the top of the list.
  const played = from.moves.length === 0 ? from.savedName : null;
  return {
    page: { ...sent, flow: { kind: 'starting', from, request, played } },
    effects: [ask(request)],
  };
}

/** The play-out the server answers with. The pickers follow its color and level. */
function showing(page: Page, flow: PlayoutFlow): Page {
  const { playerColor, level } = flow.playout;
  return picking({ ...page, flow }, { color: playerColor, level });
}

function startAnswered(page: Page, flow: StartingFlow, event: AnswerEvent): Next {
  switch (event.kind) {
    case 'failed': {
      const back: Page = { ...page, flow: setupFlow(flow.from) };
      return same(failure(back, event.error, 'page', null));
    }
    case 'setup answered':
      return same(page);
    case 'playout answered': {
      const playout = event.playout;
      const shown = showing(page, playoutFlow(flow.from, playout));
      const played: Effect[] =
        flow.played === null ? [] : [{ kind: 'mark played', name: flow.played }];
      return { page: shown, effects: [...sound(answerSound('start', playout, false)), ...played] };
    }
  }
}

type AnswerEvent = Extract<ServerEvent, { readonly request: Request }>;
type SetupRequest = Extract<Request, { readonly kind: 'setup' }>;

function setupAnswered(
  page: Page,
  flow: SetupFlow,
  request: SetupRequest,
  event: AnswerEvent,
): Next {
  const then = request.then;
  switch (event.kind) {
    case 'failed': {
      // A refused load from a play-out goes back to the play-out.
      const back: Flow = (then.kind === 'load' && then.back) || { ...flow, activity: IDLE };
      const where = then.kind === 'fen' ? 'fen' : 'page';
      return same(failure({ ...page, flow: back }, event.error, where, null));
    }
    case 'playout answered':
      return same(page);
    case 'setup answered':
      break;
  }
  const setup: SetupBoard = { ...request.input, board: event.board };
  // A Load closes Show all; the other answers keep it.
  const gamesOpen = then.kind !== 'load' && flow.gamesOpen;
  const shown: Page = { ...page, flow: setupFlow(setup, gamesOpen) };
  switch (then.kind) {
    case 'board':
      return same(shown);
    case 'fen':
      return {
        page: picking(shown, { color: event.board.turn }),
        effects: [{ kind: 'clear fen field' }],
      };
    case 'load': {
      const loaded = picking({ ...shown, error: null }, { color: then.color });
      // The review of the play-out the load leaves stops once the position has loaded.
      const stop: Effect[] = then.back ? [{ kind: 'cancel review' }] : [];
      if (!then.play) return { page: loaded, effects: stop };
      const started = start(loaded, setup);
      return { page: started.page, effects: [...stop, ...started.effects] };
    }
    case 'editor':
    case 'restore':
    case 'initial':
      return same(page);
  }
}

function loadingAnswered(page: Page, flow: LoadingFlow, event: AnswerEvent): Next {
  const request = event.request;
  const waiting: LoadingFlow = { ...flow, request: null };
  if (request.kind === 'setup') {
    switch (event.kind) {
      case 'failed':
        if (request.then.kind === 'restore') {
          // A remembered setup board that no longer checks out starts over, with no message.
          const shown = failure(page, event.error, 'page', null);
          return askLoading({ ...shown, error: page.error }, waiting, (id) => ({
            id,
            kind: 'setup',
            input: { baseFen: INITIAL_FEN, moves: [], savedName: null },
            then: { kind: 'initial' },
          }));
        }
        return same(failure({ ...page, flow: waiting }, event.error, 'page', null));
      case 'playout answered':
        return same(page);
      case 'setup answered':
        break;
    }
    const setup: SetupBoard = { ...request.input, board: event.board };
    switch (flow.memory.mode) {
      case 'setup':
      case 'editor':
        return same({ ...page, flow: setupFlow(setup) });
      case 'playout':
        return askLoading(page, { ...waiting, setup }, reloadingPlayout);
    }
  }
  const setup = flow.setup;
  if (request.kind !== 'get' || setup === null) return same(page);
  switch (event.kind) {
    case 'failed': {
      const after = afterReloadFailure(event.error);
      const next: Page = {
        ...page,
        flow: after.keepAsking ? waiting : setupFlow(setup),
      };
      return same(after.shown ? failure(next, event.error, 'page', null) : next);
    }
    case 'setup answered':
      return same(page);
    case 'playout answered':
      return same({ ...page, flow: playoutFlow(setup, event.playout) });
  }
}

function editorAnswered(page: Page, flow: EditorFlow, event: AnswerEvent): Next {
  const request = event.request;
  switch (event.kind) {
    case 'failed':
      return same(
        failure({ ...page, flow: { ...flow, checking: null } }, event.error, 'editor', null),
      );
    case 'playout answered':
      return same(page);
    case 'setup answered': {
      if (request.kind !== 'setup') return same(page);
      const setup: SetupBoard = { ...request.input, board: event.board };
      const shown: Page = { ...page, flow: setupFlow(setup) };
      // Done sets Play as to the side to move, once.
      return same(picking(shown, { color: event.board.turn }));
    }
  }
}

/**
 * What the tab keeps in sessionStorage, so a reload returns to the same setup board and mode. The
 * piece editor is not kept across a reload, and a setup board counts once the server answered it.
 */
export function memoryOf(page: Page): SetupMemory {
  const flow = page.flow;
  const memory = (mode: Mode, setup: SetupBoard): SetupMemory => ({ mode, ...inputOf(setup) });
  switch (flow.kind) {
    case 'loading':
      return flow.setup ? memory(flow.memory.mode, flow.setup) : flow.memory;
    case 'setup': {
      // A load from a play-out leaves it only once the server has accepted the position.
      const back = loadingFrom(flow);
      return back ? memoryOf({ ...page, flow: back }) : memory('setup', flow.setup);
    }
    case 'editor':
      return memory('setup', flow.setup);
    case 'starting':
      return memory('playout', flow.from);
    case 'playout':
      return memory('playout', flow.setup);
  }
}

/** The play-out a saved position's load out now was made from, or null. */
function loadingFrom(flow: SetupFlow): PlayoutFlow | null {
  const a = flow.activity;
  if (a.kind !== 'asking' || a.request.kind !== 'setup') return null;
  const then = a.request.then;
  return then.kind === 'load' ? then.back : null;
}
