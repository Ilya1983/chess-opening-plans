import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, type PlayoutState, type Position, type SetupState } from './api.js';
import { initialPosition, type EditorState } from './editor.js';
import type { SavedPosition } from './saved.js';
import { NO_LOOKUPS, lookupKey, type Entry, type GamesAsk } from './speedrun.js';
import type { Mode, SetupMemory } from './setup.js';
import type { PlayoutAction } from './sounds.js';
import { NO_ANSWER } from './connection.js';
import {
  busy,
  checksLink,
  editorOf,
  initialPage,
  memoryOf,
  playoutControlsOf,
  promotionOf,
  savedControlsOf,
  setupControlsOf,
  showsAllGames,
  step,
  stepAndAsk,
  takesTrayPieces,
  viewOf,
  wantedGames,
  type Activity,
  type Event,
  type Next,
  type Page,
  type Picked,
  type PlayoutCall,
  type PlayoutFlow,
  type Request,
  type SetupBoard,
} from './flow.js';

const INITIAL = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const AFTER_E4_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
const NAJDORF = 'rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N1B3/PPP2PPP/R2QKB1R b KQkq - 1 6';
// White's pawn on a7 promotes on a8.
const PAWN_ON_A7 = '4k3/P7/8/8/8/8/8/4K3 w - - 0 1';
const PROMOTIONS = ['a7a8q', 'a7a8r', 'a7a8b', 'a7a8n'];

/** The server's setup board for `fen`, with the moves that may be played there. */
function serverBoard(fen: string, legalMoves: readonly string[], sans: string[] = []): SetupState {
  return {
    fen,
    turn: fen.split(' ')[1] === 'b' ? 'black' : 'white',
    sans,
    lastMove: null,
    legalMoves,
    check: false,
    gameOver: null,
  };
}

const initialBoard: SetupBoard = {
  baseFen: INITIAL,
  moves: [],
  savedName: null,
  board: serverBoard(INITIAL, ['e2e4', 'd2d4']),
};
const afterE4Board: SetupBoard = {
  baseFen: INITIAL,
  moves: ['e2e4'],
  savedName: null,
  board: serverBoard(AFTER_E4, ['e7e5', 'c7c5'], ['e4']),
};
const pawnBoard: SetupBoard = {
  baseFen: PAWN_ON_A7,
  moves: [],
  savedName: null,
  board: serverBoard(PAWN_ON_A7, [...PROMOTIONS, 'e1d1']),
};

const IDLE: Activity = { kind: 'idle' };
const picked: Picked = { color: 'white', level: 1500, opponentRating: null };
const pageOf = (flow: Page['flow'], extra: Partial<Page> = {}): Page => ({
  flow,
  picked,
  link: { kind: 'online' },
  error: null,
  sent: 0,
  lookups: NO_LOOKUPS,
  ...extra,
});
const inSetup = (setup: SetupBoard, extra: Partial<Page> = {}): Page =>
  pageOf({ kind: 'setup', setup, activity: IDLE, gamesOpen: false }, extra);

/** The request the step asked the server for. */
function asked(next: Next): Request {
  const ask = next.effects.find((e) => e.kind === 'ask');
  if (!ask) throw new Error(`No request was asked: ${JSON.stringify(next.effects)}`);
  return ask.request;
}

/** Steps through `events` in turn, and returns the page after the last with its effects. */
function steps(page: Page, ...events: Event[]): Next {
  let next: Next = { page, effects: [] };
  for (const event of events) next = step(next.page, event);
  return next;
}

const refusal = new ApiError(400, 'This FEN needs fixing: the board is empty.');

test('a setup move asks for the setup board after it, and sounds as the piece lands', () => {
  const next = step(inSetup(initialBoard), { kind: 'board move', orig: 'e2', dest: 'e4' });

  const request: Request = {
    id: 1,
    kind: 'setup',
    input: { baseFen: INITIAL, moves: ['e2e4'], savedName: null },
    then: { kind: 'board' },
  };
  assert.deepEqual(next, {
    page: pageOf(
      {
        kind: 'setup',
        setup: initialBoard,
        activity: { kind: 'asking', request },
        gamesOpen: false,
      },
      {
        sent: 1,
      },
    ),
    effects: [
      { kind: 'sound', sound: 'move' },
      { kind: 'ask', request },
    ],
  });
  const answered = step(next.page, { kind: 'setup answered', request, board: afterE4Board.board });
  assert.deepEqual(answered, { page: inSetup(afterE4Board, { sent: 1 }), effects: [] });
});

test('Undo asks for the setup board without the last setup move', () => {
  const next = step(inSetup(afterE4Board), { kind: 'undo' });
  assert.deepEqual(asked(next).kind === 'setup' && asked(next), {
    id: 1,
    kind: 'setup',
    input: { baseFen: INITIAL, moves: [], savedName: null },
    then: { kind: 'board' },
  });
  // With no setup moves there is nothing to undo.
  assert.deepEqual(step(inSetup(initialBoard), { kind: 'undo' }), {
    page: inSetup(initialBoard),
    effects: [],
  });
});

test('Initial position asks for the initial position and leaves the saved position', () => {
  const loaded = { ...afterE4Board, baseFen: NAJDORF, savedName: 'Najdorf' };
  const next = step(inSetup(loaded), { kind: 'initial position' });
  assert.deepEqual(asked(next), {
    id: 1,
    kind: 'setup',
    input: { baseFen: INITIAL, moves: [], savedName: null },
    then: { kind: 'board' },
  });
});

test('Load FEN sets Play as to the side to move and clears the field', () => {
  const next = step(inSetup(initialBoard), { kind: 'load fen', fen: `  ${NAJDORF} ` });
  const request = asked(next);
  assert.deepEqual(request, {
    id: 1,
    kind: 'setup',
    input: { baseFen: NAJDORF, moves: [], savedName: null },
    then: { kind: 'fen' },
  });

  const board = serverBoard(NAJDORF, ['e7e5']);
  const answered = step(next.page, { kind: 'setup answered', request, board });
  assert.deepEqual(answered, {
    page: inSetup(
      { baseFen: NAJDORF, moves: [], savedName: null, board },
      { sent: 1, picked: { ...picked, color: 'black' } },
    ),
    effects: [{ kind: 'clear fen field' }],
  });
});

test('Load FEN with an empty field asks the player for a FEN', () => {
  assert.deepEqual(step(inSetup(initialBoard), { kind: 'load fen', fen: '  ' }), {
    page: inSetup(initialBoard, { error: { where: 'fen', text: 'Paste a FEN first.' } }),
    effects: [],
  });
});

test('a FEN the server refuses keeps the setup board and says why under Load FEN', () => {
  const next = step(inSetup(initialBoard), { kind: 'load fen', fen: '8/8/8/8/8/8/8/8 w - - 0 1' });
  const failed = step(next.page, { kind: 'failed', request: asked(next), error: refusal });
  assert.deepEqual(failed, {
    page: inSetup(initialBoard, { sent: 1, error: { where: 'fen', text: refusal.message } }),
    effects: [],
  });
});

test('a setup move the app does not answer shows the connection notice, not an error', () => {
  const next = step(inSetup(initialBoard), { kind: 'board move', orig: 'e2', dest: 'e4' });
  const lost = new ApiError(NO_ANSWER, 'Lost connection to the app.');
  const failed = step(next.page, { kind: 'failed', request: asked(next), error: lost });
  assert.deepEqual(failed.page, inSetup(initialBoard, { sent: 1, link: { kind: 'lost' } }));
});

test('a setup move clears the error under the board and keeps the one under Load FEN', () => {
  const fenError = { where: 'fen', text: 'Paste a FEN first.' } as const;
  const keeps = step(inSetup(initialBoard, { error: fenError }), {
    kind: 'board move',
    orig: 'e2',
    dest: 'e4',
  });
  assert.deepEqual(keeps.page.error, fenError);
  const clears = step(inSetup(initialBoard, { error: { where: 'page', text: 'Refused.' } }), {
    kind: 'board move',
    orig: 'e2',
    dest: 'e4',
  });
  assert.equal(clears.page.error, null);
});

test('an answer to a request that is no longer the one out is dropped', () => {
  const next = step(inSetup(initialBoard), { kind: 'board move', orig: 'e2', dest: 'e4' });
  const stale: Request = { ...asked(next), id: 7 };
  for (const event of [
    { kind: 'setup answered', request: stale, board: afterE4Board.board },
    { kind: 'failed', request: stale, error: refusal },
  ] as const) {
    assert.deepEqual(step(next.page, event), { page: next.page, effects: [] });
  }
  // Nor does an answer count once the page asks nothing.
  const idle = inSetup(initialBoard, { sent: 1 });
  assert.deepEqual(
    step(idle, { kind: 'setup answered', request: asked(next), board: afterE4Board.board }),
    {
      page: idle,
      effects: [],
    },
  );
});

const promotingIn = (setup: SetupBoard): Page =>
  pageOf({
    kind: 'setup',
    setup,
    activity: {
      kind: 'promoting',
      orig: 'a7',
      dest: 'a8',
      roles: ['queen', 'knight', 'rook', 'bishop'],
      fen: PAWN_ON_A7,
      ply: null,
    },
    gamesOpen: false,
  });

test('a promotion in setup opens the picker, and the piece picked is played', () => {
  const opened = step(inSetup(pawnBoard), { kind: 'board move', orig: 'a7', dest: 'a8' });
  assert.deepEqual(opened, { page: promotingIn(pawnBoard), effects: [] });

  const next = step(opened.page, { kind: 'promotion picked', role: 'knight' });
  const request: Request = {
    id: 1,
    kind: 'setup',
    input: { baseFen: PAWN_ON_A7, moves: ['a7a8n'], savedName: null },
    then: { kind: 'board' },
  };
  assert.deepEqual(next, {
    page: pageOf(
      { kind: 'setup', setup: pawnBoard, activity: { kind: 'asking', request }, gamesOpen: false },
      {
        sent: 1,
      },
    ),
    effects: [
      { kind: 'sound', sound: 'move' },
      { kind: 'ask', request },
    ],
  });
});

test('a promotion cancelled in setup puts the pawn back and sends nothing', () => {
  assert.deepEqual(step(promotingIn(pawnBoard), { kind: 'promotion cancelled' }), {
    page: inSetup(pawnBoard),
    effects: [],
  });
});

test('while the promotion picker is open in setup, Play as, Level, and Opponent rating do nothing', () => {
  const page = promotingIn(pawnBoard);
  for (const event of [
    { kind: 'play as', color: 'black' },
    { kind: 'level', level: 1900 },
    { kind: 'opponent rating', rating: 2000 },
  ] as const) {
    assert.deepEqual(step(page, event), { page, effects: [] }, event.kind);
  }
});

test('while the promotion picker is open in setup, Load FEN does nothing', () => {
  const page = promotingIn(pawnBoard);
  assert.deepEqual(step(page, { kind: 'load fen', fen: NAJDORF }), { page, effects: [] });
  assert.deepEqual(step(page, { kind: 'initial position' }), { page, effects: [] });
});

test('Play as, Level, and Opponent rating change the setup pickers', () => {
  const next = steps(
    inSetup(initialBoard),
    { kind: 'play as', color: 'black' },
    { kind: 'level', level: 1900 },
    { kind: 'opponent rating', rating: 2000 },
  );
  assert.deepEqual(next.page.picked, { color: 'black', level: 1900, opponentRating: 2000 });
  const cleared = step(next.page, { kind: 'opponent rating', rating: null });
  assert.deepEqual(cleared.page.picked, { color: 'black', level: 1900, opponentRating: null });
  // A pick of what is already picked keeps the same pickers, so nothing is written.
  const page = inSetup(initialBoard);
  assert.equal(step(page, { kind: 'play as', color: 'white' }).page, page);
});

const at = (fen: string, legalMoves: readonly string[] = []): Position => ({
  fen,
  check: false,
  legalMoves,
  canContinue: false,
});

/** The server's play-out as White at 1500 from the initial position, after `moves`. */
function serverPlayout(
  moves: readonly { uci: string; san: string; by: 'player' | 'maia' }[],
  positions: readonly Position[],
): PlayoutState {
  const last = positions[positions.length - 1] ?? at(INITIAL);
  return {
    fen: last.fen,
    startFen: INITIAL,
    turn: last.fen.split(' ')[1] === 'b' ? 'black' : 'white',
    playerColor: 'white',
    level: 1500,
    opponentRating: 1500,
    opponentRatingOverride: null,
    legalMoves: last.legalMoves,
    lastMove: moves[moves.length - 1]?.uci ?? null,
    check: false,
    outcome: null,
    moves,
    positions,
    canTakeback: moves.length > 0,
    canReroll: moves[moves.length - 1]?.by === 'maia',
    reviewId: null,
    reviews: null,
    longestReview: null,
    nextReviewAt: null,
  };
}

const started = serverPlayout([], [at(INITIAL, ['e2e4', 'd2d4'])]);
const e4e5 = serverPlayout(
  [
    { uci: 'e2e4', san: 'e4', by: 'player' },
    { uci: 'e7e5', san: 'e5', by: 'maia' },
  ],
  [at(INITIAL, ['e2e4', 'd2d4']), at(AFTER_E4), at(AFTER_E4_E5, ['g1f3', 'd2d4'])],
);

const playing = (playout: PlayoutState, extra: Partial<PlayoutFlow> = {}): PlayoutFlow => ({
  kind: 'playout',
  setup: initialBoard,
  playout,
  view: playout.moves.length,
  activity: IDLE,
  gamesOpenAt: null,
  ...extra,
});

const startRequest = (id: number, settings = { fen: INITIAL, ...picked }): Request => ({
  id,
  kind: 'playout',
  action: 'start',
  call: { kind: 'start', settings },
});

test('Start asks for a play-out from the setup board with the setup pickers', () => {
  const page = inSetup(initialBoard, {
    picked: { color: 'black', level: 1900, opponentRating: 2000 },
  });
  const next = step(page, { kind: 'start' });
  const request = startRequest(1, {
    fen: INITIAL,
    color: 'black',
    level: 1900,
    opponentRating: 2000,
  });
  assert.deepEqual(next, {
    page: {
      ...page,
      sent: 1,
      flow: { kind: 'starting', from: initialBoard, request, played: null },
    },
    effects: [{ kind: 'ask', request }],
  });
});

test("the play-out's answer to Start shows it, and the pickers follow its color and level", () => {
  const starting = step(inSetup(initialBoard, { picked: { ...picked, color: 'black' } }), {
    kind: 'start',
  });
  // As Black, Maia opens with 1.e4 at once.
  const answer: PlayoutState = {
    ...serverPlayout(
      [{ uci: 'e2e4', san: 'e4', by: 'maia' }],
      [at(INITIAL), at(AFTER_E4, ['e7e5', 'c7c5'])],
    ),
    playerColor: 'black',
    level: 1600,
  };
  const next = step(starting.page, {
    kind: 'playout answered',
    request: asked(starting),
    playout: answer,
  });
  assert.deepEqual(next, {
    page: pageOf(playing(answer), {
      sent: 1,
      picked: { color: 'black', level: 1600, opponentRating: null },
    }),
    // Maia's first move as White sounds.
    effects: [{ kind: 'sound', sound: 'move' }],
  });
});

test('a saved position started as it is moves to the top of the list once it starts', () => {
  const loaded = { ...initialBoard, savedName: 'Start' };
  const starting = step(inSetup(loaded), { kind: 'start' });
  assert.equal(starting.page.flow.kind === 'starting' && starting.page.flow.played, 'Start');
  const next = step(starting.page, {
    kind: 'playout answered',
    request: asked(starting),
    playout: started,
  });
  assert.deepEqual(next.effects, [{ kind: 'mark played', name: 'Start' }]);
  // With setup moves after it, the start position is another one.
  const moved = step(inSetup({ ...afterE4Board, savedName: 'Start' }), { kind: 'start' });
  assert.equal(moved.page.flow.kind === 'starting' && moved.page.flow.played, null);
});

test('a Start the server refuses goes back to the setup board with the reason', () => {
  const starting = step(inSetup(afterE4Board), { kind: 'start' });
  const refused = new ApiError(400, 'The server refused this start.');
  const next = step(starting.page, { kind: 'failed', request: asked(starting), error: refused });
  assert.deepEqual(next, {
    page: inSetup(afterE4Board, { sent: 1, error: { where: 'page', text: refused.message } }),
    effects: [],
  });
});

test('while Start is out, a board move does nothing', () => {
  const { page } = step(inSetup(initialBoard), { kind: 'start' });
  assert.deepEqual(step(page, { kind: 'board move', orig: 'e2', dest: 'e4' }), {
    page,
    effects: [],
  });
});

test('while Start is out, there is no play-out whose controls could work', () => {
  const { page } = step(inSetup(initialBoard), { kind: 'start' });
  for (const control of [
    'takeback',
    'reroll',
    'end',
    'restart',
    'restart other',
    'continue',
    'retry',
    'request review',
  ] as const) {
    assert.deepEqual(step(page, { kind: 'playout control', control }), { page, effects: [] });
  }
  assert.deepEqual(step(page, { kind: 'back to setup' }), { page, effects: [] });
  assert.deepEqual(step(page, { kind: 'step', to: 'back' }), { page, effects: [] });
});

const playoutRequest = (id: number, action: PlayoutAction, call: PlayoutCall): Request => ({
  id,
  kind: 'playout',
  action,
  call,
});

test("a move in a play-out sounds, asks for Maia's reply, and shows it with its sound", () => {
  const next = step(pageOf(playing(started)), { kind: 'board move', orig: 'e2', dest: 'e4' });
  const request = playoutRequest(1, 'move', { kind: 'move', uci: 'e2e4', ply: null });
  assert.deepEqual(next, {
    page: pageOf(playing(started, { activity: { kind: 'asking', request } }), { sent: 1 }),
    effects: [
      { kind: 'sound', sound: 'move' },
      { kind: 'ask', request },
    ],
  });
  const answered = step(next.page, { kind: 'playout answered', request, playout: e4e5 });
  assert.deepEqual(answered, {
    page: pageOf(playing(e4e5), { sent: 1 }),
    effects: [{ kind: 'sound', sound: 'move' }],
  });
});

test('a move from an earlier position carries the moves before it', () => {
  const next = step(pageOf(playing(e4e5, { view: 0 })), {
    kind: 'board move',
    orig: 'd2',
    dest: 'd4',
  });
  assert.deepEqual(asked(next), playoutRequest(1, 'move', { kind: 'move', uci: 'd2d4', ply: 0 }));
  // Where the player may not move, the move goes nowhere.
  const none = pageOf(playing(e4e5, { view: 1 }));
  assert.deepEqual(step(none, { kind: 'board move', orig: 'e7', dest: 'e5' }), {
    page: none,
    effects: [],
  });
});

// A play-out where White's pawn on a7 promotes on a8, at the latest position.
const PAWN_ON_A7_AFTER_KD8 = '3k4/P7/8/8/8/8/8/4K3 w - - 2 2';
const promotionPlayout = serverPlayout(
  [
    { uci: 'a6a7', san: 'a7', by: 'player' },
    { uci: 'e8d8', san: 'Kd8', by: 'maia' },
  ],
  [at(INITIAL), at(AFTER_E4), at(PAWN_ON_A7_AFTER_KD8, PROMOTIONS)],
);

test('while the promotion picker is open in a play-out, steps and controls do nothing, and the move keeps the position it was made from', () => {
  const opened = step(pageOf(playing(promotionPlayout)), {
    kind: 'board move',
    orig: 'a7',
    dest: 'a8',
  });
  const page = opened.page;
  assert.equal(page.flow.kind === 'playout' && page.flow.activity.kind, 'promoting');
  for (const event of [
    { kind: 'step', to: 'back' },
    { kind: 'go to', view: 0 },
    { kind: 'playout control', control: 'takeback' },
    { kind: 'playout control', control: 'restart' },
    { kind: 'back to setup' },
    { kind: 'board move', orig: 'e1', dest: 'd1' },
  ] as const) {
    assert.deepEqual(step(page, event), { page, effects: [] }, event.kind);
  }
  const queen = step(page, { kind: 'promotion picked', role: 'queen' });
  assert.deepEqual(
    asked(queen),
    playoutRequest(1, 'move', { kind: 'move', uci: 'a7a8q', ply: null }),
  );
  assert.deepEqual(step(page, { kind: 'promotion cancelled' }), {
    page: pageOf(playing(promotionPlayout)),
    effects: [],
  });
});

test('the play-out controls ask the server for what they do', () => {
  const page = pageOf(playing(e4e5));
  const cases = [
    ['takeback', 'takeback', { kind: 'takeback' }],
    ['reroll', 'reroll', { kind: 'reroll' }],
    ['end', 'end', { kind: 'end' }],
    ['restart', 'restart', { kind: 'restart', otherColor: false }],
    ['restart other', 'restart', { kind: 'restart', otherColor: true }],
  ] as const;
  for (const [control, action, call] of cases) {
    const next = step(page, { kind: 'playout control', control });
    assert.deepEqual(next.effects, [{ kind: 'ask', request: playoutRequest(1, action, call) }]);
  }
  const level = step(page, { kind: 'playout level', level: 1800 });
  assert.deepEqual(asked(level), playoutRequest(1, 'level', { kind: 'level', level: 1800 }));
});

test('a control that does not work now asks nothing', () => {
  // At the start nothing can be taken back or rerolled, and Continue from here and Request review
  // need an end.
  const page = pageOf(playing(started));
  for (const control of ['takeback', 'reroll', 'continue', 'retry', 'request review'] as const) {
    assert.deepEqual(step(page, { kind: 'playout control', control }), { page, effects: [] });
  }
});

test('Continue from here, Retry, and Request review ask about the ended play-out', () => {
  const ended: PlayoutState = {
    ...e4e5,
    outcome: { result: '0-1', reason: 'ended by the player' },
    reviews: 'open',
    positions: e4e5.positions.map((p) => ({ ...p, canContinue: true })),
  };
  const page = pageOf(playing(ended, { view: 0 }));
  const going = step(page, { kind: 'playout control', control: 'continue' });
  assert.deepEqual(asked(going), playoutRequest(1, 'continue', { kind: 'continue', ply: 0 }));
  const retry = step(page, { kind: 'playout control', control: 'retry' });
  assert.deepEqual(asked(retry), playoutRequest(1, 'retry', { kind: 'retry' }));
  const request = step(page, { kind: 'playout control', control: 'request review' });
  assert.deepEqual(asked(request), playoutRequest(1, 'request review', { kind: 'request review' }));
});

test("Request review's answer keeps the board on the move shown, and Retry's goes to the last", () => {
  const ended: PlayoutState = {
    ...e4e5,
    outcome: { result: '0-1', reason: 'ended by the player' },
    reviews: 'open',
    positions: e4e5.positions.map((p) => ({ ...p, canContinue: true })),
  };
  const page = pageOf(playing(ended, { view: 1 }));
  const viewAfter = (control: 'request review' | 'retry'): number | null => {
    const next = step(page, { kind: 'playout control', control });
    const answered = step(next.page, {
      kind: 'playout answered',
      request: asked(next),
      playout: { ...ended, reviewId: 'review-1' },
    }).page;
    return answered.flow.kind === 'playout' ? answered.flow.view : null;
  };
  assert.equal(viewAfter('request review'), 1);
  assert.equal(viewAfter('retry'), 2);
});

test('a takeback answer shows the play-out at its latest position, with no sound', () => {
  const next = step(pageOf(playing(e4e5, { view: 0 })), {
    kind: 'playout control',
    control: 'takeback',
  });
  const answered = step(next.page, {
    kind: 'playout answered',
    request: asked(next),
    playout: started,
  });
  assert.deepEqual(answered, { page: pageOf(playing(started), { sent: 1 }), effects: [] });
});

test('a play-out request the server refuses keeps the play-out and shows the reason', () => {
  const next = step(pageOf(playing(e4e5)), { kind: 'playout control', control: 'reroll' });
  const refused = new ApiError(400, 'Maia has no other move.');
  const failed = step(next.page, { kind: 'failed', request: asked(next), error: refused });
  assert.deepEqual(failed, {
    page: pageOf(playing(e4e5), { sent: 1, error: { where: 'page', text: refused.message } }),
    effects: [],
  });
});

test('after a restart of the app lost the play-out, Restart starts one from its start position', () => {
  const next = step(pageOf(playing(e4e5)), { kind: 'playout control', control: 'takeback' });
  const gone = step(next.page, {
    kind: 'failed',
    request: asked(next),
    error: new ApiError(404, 'No play-out.'),
  });
  const settings = { fen: INITIAL, color: 'white', level: 1500, opponentRating: null } as const;
  assert.deepEqual(
    gone.page,
    pageOf(playing(e4e5), { sent: 1, link: { kind: 'gone', restart: settings } }),
  );
  // Every other control waits for the restart.
  assert.deepEqual(step(gone.page, { kind: 'playout control', control: 'end' }).effects, []);

  const restarted = step(gone.page, { kind: 'restart after loss' });
  const request = playoutRequest(2, 'restart', { kind: 'start', settings });
  assert.deepEqual(restarted, {
    page: pageOf(playing(e4e5, { activity: { kind: 'asking', request } }), { sent: 2 }),
    effects: [{ kind: 'ask', request }],
  });
  // With the app online, there is no lost play-out to restart.
  const online = pageOf(playing(e4e5));
  assert.deepEqual(step(online, { kind: 'restart after loss' }), { page: online, effects: [] });
});

test('steps through the play-out move the board to another position', () => {
  const page = pageOf(playing(e4e5));
  const at1 = pageOf(playing(e4e5, { view: 1 }));
  assert.deepEqual(step(page, { kind: 'step', to: 'back' }).page, at1);
  assert.deepEqual(
    step(page, { kind: 'step', to: 'first' }).page,
    pageOf(playing(e4e5, { view: 0 })),
  );
  assert.deepEqual(step(page, { kind: 'go to', view: 9 }).page, page);
  assert.deepEqual(step(page, { kind: 'go to', view: 1 }).page, at1);
});

test('Back to setup shows the setup board and stops the review', () => {
  const back = step(pageOf(playing(e4e5)), { kind: 'back to setup' });
  assert.deepEqual(back, { page: inSetup(initialBoard), effects: [{ kind: 'cancel review' }] });
});

const najdorf: SavedPosition = {
  name: 'Najdorf',
  fen: NAJDORF,
  color: 'black',
  lastPlayed: '2026-11-19T10:00:00.000Z',
};
const najdorfBoard: SetupBoard = {
  baseFen: NAJDORF,
  moves: [],
  savedName: 'Najdorf',
  board: serverBoard(NAJDORF, ['e7e5', 'b7b5']),
};
const loadRequest = (id: number, play: boolean, back: PlayoutFlow | null): Request => ({
  id,
  kind: 'setup',
  input: { baseFen: NAJDORF, moves: [], savedName: 'Najdorf' },
  then: { kind: 'load', color: 'black', play, back },
});

test('Load in setup asks for the saved position and takes its color', () => {
  const next = step(inSetup(afterE4Board), { kind: 'load saved', entry: najdorf });
  assert.deepEqual(asked(next), loadRequest(1, false, null));
  const loaded = step(next.page, {
    kind: 'setup answered',
    request: asked(next),
    board: najdorfBoard.board,
  });
  assert.deepEqual(loaded, {
    page: inSetup(najdorfBoard, { sent: 1, picked: { ...picked, color: 'black' } }),
    effects: [],
  });
});

test('Load from a play-out shows setup with the controls off until the server answers, then stops the review', () => {
  const from = playing(e4e5);
  const next = step(pageOf(from), { kind: 'load saved', entry: najdorf });
  const request = loadRequest(1, false, from);
  assert.deepEqual(next, {
    page: pageOf(
      {
        kind: 'setup',
        setup: initialBoard,
        activity: { kind: 'asking', request },
        gamesOpen: false,
      },
      {
        sent: 1,
      },
    ),
    effects: [{ kind: 'ask', request }],
  });
  assert.equal(busy(next.page), true);
  const loaded = step(next.page, { kind: 'setup answered', request, board: najdorfBoard.board });
  assert.deepEqual(loaded, {
    page: inSetup(najdorfBoard, { sent: 1, picked: { ...picked, color: 'black' } }),
    effects: [{ kind: 'cancel review' }],
  });
});

test('a Load the server refuses from a play-out goes back to the play-out with the reason', () => {
  const from = playing(e4e5, { view: 1 });
  const next = step(pageOf(from), { kind: 'load saved', entry: najdorf });
  const refused = step(next.page, { kind: 'failed', request: asked(next), error: refusal });
  assert.deepEqual(refused, {
    page: pageOf(from, { sent: 1, error: { where: 'page', text: refusal.message } }),
    effects: [],
  });
});

test('Play from a play-out stops the review before it starts the saved position', () => {
  const from = playing(e4e5);
  const next = step(pageOf(from), { kind: 'play saved', entry: najdorf });
  assert.deepEqual(asked(next), loadRequest(1, true, from));
  const loaded = step(next.page, {
    kind: 'setup answered',
    request: asked(next),
    board: najdorfBoard.board,
  });
  const start = startRequest(2, { fen: NAJDORF, ...picked, color: 'black' });
  assert.deepEqual(loaded, {
    page: pageOf(
      { kind: 'starting', from: najdorfBoard, request: start, played: 'Najdorf' },
      { sent: 2, picked: { ...picked, color: 'black' } },
    ),
    effects: [{ kind: 'cancel review' }, { kind: 'ask', request: start }],
  });
});

test('the saved list works only where savedControls lets it', () => {
  // A play-out still starting has no list.
  const { page } = step(inSetup(initialBoard), { kind: 'start' });
  assert.deepEqual(step(page, { kind: 'load saved', entry: najdorf }), { page, effects: [] });
  const editing = step(inSetup(initialBoard), { kind: 'open editor' }).page;
  assert.deepEqual(step(editing, { kind: 'play saved', entry: najdorf }), {
    page: editing,
    effects: [],
  });
});

const editing = (setup: SetupBoard, editor: EditorState, extra: Partial<Page> = {}): Page =>
  pageOf({ kind: 'editor', setup, editor, checking: null }, extra);

test('the piece editor opens on the setup board', () => {
  const next = step(inSetup(afterE4Board, { error: { where: 'editor', text: 'Old.' } }), {
    kind: 'open editor',
  });
  assert.deepEqual(next, {
    page: editing(afterE4Board, {
      board: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR',
      turn: 'black',
      castling: ['K', 'Q', 'k', 'q'],
    }),
    effects: [],
  });
});

test('a drag in the piece editor after a play-out sends nothing to the play-out', () => {
  const { page } = steps(pageOf(playing(e4e5)), { kind: 'back to setup' }, { kind: 'open editor' });
  // chessground calls the move, the change, and then the board move.
  const moved = steps(
    page,
    {
      kind: 'board changed',
      board: 'rnbqkbnr/pppppppp/8/1N6/8/8/PPPPPPPP/R1BQKBNR',
      moved: { orig: 'b1', dest: 'b5' },
    },
    { kind: 'board move', orig: 'b1', dest: 'b5' },
  );
  assert.deepEqual(moved.effects, []);
  assert.equal(
    moved.page.flow.kind === 'editor' && moved.page.flow.editor.board,
    'rnbqkbnr/pppppppp/8/1N6/8/8/PPPPPPPP/R1BQKBNR',
  );
});

test('the piece editor moves only the dragged piece', () => {
  const kingAndRook = { board: '4k3/8/8/8/8/8/8/4K2R', turn: 'white', castling: ['K'] } as const;
  // chessground castles the king's move from e1 to g1, rook and all.
  const next = step(editing(initialBoard, kingAndRook), {
    kind: 'board changed',
    board: '4k3/8/8/8/8/8/8/5RK1',
    moved: { orig: 'e1', dest: 'g1' },
  });
  assert.equal(
    next.page.flow.kind === 'editor' && next.page.flow.editor.board,
    '4k3/8/8/8/8/8/8/6KR',
  );
  // A piece dropped from the tray changes the board as chessground shows it.
  const dropped = step(editing(initialBoard, kingAndRook), {
    kind: 'board changed',
    board: '4k3/8/8/8/3Q4/8/8/4K2R',
    moved: null,
  });
  assert.equal(
    dropped.page.flow.kind === 'editor' && dropped.page.flow.editor.board,
    '4k3/8/8/8/3Q4/8/8/4K2R',
  );
});

test("the piece editor's Clear, Initial position, side to move, and castling change its position", () => {
  const editor = { board: '4k3/8/8/8/8/8/8/4K2R', turn: 'white', castling: ['K'] } as const;
  const page = editing(initialBoard, editor, { error: { where: 'editor', text: 'Illegal.' } });
  const flowOf = (next: Next) => next.page.flow.kind === 'editor' && next.page.flow.editor;
  const clear = step(page, { kind: 'edit', change: { kind: 'clear' } });
  assert.deepEqual(flowOf(clear), { ...editor, board: '8/8/8/8/8/8/8/8', castling: [] });
  assert.equal(clear.page.error, null);
  const initial = step(page, { kind: 'edit', change: { kind: 'initial' } });
  assert.deepEqual(flowOf(initial), {
    board: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR',
    turn: 'white',
    castling: ['K', 'Q', 'k', 'q'],
  });
  const turn = step(page, { kind: 'edit', change: { kind: 'turn', turn: 'black' } });
  assert.deepEqual(flowOf(turn), { ...editor, turn: 'black' });
  const castling = step(page, {
    kind: 'edit',
    change: { kind: 'castling', right: 'K', on: false },
  });
  assert.deepEqual(flowOf(castling), { ...editor, castling: [] });
});

test("the piece editor's Done checks its FEN and sets Play as to the side to move", () => {
  const editor = { board: '4k3/8/8/8/8/8/8/4K2R', turn: 'black', castling: [] } as const;
  const next = step(editing(initialBoard, editor), { kind: 'editor done' });
  const request: Request = {
    id: 1,
    kind: 'setup',
    input: { baseFen: '4k3/8/8/8/8/8/8/4K2R b - - 0 1', moves: [], savedName: null },
    then: { kind: 'editor' },
  };
  assert.deepEqual(next, {
    page: pageOf({ kind: 'editor', setup: initialBoard, editor, checking: request }, { sent: 1 }),
    effects: [{ kind: 'ask', request }],
  });
  const board = serverBoard('4k3/8/8/8/8/8/8/4K2R b - - 0 1', ['e8d8']);
  const done = step(next.page, { kind: 'setup answered', request, board });
  assert.deepEqual(done, {
    page: inSetup({ ...request.input, board }, { sent: 1, picked: { ...picked, color: 'black' } }),
    effects: [],
  });
});

test('a position the server refuses on Done stays in the piece editor with the reason', () => {
  const editor = { board: '8/8/8/8/8/8/8/8', turn: 'white', castling: [] } as const;
  const next = step(editing(initialBoard, editor), { kind: 'editor done' });
  const refused = step(next.page, { kind: 'failed', request: asked(next), error: refusal });
  assert.deepEqual(refused, {
    page: editing(initialBoard, editor, {
      sent: 1,
      error: { where: 'editor', text: refusal.message },
    }),
    effects: [],
  });
});

test("the piece editor's Cancel goes back to the setup board as it was", () => {
  const editor = { board: '8/8/8/8/8/8/8/8', turn: 'white', castling: [] } as const;
  assert.deepEqual(step(editing(afterE4Board, editor), { kind: 'editor cancel' }), {
    page: inSetup(afterE4Board),
    effects: [],
  });
});

test('a rename of the loaded saved position renames it on the setup board', () => {
  const page = inSetup(najdorfBoard);
  assert.deepEqual(
    step(page, { kind: 'renamed', from: 'Najdorf', to: 'Sicilian' }).page,
    inSetup({
      ...najdorfBoard,
      savedName: 'Sicilian',
    }),
  );
  assert.equal(step(page, { kind: 'renamed', from: 'Dragon', to: 'Sicilian' }).page, page);
  const inPlayout = pageOf(playing(e4e5, { setup: najdorfBoard }));
  const renamed = step(inPlayout, { kind: 'renamed', from: 'Najdorf', to: 'Sicilian' }).page;
  assert.equal(renamed.flow.kind === 'playout' && renamed.flow.setup.savedName, 'Sicilian');
});

test("an Import's settings become the setup pickers", () => {
  const taken = { color: 'black', level: 2000, opponentRating: 1800 } as const;
  assert.deepEqual(step(inSetup(initialBoard), { kind: 'settings taken', picked: taken }).page, {
    ...inSetup(initialBoard),
    picked: taken,
  });
});

test('a cancel of the review that fails shows why under the board', () => {
  const next = step(inSetup(initialBoard), {
    kind: 'cancel failed',
    error: new ApiError(500, 'The review did not stop.'),
  });
  assert.deepEqual(next.page.error, { where: 'page', text: 'The review did not stop.' });
});

const noAnswer = new ApiError(NO_ANSWER, 'Lost connection to the app.');
const setupMemory: SetupMemory = {
  mode: 'setup',
  baseFen: INITIAL,
  moves: ['e2e4'],
  savedName: null,
};
const playoutMemory: SetupMemory = { ...setupMemory, mode: 'playout' };
const restoreRequest = (id: number, memory: SetupMemory): Request => ({
  id,
  kind: 'setup',
  input: { baseFen: memory.baseFen, moves: memory.moves, savedName: memory.savedName },
  then: { kind: 'restore' },
});

test('the page starts by asking for the setup board the tab remembers', () => {
  const first = initialPage(setupMemory, picked);
  const request = restoreRequest(1, setupMemory);
  assert.deepEqual(first, {
    page: pageOf({ kind: 'loading', memory: setupMemory, setup: null, request }, { sent: 1 }),
    effects: [{ kind: 'ask', request }],
  });
  const answered = step(first.page, { kind: 'setup answered', request, board: afterE4Board.board });
  assert.deepEqual(answered, { page: inSetup(afterE4Board, { sent: 1 }), effects: [] });
});

test('a reload during a play-out asks for the play-out once the setup board is back', () => {
  const first = initialPage(playoutMemory, picked);
  const restored = step(first.page, {
    kind: 'setup answered',
    request: asked(first),
    board: afterE4Board.board,
  });
  const get: Request = { id: 2, kind: 'get', then: 'reload' };
  assert.deepEqual(restored, {
    page: pageOf(
      { kind: 'loading', memory: playoutMemory, setup: afterE4Board, request: get },
      { sent: 2 },
    ),
    effects: [{ kind: 'ask', request: get }],
  });
  // The play-out comes back at its latest position. The pickers stay as this browser had them.
  const back = step(restored.page, {
    kind: 'playout answered',
    request: get,
    playout: { ...e4e5, level: 1800 },
  });
  assert.deepEqual(back, {
    page: pageOf(playing({ ...e4e5, level: 1800 }, { setup: afterE4Board }), { sent: 2 }),
    effects: [],
  });
});

/** A reload during a play-out with the setup board back, and its request for the play-out. */
function reloading(): Next {
  const first = initialPage(playoutMemory, picked);
  return step(first.page, {
    kind: 'setup answered',
    request: asked(first),
    board: afterE4Board.board,
  });
}

test('a reload after the play-out is gone goes to setup with no message', () => {
  const next = reloading();
  const gone = step(next.page, {
    kind: 'failed',
    request: asked(next),
    error: new ApiError(404, 'No play-out.'),
  });
  assert.deepEqual(gone, { page: inSetup(afterE4Board, { sent: 2 }), effects: [] });
});

test('a reload that fails otherwise goes to setup with the reason', () => {
  const next = reloading();
  const failed = step(next.page, {
    kind: 'failed',
    request: asked(next),
    error: new ApiError(500, 'Internal Server Error'),
  });
  assert.deepEqual(
    failed.page,
    inSetup(afterE4Board, {
      sent: 2,
      error: { where: 'page', text: 'Internal Server Error' },
    }),
  );
});

test('a reload the app does not answer keeps loading, and asks again once the app answers', () => {
  const next = reloading();
  const lost = step(next.page, { kind: 'failed', request: asked(next), error: noAnswer });
  const waiting = pageOf(
    { kind: 'loading', memory: playoutMemory, setup: afterE4Board, request: null },
    { sent: 2, link: { kind: 'lost' } },
  );
  assert.deepEqual(lost, { page: waiting, effects: [] });
  const again = step(waiting, { kind: 'link answered' });
  const get: Request = { id: 3, kind: 'get', then: 'reload' };
  assert.deepEqual(again, {
    page: pageOf(
      { kind: 'loading', memory: playoutMemory, setup: afterE4Board, request: get },
      { sent: 3 },
    ),
    effects: [{ kind: 'ask', request: get }],
  });
});

test('a remembered setup board that no longer checks out starts over from the initial position', () => {
  const first = initialPage(setupMemory, picked);
  const refused = step(first.page, { kind: 'failed', request: asked(first), error: refusal });
  const initial: Request = {
    id: 2,
    kind: 'setup',
    input: { baseFen: INITIAL, moves: [], savedName: null },
    then: { kind: 'initial' },
  };
  assert.deepEqual(refused, {
    page: pageOf(
      { kind: 'loading', memory: setupMemory, setup: null, request: initial },
      {
        sent: 2,
      },
    ),
    effects: [{ kind: 'ask', request: initial }],
  });
  const answered = step(refused.page, {
    kind: 'setup answered',
    request: initial,
    board: initialBoard.board,
  });
  assert.deepEqual(answered.page, inSetup(initialBoard, { sent: 2 }));
});

test('with no setup board after the app did not answer, the page asks for it again once it does', () => {
  const first = initialPage(setupMemory, picked);
  const lost = step(first.page, { kind: 'failed', request: asked(first), error: noAnswer });
  const none = step(lost.page, { kind: 'failed', request: asked(lost), error: noAnswer });
  assert.deepEqual(
    none.page,
    pageOf(
      { kind: 'loading', memory: setupMemory, setup: null, request: null },
      {
        sent: 2,
        link: { kind: 'lost' },
      },
    ),
  );
  const again = step(none.page, { kind: 'link answered' });
  assert.deepEqual(asked(again), restoreRequest(3, setupMemory));
  assert.deepEqual(again.page.link, { kind: 'online' });
});

test('when the app answers again, the page checks the play-out on screen', () => {
  const lost = pageOf(playing(e4e5, { view: 1 }), { link: { kind: 'lost' } });
  const next = step(lost, { kind: 'link answered' });
  const get: Request = { id: 1, kind: 'get', then: 'recheck' };
  assert.deepEqual(next, {
    page: pageOf(playing(e4e5, { view: 1, activity: { kind: 'asking', request: get } }), {
      sent: 1,
      link: { kind: 'lost' },
    }),
    effects: [{ kind: 'ask', request: get }],
  });
  // The same play-out stays at the position on the board.
  const same = step(next.page, { kind: 'playout answered', request: get, playout: e4e5 });
  assert.deepEqual(same, { page: pageOf(playing(e4e5, { view: 1 }), { sent: 1 }), effects: [] });
  // A restart of the app lost it.
  const gone = step(next.page, {
    kind: 'failed',
    request: get,
    error: new ApiError(404, 'No play-out.'),
  });
  assert.equal(gone.page.link.kind, 'gone');
});

test('when the app answers again with nothing to check, the notice goes', () => {
  const lost = inSetup(initialBoard, { link: { kind: 'lost' } });
  assert.deepEqual(step(lost, { kind: 'link answered' }), {
    page: inSetup(initialBoard),
    effects: [],
  });
  // While a request is out, its own answer or failure says how the link is.
  const undoing = step(inSetup(afterE4Board), { kind: 'undo' }).page;
  const out: Page = { ...undoing, link: { kind: 'lost' } };
  assert.deepEqual(step(out, { kind: 'link answered' }), { page: out, effects: [] });
});

test('a link check the app does not answer shows the connection notice', () => {
  const page = inSetup(initialBoard);
  assert.deepEqual(step(page, { kind: 'link failed', error: noAnswer }).page, {
    ...page,
    link: { kind: 'lost' },
  });
  assert.equal(checksLink(page), true);
  const gone = pageOf(playing(e4e5), {
    link: { kind: 'gone', restart: { fen: INITIAL, ...picked } },
  });
  // Once the play-out is gone the app answers, and the notice waits for the player.
  assert.equal(checksLink(gone), false);
  assert.deepEqual(step(gone, { kind: 'link failed', error: noAnswer }).page, gone);
});

/** One of each player event, the promotion picker's two apart. */
const PLAYER_EVENTS: readonly Event[] = [
  { kind: 'board move', orig: 'e2', dest: 'e4' },
  { kind: 'board move', orig: 'a7', dest: 'a8' },
  { kind: 'board changed', board: '8/8/8/8/8/8/8/8', moved: null },
  { kind: 'undo' },
  { kind: 'initial position' },
  { kind: 'load fen', fen: NAJDORF },
  { kind: 'load fen', fen: '' },
  { kind: 'play as', color: 'black' },
  { kind: 'level', level: 1900 },
  { kind: 'opponent rating', rating: 2000 },
  { kind: 'open editor' },
  { kind: 'edit', change: { kind: 'clear' } },
  { kind: 'edit', change: { kind: 'turn', turn: 'black' } },
  { kind: 'editor done' },
  { kind: 'editor cancel' },
  { kind: 'load saved', entry: najdorf },
  { kind: 'play saved', entry: najdorf },
  { kind: 'start' },
  { kind: 'back to setup' },
  ...(
    [
      'takeback',
      'reroll',
      'end',
      'restart',
      'restart other',
      'continue',
      'retry',
      'request review',
    ] as const
  ).map((control) => ({ kind: 'playout control', control }) as const),
  { kind: 'playout level', level: 1800 },
  { kind: 'step', to: 'back' },
  { kind: 'step', to: 'first' },
  { kind: 'go to', view: 0 },
  { kind: 'restart after loss' },
];

test('one of each player event does something on an idle page', () => {
  // So the next test's events are ones the pages it tries would take when idle.
  const idle = [
    inSetup(initialBoard),
    inSetup(afterE4Board),
    inSetup(pawnBoard),
    pageOf(playing(e4e5)),
    pageOf(playing(promotionPlayout)),
    pageOf(
      playing({
        ...e4e5,
        outcome: { result: '0-1', reason: 'ended by the player' },
        reviews: 'open',
        positions: e4e5.positions.map((p) => ({ ...p, canContinue: true })),
      }),
    ),
    editing(initialBoard, initialPosition()),
  ];
  for (const event of PLAYER_EVENTS) {
    if (event.kind === 'restart after loss') continue;
    const changes = idle.some((page) => step(page, event).page !== page);
    assert.ok(changes, `${event.kind} changes no idle page`);
  }
});

test('while a request is out or the promotion picker is open, every other player event changes nothing', () => {
  const settings = { fen: INITIAL, ...picked };
  const busyPages: Page[] = [
    step(inSetup(afterE4Board), { kind: 'undo' }).page,
    promotingIn(pawnBoard),
    step(pageOf(playing(e4e5)), { kind: 'playout control', control: 'takeback' }).page,
    step(pageOf(playing(promotionPlayout)), { kind: 'board move', orig: 'a7', dest: 'a8' }).page,
    step(pageOf(playing(e4e5)), { kind: 'load saved', entry: najdorf }).page,
    step(editing(initialBoard, initialPosition()), { kind: 'editor done' }).page,
    step(inSetup(initialBoard), { kind: 'start' }).page,
    initialPage(playoutMemory, picked).page,
    reloading().page,
    // Without the app, nothing works but the restart of a lost play-out.
    inSetup(afterE4Board, { link: { kind: 'lost' } }),
    pageOf(playing(e4e5), { link: { kind: 'lost' } }),
    pageOf(playing(e4e5), { link: { kind: 'gone', restart: settings } }),
  ];
  for (const page of busyPages) {
    assert.equal(busy(page), true);
    for (const event of PLAYER_EVENTS) {
      if (event.kind === 'restart after loss' && page.link.kind === 'gone') continue;
      assert.deepEqual(step(page, event), { page, effects: [] }, `${event.kind} on a busy page`);
    }
  }
});

test('the session memory keeps the setup input and the mode, but not the piece editor', () => {
  const memory = (mode: Mode, s: SetupBoard): SetupMemory => ({
    mode,
    baseFen: s.baseFen,
    moves: s.moves,
    savedName: s.savedName,
  });
  assert.deepEqual(memoryOf(inSetup(afterE4Board)), memory('setup', afterE4Board));
  assert.deepEqual(
    memoryOf(editing(afterE4Board, initialPosition())),
    memory('setup', afterE4Board),
  );
  assert.deepEqual(
    memoryOf(step(inSetup(najdorfBoard), { kind: 'start' }).page),
    memory('playout', najdorfBoard),
  );
  assert.deepEqual(
    memoryOf(pageOf(playing(e4e5, { setup: afterE4Board }))),
    memory('playout', afterE4Board),
  );
  // While the page loads, it keeps what the tab remembered until the setup board is back.
  assert.deepEqual(memoryOf(initialPage(playoutMemory, picked).page), playoutMemory);
  assert.deepEqual(memoryOf(reloading().page), memory('playout', afterE4Board));
  // A setup move waits for the server before the tab remembers it.
  assert.deepEqual(
    memoryOf(step(inSetup(initialBoard), { kind: 'board move', orig: 'e2', dest: 'e4' }).page),
    memory('setup', initialBoard),
  );
});

test('while a Load from a play-out is out, the tab still remembers the play-out', () => {
  const from = pageOf(playing(e4e5, { setup: afterE4Board }));
  const loading = step(from, { kind: 'load saved', entry: najdorf }).page;
  assert.deepEqual(memoryOf(loading), memoryOf(from));
});

test('the promotion picker shows while a promotion waits for its piece', () => {
  assert.deepEqual(promotionOf(promotingIn(pawnBoard)), {
    kind: 'promoting',
    orig: 'a7',
    dest: 'a8',
    roles: ['queen', 'knight', 'rook', 'bishop'],
    fen: PAWN_ON_A7,
    ply: null,
  });
  assert.equal(promotionOf(inSetup(pawnBoard)), null);
});

test("the piece editor's tray gives pieces only in the piece editor, while it checks nothing", () => {
  const editor = editing(initialBoard, initialPosition());
  assert.equal(takesTrayPieces(editor), true);
  assert.equal(takesTrayPieces(step(editor, { kind: 'editor done' }).page), false);
  assert.equal(takesTrayPieces(inSetup(initialBoard)), false);
  assert.equal(takesTrayPieces(pageOf(playing(e4e5))), false);
});

test('the board shows the play-out at its view, and the piece editor its own position', () => {
  assert.equal(viewOf(playing(e4e5, { view: 1 })), 1);
  assert.equal(viewOf(inSetup(afterE4Board).flow), 0);
  const editor = initialPosition();
  assert.equal(editorOf(editing(initialBoard, editor).flow), editor);
  assert.equal(editorOf(inSetup(initialBoard).flow), null);
});

const allOff = <K extends string>(keys: readonly K[]): Record<K, boolean> =>
  Object.fromEntries(keys.map((k) => [k, false])) as Record<K, boolean>;
const SETUP_CONTROLS = ['undo', 'position', 'editor', 'settings', 'start'] as const;
const PLAYOUT_CONTROLS = [
  'takeback',
  'reroll',
  'end',
  'level',
  'restart',
  'backToSetup',
  'continueHere',
  'retry',
  'requestReview',
] as const;

test('the setup controls the page draws come from the page', () => {
  assert.deepEqual(setupControlsOf(inSetup(afterE4Board)), {
    undo: true,
    position: true,
    editor: true,
    settings: true,
    start: true,
  });
  const asking = step(inSetup(afterE4Board), { kind: 'undo' }).page;
  assert.deepEqual(setupControlsOf(asking), allOff(SETUP_CONTROLS));
  // Before the setup board is back, nothing works.
  assert.deepEqual(setupControlsOf(initialPage(setupMemory, picked).page), allOff(SETUP_CONTROLS));
});

test('the play-out controls the page draws come from the page and the review', () => {
  assert.deepEqual(playoutControlsOf(pageOf(playing(e4e5)), false), {
    takeback: true,
    reroll: true,
    end: true,
    level: true,
    restart: true,
    backToSetup: true,
    continueHere: false,
    retry: false,
    requestReview: false,
  });
  const asking = step(pageOf(playing(e4e5)), { kind: 'playout control', control: 'end' }).page;
  assert.deepEqual(playoutControlsOf(asking, false), allOff(PLAYOUT_CONTROLS));
  const starting = step(inSetup(initialBoard), { kind: 'start' }).page;
  assert.deepEqual(playoutControlsOf(starting, true), allOff(PLAYOUT_CONTROLS));
  const ended = pageOf(
    playing({
      ...e4e5,
      outcome: { result: '0-1', reason: 'ended by the player' },
      reviews: 'open',
      positions: e4e5.positions.map((p) => ({ ...p, canContinue: true })),
    }),
  );
  const afterEnd = {
    takeback: true,
    reroll: true,
    end: false,
    level: false,
    restart: true,
    backToSetup: true,
    continueHere: true,
    requestReview: true,
  };
  assert.deepEqual(playoutControlsOf(ended, true), { ...afterEnd, retry: true });
  assert.deepEqual(playoutControlsOf(ended, false), { ...afterEnd, retry: false });
  // An ended play-out of a server without a backend that runs reviews.
  const flow = ended.flow.kind === 'playout' ? ended.flow : null;
  const unavailable = flow && {
    ...ended,
    flow: { ...flow, playout: { ...flow.playout, reviews: 'unavailable' as const } },
  };
  assert.equal(unavailable && playoutControlsOf(unavailable, false).requestReview, false);
});

test('the saved list and the start position row the page draws come from the page', () => {
  assert.deepEqual(savedControlsOf(inSetup(initialBoard)), {
    list: true,
    row: true,
    save: true,
    pgnShown: false,
  });
  assert.deepEqual(savedControlsOf(editing(initialBoard, initialPosition())), {
    list: false,
    row: false,
    save: false,
    pgnShown: false,
  });
  assert.deepEqual(savedControlsOf(pageOf(playing(e4e5))), {
    list: true,
    row: true,
    save: true,
    pgnShown: true,
  });
  // While a Load from a play-out is out, setup shows with the list and Save off.
  const loading = step(pageOf(playing(e4e5)), { kind: 'load saved', entry: najdorf }).page;
  assert.deepEqual(savedControlsOf(loading), {
    list: false,
    row: true,
    save: false,
    pgnShown: false,
  });
});

/** Two saved positions, as the speedrun lookups take them. */
const SAVED: readonly Entry[] = [
  { fen: NAJDORF, color: 'black' },
  { fen: INITIAL, color: 'white' },
];

test('in setup and in the piece editor the page wants the games of the saved positions', () => {
  assert.deepEqual(wantedGames(inSetup(initialBoard), SAVED), SAVED);
  assert.deepEqual(wantedGames(editing(initialBoard, initialPosition()), SAVED), SAVED);
  assert.deepEqual(wantedGames(step(inSetup(initialBoard), { kind: 'start' }).page, SAVED), SAVED);
  assert.deepEqual(wantedGames(initialPage(playoutMemory, picked).page, SAVED), SAVED);
});

test("once the review of an ended play-out is requested, the page also wants the games of its positions in the player's color", () => {
  const blackPlayout = { ...e4e5, playerColor: 'black' as const };
  assert.deepEqual(wantedGames(pageOf(playing(blackPlayout)), SAVED), SAVED);
  // Not before the player requests the review: the games show in the review panel.
  const ended: PlayoutState = {
    ...blackPlayout,
    outcome: { result: '0-1', reason: 'ended by the player' },
    reviewId: null,
  };
  assert.deepEqual(wantedGames(pageOf(playing(ended)), SAVED), SAVED);
  const reviewed = { ...ended, reviewId: 'review-1' };
  assert.deepEqual(wantedGames(pageOf(playing(reviewed)), SAVED), [
    { fen: INITIAL, color: 'black' },
    { fen: AFTER_E4, color: 'black' },
    { fen: AFTER_E4_E5, color: 'black' },
    ...SAVED,
  ]);
});

const whiteAsk: GamesAsk = { color: 'white', fens: [INITIAL] };
const blackAsk: GamesAsk = { color: 'black', fens: [NAJDORF] };

test('an event asks for the games the page wants, and the answer comes back as an event', () => {
  const next = stepAndAsk(inSetup(initialBoard), { kind: 'saved changed' }, SAVED);
  assert.deepEqual(next.effects, [
    { kind: 'ask games', ask: whiteAsk },
    { kind: 'ask games', ask: blackAsk },
  ]);
  // The next event asks for nothing while both requests are out.
  assert.deepEqual(stepAndAsk(next.page, { kind: 'saved changed' }, SAVED), {
    page: next.page,
    effects: [],
  });
  const answered = stepAndAsk(
    next.page,
    {
      kind: 'games answered',
      ask: whiteAsk,
      answer: { index: 'ready', positions: [{ fen: INITIAL, games: [] }] },
    },
    SAVED,
  );
  assert.deepEqual(answered, {
    page: {
      ...next.page,
      lookups: {
        index: 'ready',
        games: new Map([[lookupKey(INITIAL, 'white'), []]]),
        out: new Set([lookupKey(NAJDORF, 'black')]),
      },
    },
    effects: [],
  });
});

test('a lookup that failed is asked again on the next event, not on its failure', () => {
  const next = stepAndAsk(inSetup(initialBoard), { kind: 'saved changed' }, SAVED);
  const failed = stepAndAsk(next.page, { kind: 'games failed', ask: blackAsk }, SAVED);
  assert.deepEqual(failed.effects, []);
  const again = stepAndAsk(failed.page, { kind: 'link answered' }, SAVED);
  assert.deepEqual(again.effects, [{ kind: 'ask games', ask: blackAsk }]);
});

test('while the app does not answer, the page asks for no games', () => {
  const settings = { fen: INITIAL, ...picked };
  const lost = inSetup(initialBoard, { link: { kind: 'lost' } });
  const gone = pageOf(playing(e4e5), { link: { kind: 'gone', restart: settings } });
  for (const page of [lost, gone]) {
    assert.deepEqual(stepAndAsk(page, { kind: 'saved changed' }, SAVED), { page, effects: [] });
  }
  // Once the app answers again, the page asks.
  const back = stepAndAsk(lost, { kind: 'link answered' }, SAVED);
  assert.deepEqual(back.effects, [
    { kind: 'ask games', ask: whiteAsk },
    { kind: 'ask games', ask: blackAsk },
  ]);
});

test('Show all of the loaded saved position stays open through setup moves and closes on a load', () => {
  const open = step(inSetup(najdorfBoard), { kind: 'show all' }).page;
  assert.equal(showsAllGames(open.flow), true);
  assert.equal(showsAllGames(step(open, { kind: 'show all' }).page.flow), false);

  const move = step(open, { kind: 'board move', orig: 'b7', dest: 'b5' });
  // Show all opens and closes while the move is out, since it changes no request.
  assert.equal(showsAllGames(step(move.page, { kind: 'show all' }).page.flow), false);
  const moved = step(move.page, {
    kind: 'setup answered',
    request: asked(move),
    board: serverBoard(NAJDORF, []),
  });
  assert.equal(showsAllGames(moved.page.flow), true);

  const load = step(moved.page, { kind: 'load saved', entry: najdorf });
  assert.equal(showsAllGames(load.page.flow), true);
  const loaded = step(load.page, {
    kind: 'setup answered',
    request: asked(load),
    board: najdorfBoard.board,
  });
  assert.equal(showsAllGames(loaded.page.flow), false);
});

test('Show all in the review opens for the position on the board and closes on a new review', () => {
  const ended: PlayoutState = {
    ...e4e5,
    outcome: { result: '0-1', reason: 'ended by the player' },
    reviewId: 'review-1',
  };
  const open = step(pageOf(playing(ended, { view: 1 })), { kind: 'show all' }).page;
  assert.equal(showsAllGames(open.flow), true);
  const at2 = step(open, { kind: 'go to', view: 2 }).page;
  assert.equal(showsAllGames(at2.flow), false);
  assert.equal(showsAllGames(step(at2, { kind: 'go to', view: 1 }).page.flow), true);

  const retry = step(open, { kind: 'playout control', control: 'retry' });
  const answer = (reviewId: string) =>
    step(retry.page, {
      kind: 'playout answered',
      request: asked(retry),
      playout: { ...ended, reviewId },
    }).page;
  // The answer leaves the board on the last position, so the view goes back to 1 to look.
  const same = step(answer('review-1'), { kind: 'go to', view: 1 }).page;
  assert.equal(showsAllGames(same.flow), true);
  const fresh = step(answer('review-2'), { kind: 'go to', view: 1 }).page;
  assert.equal(showsAllGames(fresh.flow), false);
});
