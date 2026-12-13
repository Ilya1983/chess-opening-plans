import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clampView,
  isStep,
  navTarget,
  otherColor,
  playoutControls,
  playoutStatus,
  reviewHides,
  reviewNote,
  scoresheet,
  type ControlsInput,
  type StatusInput,
} from './playout-view.js';

const INITIAL = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const BLACK_TO_MOVE_6 = 'rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N1B3/PPP2PPP/R2QKB1R b KQkq - 1 6';

test('the view stays between the start and the latest position', () => {
  assert.equal(clampView(-1, 4), 0);
  assert.equal(clampView(2, 4), 2);
  assert.equal(clampView(9, 4), 4);
  assert.equal(clampView(0, 0), 0);
});

test('the scoresheet pairs moves under their numbers', () => {
  const rows = scoresheet(INITIAL, ['e4', 'e5', 'Nf3']);
  assert.deepEqual(rows, [
    { number: 1, white: { san: 'e4', view: 1 }, black: { san: 'e5', view: 2 } },
    { number: 2, white: { san: 'Nf3', view: 3 }, black: undefined },
  ]);
});

test('a start with Black to move leaves the first White cell empty', () => {
  const rows = scoresheet(BLACK_TO_MOVE_6, ['e5', 'Nde2']);
  assert.deepEqual(rows, [
    { number: 6, white: null, black: { san: 'e5', view: 1 } },
    { number: 7, white: { san: 'Nde2', view: 2 }, black: undefined },
  ]);
});

test('no moves give no rows', () => {
  assert.deepEqual(scoresheet(INITIAL, []), []);
});

const base: StatusInput = {
  outcome: null,
  playerColor: 'white',
  turn: 'white',
  waiting: false,
  view: 4,
  moveCount: 4,
  canMoveHere: true,
};

test('at the latest position the status follows the turn', () => {
  assert.equal(playoutStatus(base), 'Your move');
  assert.equal(playoutStatus({ ...base, waiting: true }), 'Maia is thinking…');
});

test('an earlier position warns that a move there discards the later moves', () => {
  assert.equal(
    playoutStatus({ ...base, view: 2 }),
    'Viewing an earlier position. A move here discards the later moves.',
  );
  assert.equal(
    playoutStatus({ ...base, view: 1, canMoveHere: false }),
    'Viewing an earlier position.',
  );
});

test('after the end the result stays in the status line while viewing', () => {
  const outcome = { result: '*', reason: 'ended by the player' };
  assert.equal(playoutStatus({ ...base, outcome, view: 1, canMoveHere: false }), 'Ended by you');
});

test('the other color', () => {
  assert.equal(otherColor('white'), 'black');
  assert.equal(otherColor('black'), 'white');
});

const ongoing: ControlsInput = {
  playout: {
    outcome: null,
    canTakeback: true,
    canReroll: true,
    moveCount: 4,
    canContinueHere: false,
    reviewFailed: false,
    reviewsOpen: true,
    positions: 5,
    longestReview: null,
  },
  busy: false,
  view: 4,
};

test('every control works in an ongoing play-out at its latest position', () => {
  assert.deepEqual(playoutControls(ongoing), {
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
});

test('no control works while a play-out is starting, so none acts on the previous one', () => {
  const none = {
    takeback: false,
    reroll: false,
    end: false,
    level: false,
    restart: false,
    backToSetup: false,
    continueHere: false,
    retry: false,
    requestReview: false,
  };
  assert.deepEqual(playoutControls({ ...ongoing, playout: null }), none);
  assert.deepEqual(playoutControls({ ...ongoing, busy: true }), none);
  const ended = {
    ...ongoing.playout!,
    outcome: { result: '*', reason: 'ended by the player' },
    canContinueHere: true,
    reviewFailed: true,
  };
  assert.deepEqual(playoutControls({ ...ongoing, playout: ended, busy: true }), none);
});

test('reroll works only at the latest position', () => {
  assert.equal(playoutControls({ ...ongoing, view: 2 }).reroll, false);
});

test('an ended play-out turns off End and the level, and turns on Request review', () => {
  const ended = { ...ongoing.playout!, outcome: { result: '1-0', reason: 'checkmate' } };
  assert.deepEqual(playoutControls({ ...ongoing, playout: ended }), {
    takeback: true,
    reroll: true,
    end: false,
    level: false,
    restart: true,
    backToSetup: true,
    continueHere: false,
    retry: false,
    requestReview: true,
  });
});

test('an ended play-out leaves Request review off while the server takes no reviews', () => {
  const ended = {
    ...ongoing.playout!,
    outcome: { result: '1-0', reason: 'checkmate' },
    reviewsOpen: false,
  };
  assert.equal(playoutControls({ ...ongoing, playout: ended }).requestReview, false);
});

test('an ended play-out longer than the longest review leaves Request review off', () => {
  const ended = { ...ongoing.playout!, outcome: { result: '1-0', reason: 'checkmate' } };
  const requestReview = (positions: number, longestReview: number | null) =>
    playoutControls({ ...ongoing, playout: { ...ended, positions, longestReview } }).requestReview;
  assert.equal(requestReview(151, 150), false);
  assert.equal(requestReview(150, 150), true);
  assert.equal(requestReview(151, null), true);
});

test('Continue from here works where the server allows it, and Retry after a failed review', () => {
  const ended = {
    ...ongoing.playout!,
    outcome: { result: '*', reason: 'ended by the player' },
    canContinueHere: true,
    reviewFailed: true,
  };
  const controls = playoutControls({ ...ongoing, playout: ended, view: 2 });
  assert.equal(controls.continueHere, true);
  assert.equal(controls.retry, true);
});

test('the step buttons go to the first, previous, next, and latest position', () => {
  assert.equal(navTarget('first', 2, 4), 0);
  assert.equal(navTarget('back', 2, 4), 1);
  assert.equal(navTarget('back', 0, 4), 0);
  assert.equal(navTarget('forward', 2, 4), 3);
  assert.equal(navTarget('forward', 4, 4), 4);
  assert.equal(navTarget('latest', 1, 4), 4);
});

test('only the four step names are steps', () => {
  for (const s of ['first', 'back', 'forward', 'latest']) assert.ok(isStep(s));
  for (const s of ['last', '', undefined]) assert.ok(!isStep(s));
});

test('a play-out in progress hides nothing but Request review', () => {
  for (const reroll of [false, true]) {
    assert.deepEqual(reviewHides({ ended: false, reviewShown: false, reroll, note: true }), {
      live: false,
      level: false,
      takeback: false,
      end: false,
      playRow: false,
      requestReview: true,
      reviewNote: true,
    });
  }
});

test('an ended play-out keeps its move list and offers Request review until a review shows', () => {
  assert.deepEqual(reviewHides({ ended: true, reviewShown: false, reroll: false, note: false }), {
    live: false,
    level: true,
    takeback: true,
    end: true,
    playRow: true,
    requestReview: false,
    reviewNote: true,
  });
});

test('an ended play-out shows the note beside Request review while it has one', () => {
  const hides = reviewHides({ ended: true, reviewShown: false, reroll: false, note: true });
  assert.equal(hides.requestReview, false);
  assert.equal(hides.reviewNote, false);
});

test('the review hides the level, the move list, and the play controls that are off', () => {
  assert.deepEqual(reviewHides({ ended: true, reviewShown: true, reroll: false, note: true }), {
    live: true,
    level: true,
    takeback: true,
    end: true,
    playRow: true,
    requestReview: true,
    reviewNote: true,
  });
});

test("Reroll stays after the end while it can reopen a play-out that Maia's move ended", () => {
  for (const reviewShown of [false, true]) {
    assert.deepEqual(reviewHides({ ended: true, reviewShown, reroll: true, note: false }), {
      live: reviewShown,
      level: true,
      takeback: true,
      end: true,
      playRow: false,
      requestReview: reviewShown,
      reviewNote: true,
    });
  }
});

const NOW = Date.UTC(2026, 11, 13, 12, 0, 0);
const offered = {
  reviews: 'open' as const,
  positions: 8,
  longestReview: 150,
  nextReviewAt: null,
};

test('a play-out the server takes a review of now has no note beside Request review', () => {
  assert.equal(reviewNote(offered, NOW), null);
  assert.equal(reviewNote({ ...offered, longestReview: null }, NOW), null);
});

test('the note says reviews are unavailable while the server takes none', () => {
  assert.deepEqual(reviewNote({ ...offered, reviews: 'unavailable', positions: 200 }, NOW), {
    text: 'Reviews are unavailable.',
    ticking: false,
  });
});

test("the note gives a play-out's length and the limit when it is too long to review", () => {
  assert.deepEqual(reviewNote({ ...offered, positions: 151 }, NOW), {
    text: 'This play-out has 151 positions. Reviews take at most 150.',
    ticking: false,
  });
  assert.equal(reviewNote({ ...offered, positions: 150 }, NOW), null);
});

test('the note counts down to the next review the visitor can request', () => {
  const wait = (ms: number) => reviewNote({ ...offered, nextReviewAt: NOW + ms }, NOW);
  assert.deepEqual(wait(105_000), { text: 'Next review in 1:45.', ticking: true });
  assert.deepEqual(wait(120_000), { text: 'Next review in 2:00.', ticking: true });
  assert.deepEqual(wait(1), { text: 'Next review in 0:01.', ticking: true });
  assert.equal(wait(0), null);
  assert.equal(wait(-5_000), null);
});
