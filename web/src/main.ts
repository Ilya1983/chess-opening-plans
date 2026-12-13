import { Chessground } from '@lichess-org/chessground';
import type { Api } from '@lichess-org/chessground/api';
import { dragNewPiece } from '@lichess-org/chessground/drag';
import type { Key, Piece, Role } from '@lichess-org/chessground/types';
import { ApiError, api, tabId, type PlayoutState } from './api.js';
import { destinations } from './legal.js';
import {
  CASTLING_LABELS,
  CASTLING_RIGHTS,
  editorFen,
  type CastlingRight,
  type EditorState,
} from './editor.js';
import { linkNotice } from './connection.js';
import {
  busy,
  checksLink,
  editorOf,
  initialPage,
  memoryOf,
  modeOf,
  playoutControlsOf,
  playoutOf,
  promotionOf,
  requestOut,
  savedControlsOf,
  setupControlsOf,
  askGames,
  setupOf,
  showsAllGames,
  stepAndAsk,
  takesTrayPieces,
  viewOf,
  type Effect,
  type Event,
  type Flow,
  type Page,
  type PlayoutCall,
  type PlayoutControl,
  type PlayoutFlow,
  type Request,
  type SetupBoard,
} from './flow.js';
import { evalGraph, viewAtX, type Graph } from './eval-graph.js';
import { figurineParts } from './notation.js';
import {
  isStep,
  navTarget,
  otherColor,
  playoutStatus,
  reviewHides,
  reviewNote,
  scoresheet,
  type Controls,
  type ReviewNote,
  type SheetCell,
  type Step,
} from './playout-view.js';
import {
  REVIEW_EVENTS,
  applyReviewEvent,
  betterArrow,
  isLastEvent,
  moveDetail,
  newReview,
  reviewBar,
  reviewSheet,
  reviewStatus,
  type LineMove,
  type MoveDetail,
  type ReviewCell,
  type ReviewState,
} from './review.js';
import {
  deletePosition,
  forgetDeleted,
  listed,
  markPlayed,
  rememberSettings,
  renamePosition,
  restoreStore,
  undoDelete,
  savePosition,
  setMuted,
  type SavedPosition,
  type SavedStore,
} from './saved.js';
import { pgnText } from './pgn.js';
import { entryCount, speedrunSection, type GameRow, type GamesAsk } from './speedrun.js';
import {
  reviewGamesCard,
  sheetMarks,
  type PlayoutGames,
  type ReviewGamesCard,
} from './speedrun-review.js';
import { framesBefore, type Frame, type Sound } from './sounds.js';
import { exportFile, importMessage, mergeImport, readImport } from './transfer.js';
import {
  LEVELS,
  OPPONENT_RATINGS,
  capitalized,
  defaultName,
  restoreMemory,
  saveFieldValue,
  closesSaveQuestion,
  setupStatus,
  type NameOffer,
} from './setup.js';
import type { Color } from './status.js';

const tab = tabId();
const MEMORY_KEY = 'pos-chess-setup';
const STORE_KEY = 'pos-chess-saved';

// The page's flow, the setup pickers, and the link to the app, which only `dispatch` changes. The
// server holds the play-out; the page holds the setup input.
let page: Page;
let remembered = ''; // the session memory as the tab last stored it
let pieceMoved: { orig: Key; dest: Key } | null = null; // set during a move on the board
let pickerDrawn = ''; // what the promotion picker was last drawn from
let pendingSave: SavedPosition | null = null; // waits for Overwrite or Cancel
let offered: NameOffer | null = null; // the name the Save field last offered, and what for
let listDrawn = ''; // what the saved positions list was last drawn from
let menuOpen: string | null = null; // the saved position whose small menu is open
let renaming: string | null = null; // the saved position whose name is being edited
// The review of the ended play-out, filled in by the server's events.
let reviewId: string | null = null;
let review: ReviewState | null = null;
let reviewSource: EventSource | null = null;
let speedrunDrawn = ''; // what the speedrun section was last drawn from
let reviewGamesDrawn = ''; // what the review's speedrun games were last drawn from

const el = <T extends HTMLElement>(selector: string): T => {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`The page has no ${selector} element.`);
  return found;
};
const all = <T extends HTMLElement>(selector: string): T[] =>
  Array.from(document.querySelectorAll<T>(selector));

const boardEl = el('[data-board]');
const statusEl = el('[data-status]');
const modeEl = el('[data-mode]');
const errorEl = el('[data-error]');
const promoEl = el('[data-promotion]');

const setupPanel = el('[data-setup-panel]');
const undoBtn = el<HTMLButtonElement>('[data-undo]');
const initialBtn = el<HTMLButtonElement>('[data-initial]');
const fenForm = el<HTMLFormElement>('[data-fen-form]');
const fenInput = el<HTMLInputElement>('[data-fen-input]');
const fenError = el('[data-fen-error]');
const fenControls = all<HTMLInputElement | HTMLButtonElement>(
  '[data-fen-form] input, [data-fen-form] button',
);
const colorInputs = all<HTMLInputElement>('[data-color]');
const levelSelect = el<HTMLSelectElement>('[data-level]');
const opponentSelect = el<HTMLSelectElement>('[data-opponent]');
const clearOpponentBtn = el<HTMLButtonElement>('[data-clear-opponent]');
const startBtn = el<HTMLButtonElement>('[data-start]');
const openEditorBtn = el<HTMLButtonElement>('[data-open-editor]');

const editorPanel = el('[data-editor-panel]');
const trayEl = el('[data-tray]');
const editorClearBtn = el<HTMLButtonElement>('[data-editor-clear]');
const editorInitialBtn = el<HTMLButtonElement>('[data-editor-initial]');
const editorTurnInputs = all<HTMLInputElement>('[data-editor-turn]');
const castlingEl = el('[data-editor-castling]');
const editorFenEl = el<HTMLInputElement>('[data-editor-fen]');
const editorError = el('[data-editor-error]');
const editorDoneBtn = el<HTMLButtonElement>('[data-editor-done]');
const editorCancelBtn = el<HTMLButtonElement>('[data-editor-cancel]');

const playoutPanel = el('[data-playout-panel]');
const playoutLevel = el<HTMLSelectElement>('[data-playout-level]');
const movesEl = el('[data-moves]');
const infoEl = el('[data-info]');
const takebackBtn = el<HTMLButtonElement>('[data-takeback]');
const rerollBtn = el<HTMLButtonElement>('[data-reroll]');
const endBtn = el<HTMLButtonElement>('[data-end]');
const restartBtn = el<HTMLButtonElement>('[data-restart]');
const restartOtherBtn = el<HTMLButtonElement>('[data-restart-other]');
const backBtn = el<HTMLButtonElement>('[data-back]');
const navEl = el('[data-nav]');
const navBtns = all<HTMLButtonElement>('[data-nav-to]');
const liveEl = el('[data-live]');
const playControlsEl = el('[data-play-controls]');
const reviewEl = el('[data-review]');
const reviewStatusEl = el('[data-review-status]');
const reviewBarEl = el('[data-review-bar]');
const reviewSheetEl = el('[data-review-sheet]');
const graphEl = el('[data-graph-wrap]');
const detailEl = el('[data-detail-body]');
const continueHint = el('[data-continue-hint]');
const reviewGamesEl = el('[data-review-games]');
const arrowToggle = el<HTMLInputElement>('[data-arrows]');
const continueBtn = el<HTMLButtonElement>('[data-continue]');
const retryBtn = el<HTMLButtonElement>('[data-retry]');
const requestReviewBtn = el<HTMLButtonElement>('[data-request-review]');
const reviewNoteEl = el('[data-review-note]');
const levelLabel = el('[data-level-label]');

const savedListEl = el('[data-saved-list]');
const savedEmptyEl = el('[data-saved-empty]');
const keepPanel = el('[data-keep-panel]');
const saveForm = el<HTMLFormElement>('[data-save-form]');
const saveName = el<HTMLInputElement>('[data-save-name]');
const saveBtn = el<HTMLButtonElement>('[data-save]');
const saveAsk = el('[data-save-ask]');
const saveAskText = el('[data-save-ask-text]');
const overwriteBtn = el<HTMLButtonElement>('[data-overwrite]');
const overwriteCancelBtn = el<HTMLButtonElement>('[data-overwrite-cancel]');
const saveMessage = el('[data-save-message]');
const undoNotice = el('[data-undo-notice]');
const undoText = el('[data-undo-text]');
const undoDeleteBtn = el<HTMLButtonElement>('[data-undo-delete]');
const undoOkBtn = el<HTMLButtonElement>('[data-undo-ok]');
const exportBtn = el<HTMLButtonElement>('[data-export]');
const importBtn = el<HTMLButtonElement>('[data-import]');
const importInput = el<HTMLInputElement>('[data-import-file]');
const transferMessage = el('[data-transfer-message]');
const copyFenBtn = el<HTMLButtonElement>('[data-copy-fen]');
const copyPgnBtn = el<HTMLButtonElement>('[data-copy-pgn]');
const muteBtn = el<HTMLButtonElement>('[data-mute]');
const connectionEl = el('[data-connection]');
const connectionText = el('[data-connection-text]');
const connectionRestartBtn = el<HTMLButtonElement>('[data-connection-restart]');
const speedrunEl = el('[data-speedrun]');
const speedrunHeading = el('[data-speedrun-heading]');
const speedrunText = el('[data-speedrun-text]');
const speedrunList = el('[data-speedrun-list]');
const speedrunMoreBtn = el<HTMLButtonElement>('[data-speedrun-more]');

levelSelect.innerHTML = LEVELS.map((l) => `<option value="${l}">${l}</option>`).join('');
playoutLevel.innerHTML = levelSelect.innerHTML;

const ROLES: readonly Role[] = ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn'];
trayEl.innerHTML = (['white', 'black'] as const)
  .flatMap((c) =>
    ROLES.map((r) => `<piece class="${c} ${r}" data-piece="${c} ${r}" title="${c} ${r}"></piece>`),
  )
  .join('');
castlingEl.innerHTML = CASTLING_RIGHTS.map(
  (r) => `<label><input type="checkbox" value="${r}" data-castle /> ${CASTLING_LABELS[r]}</label>`,
).join('');
const castleInputs = all<HTMLInputElement>('[data-castle]');
opponentSelect.innerHTML =
  '<option value="">Same as level</option>' +
  OPPONENT_RATINGS.map((r) => `<option value="${r}">${r}</option>`).join('');

const ANIMATION_MS = 250;

const cg: Api = Chessground(boardEl, {
  animation: { enabled: true, duration: ANIMATION_MS },
  highlight: { lastMove: true, check: true },
  movable: { free: false, showDests: true, events: { after: onBoardMove } },
  draggable: { showGhost: true },
  events: { change: onBoardChange, move: onPieceMove },
});

/**
 * Runs one event through the flow, which then asks for the speedrun games the page wants. When the
 * page changes, the board's editing settings follow the piece editor, the tab remembers the page,
 * and the page is drawn. The effects run after that, so a sound plays once the board shows its
 * move.
 */
function dispatch(event: Event): void {
  const before = page;
  const next = stepAndAsk(before, event, listed(readStore()));
  page = next.page;
  if (page !== before) {
    const editor = editorOf(page.flow);
    if ((editorOf(before.flow) === null) !== (editor === null)) setEditing(editor);
    persist(before);
    render();
  }
  for (const effect of next.effects) run(effect);
}

/**
 * Stores the session memory when it changed, and the setup pickers, which every tab and the next
 * start share, only when the player or the play-out changed them.
 */
function persist(before: Page): void {
  const memory = JSON.stringify(memoryOf(page));
  if (memory !== remembered) {
    sessionStorage.setItem(MEMORY_KEY, memory);
    remembered = memory;
  }
  if (page.picked === before.picked) return;
  const store = readStore();
  const next = rememberSettings(store, page.picked);
  if (JSON.stringify(next.settings) !== JSON.stringify(store.settings)) putStore(next);
}

function run(effect: Effect): void {
  switch (effect.kind) {
    case 'ask':
      void ask(effect.request);
      return;
    case 'sound':
      if (!muted()) play(effect.sound);
      return;
    case 'mark played':
      writeStore(markPlayed(readStore(), effect.name, now()));
      return;
    case 'cancel review':
      stopReview();
      return;
    case 'clear fen field':
      fenInput.value = '';
      return;
    case 'ask games':
      void askGamesOf(effect.ask);
      return;
  }
}

/** Asks the server for the speedrun games of the positions in `ask`, and dispatches its answer. */
async function askGamesOf(ask: GamesAsk): Promise<void> {
  let event: Event;
  try {
    event = { kind: 'games answered', ask, answer: await api.speedrunGames(ask.fens, ask.color) };
  } catch {
    // Without an answer the positions show no games, and the next event asks again.
    event = { kind: 'games failed', ask };
  }
  dispatch(event);
}

/** Sends a play-out request to the server. */
function callPlayout(call: PlayoutCall): Promise<PlayoutState> {
  switch (call.kind) {
    case 'start':
      return api.start(tab, call.settings);
    case 'move':
      return api.move(tab, call.uci, call.ply ?? undefined);
    case 'takeback':
      return api.takeback(tab);
    case 'reroll':
      return api.reroll(tab);
    case 'restart':
      return api.restart(tab, call.otherColor);
    case 'level':
      return api.level(tab, call.level);
    case 'end':
      return api.end(tab);
    case 'continue':
      return api.continueFrom(tab, call.ply);
    case 'retry':
      return api.retryReview(tab);
    case 'request review':
      return api.requestReview(tab);
  }
}

/**
 * Asks the server and dispatches its answer. The page stays asking the whole time, and the board
 * keeps what it shows. Maia's reply waits until the player's piece has finished sliding, and the
 * frames of a takeback, a reroll, or a restart show before the answer, so moves slide one after
 * the other. Maia adds no thinking pause beyond that.
 */
async function ask(request: Request): Promise<void> {
  const before = playoutOf(page.flow);
  const slid = sleep(ANIMATION_MS);
  let event: Event;
  try {
    switch (request.kind) {
      case 'setup': {
        const { baseFen, moves } = request.input;
        event = { kind: 'setup answered', request, board: await api.setup(baseFen, moves) };
        break;
      }
      case 'get':
        event = { kind: 'playout answered', request, playout: await api.get(tab) };
        break;
      case 'playout': {
        const next = await callPlayout(request.call);
        if (request.action === 'move') await slid;
        for (const frame of framesBefore(request.action, before, next)) await showFrame(frame);
        event = { kind: 'playout answered', request, playout: next };
        break;
      }
    }
  } catch (error) {
    event = { kind: 'failed', request, error };
  }
  // The review is not in the flow yet. It follows the answer the page takes.
  if (requestOut(page)?.id === request.id && event.kind === 'playout answered') {
    followReview(event.playout.reviewId);
  }
  dispatch(event);
}

// The saved positions list is shared by every tab, so each change starts from what is stored now.
const readStore = (): SavedStore => restoreStore(localStorage.getItem(STORE_KEY));

function putStore(store: SavedStore): void {
  localStorage.setItem(STORE_KEY, JSON.stringify(store));
}

/** Stores the saved store and draws it. The page may then want games for a new saved position. */
function writeStore(store: SavedStore): void {
  putStore(store);
  render();
  dispatch({ kind: 'saved changed' });
}

window.addEventListener('storage', (e) => {
  if (e.key !== STORE_KEY) return;
  render();
  dispatch({ kind: 'saved changed' });
});

const now = (): string => new Date().toISOString();

// The move sounds, bundled with the page (see web/static/sounds/README.txt).
const SOUNDS: Readonly<Record<Sound, HTMLAudioElement>> = {
  move: new Audio('sounds/move.wav'),
  capture: new Audio('sounds/capture.wav'),
};
/** The volume of both sounds, where the player's slider was when they chose the sounds. */
const SOUND_VOLUME = 0.6;
for (const audio of Object.values(SOUNDS)) audio.volume = SOUND_VOLUME;

const muted = (): boolean => readStore().settings.muted;

function play(sound: Sound): void {
  const audio = SOUNDS[sound];
  audio.currentTime = 0;
  // A browser that blocks the sound, such as before the first click on the page, stays silent.
  void audio.play().catch(() => undefined);
}

const toKeys = (uci: string | null): Key[] =>
  uci ? ([uci.slice(0, 2), uci.slice(2, 4)] as Key[]) : [];

/** Keeps the board as it is, with the player's move on it, and stops it taking moves. */
function freezeBoard(): void {
  cg.set({ movable: { dests: new Map() } });
  // chessground's config cannot clear the movable color, so change it on its state.
  delete cg.state.movable.color;
}

/** Draws the board for the mode. `movers` is the color that may move now, or none. */
function drawBoard(
  fen: string,
  turn: Color,
  lastMove: string | null,
  check: boolean,
  legalMoves: readonly string[],
  movers: Color | undefined,
): void {
  // A request out or the promotion picker keeps the board as it is, with the player's move on it.
  if (requestOut(page) !== null || promotionOf(page) !== null) {
    freezeBoard();
    return;
  }
  // Without the app, the board shows the last position it answered with and takes no moves.
  if (page.link.kind !== 'online') movers = undefined;
  cg.set({
    fen,
    orientation: playoutOf(page.flow)?.playerColor ?? page.picked.color,
    turnColor: turn,
    lastMove: toKeys(lastMove),
    check,
    movable: { dests: movers ? destinations(legalMoves) : new Map() },
  });
  if (movers) cg.state.movable.color = movers;
  else delete cg.state.movable.color;
}

function render(): void {
  muteBtn.textContent = muted() ? 'Sound off' : 'Sound on';
  const notice = linkNotice(page.link);
  connectionEl.hidden = notice === null;
  connectionText.textContent = notice?.text ?? '';
  connectionRestartBtn.hidden = !notice?.offerRestart;
  connectionRestartBtn.disabled = requestOut(page) !== null;
  const mode = modeOf(page.flow);
  const playout = playoutOf(page.flow);
  navEl.hidden = !playout;
  setupPanel.hidden = mode !== 'setup';
  editorPanel.hidden = mode !== 'editor';
  playoutPanel.hidden = mode !== 'playout';
  // The review layout: a smaller board over the evaluation graph, and a panel that fits the window.
  const reviewShown = !!playout && !!review;
  document.body.classList.toggle('reviewing', reviewShown);
  graphEl.hidden = !reviewShown;
  const view = viewOf(page.flow);
  const arrow = reviewShown && review ? betterArrow(review, view, arrowToggle.checked) : null;
  cg.setAutoShapes(
    arrow ? [{ orig: arrow.orig as Key, dest: arrow.dest as Key, brush: 'green' }] : [],
  );
  const error = page.error;
  errorEl.textContent = error?.where === 'page' ? error.text : '';
  fenError.textContent = error?.where === 'fen' ? error.text : '';
  editorError.textContent = error?.where === 'editor' ? error.text : '';
  const flow = page.flow;
  switch (flow.kind) {
    case 'loading':
      switch (flow.memory.mode) {
        case 'playout':
          renderPlayout(null, reviewShown);
          break;
        case 'setup':
        case 'editor':
          renderSetup(flow.setup);
          break;
      }
      break;
    case 'setup':
      renderSetup(flow.setup);
      break;
    case 'editor':
      renderEditor(flow.editor);
      break;
    case 'starting':
      renderPlayout(null, reviewShown);
      break;
    case 'playout':
      renderPlayout(flow, reviewShown);
      break;
  }
  renderPromotion();
  renderSaved();
  renderSpeedrun();
}

/** The promotion picker over the board, while a promotion waits for its piece. */
function renderPromotion(): void {
  const p = promotionOf(page);
  const drawn = JSON.stringify(p);
  if (drawn === pickerDrawn) return;
  pickerDrawn = drawn;
  promoEl.hidden = p === null;
  if (!p) return;
  const side = sideToMove(p.fen);
  promoEl.innerHTML = p.roles
    .map(
      (r) =>
        `<button type="button" data-role="${r}" title="${r}"><piece class="${side} ${r}"></piece></button>`,
    )
    .join('');
  promoEl.dataset['file'] = p.dest[0];
}

promoEl.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-role]');
  const role = btn?.dataset['role'];
  dispatch(
    role === 'queen' || role === 'rook' || role === 'bishop' || role === 'knight'
      ? { kind: 'promotion picked', role }
      : { kind: 'promotion cancelled' },
  );
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') dispatch({ kind: 'promotion cancelled' });
});

/** The saved positions list and the "This start position" row. */
function renderSaved(): void {
  const controls = savedControlsOf(page);
  keepPanel.hidden = !controls.row;
  saveBtn.disabled = !controls.save;
  copyFenBtn.disabled = !controls.save;
  copyPgnBtn.disabled = !controls.save;
  copyPgnBtn.hidden = !controls.pgnShown;
  saveAsk.hidden = pendingSave === null;
  overwriteBtn.disabled = !controls.save;
  // The Save field offers a name for each new start position and color; what the player typed
  // stays through a color change.
  const s = setupOf(page.flow);
  const savedName = s?.savedName ?? null;
  const loaded =
    savedName === null
      ? null
      : {
          name: savedName,
          color: readStore().positions.find((p) => p.name === savedName)?.color ?? null,
        };
  const color = page.picked.color;
  const offer = s && {
    input: JSON.stringify([s.baseFen, s.moves, s.savedName]),
    name: defaultName(s.baseFen, s.board.sans, loaded, color),
    color,
  };
  if (
    offer &&
    (offer.input !== offered?.input || offer.name !== offered.name || offer.color !== offered.color)
  ) {
    saveName.value = saveFieldValue(saveName.value, offered, offer);
    if (closesSaveQuestion(offered, offer)) {
      pendingSave = null;
      saveAsk.hidden = true;
      saveMessage.textContent = '';
    }
    offered = offer;
  }

  const store = readStore();
  undoNotice.hidden = store.deleted === null;
  undoText.textContent = store.deleted ? `Deleted "${store.deleted.name}".` : '';

  const entries = listed(store);
  savedEmptyEl.hidden = entries.length > 0;
  const counts = entries.map((p) => entryCount(page.lookups, p));
  const drawn = JSON.stringify([entries, counts, controls.list, menuOpen, renaming]);
  if (drawn === listDrawn) return;
  listDrawn = drawn;
  savedListEl.replaceChildren(...entries.map((p) => entryItem(p, controls.list)));
  savedListEl.querySelector<HTMLInputElement>('[data-rename-input]')?.select();
}

/** An element with a class, data attributes, and text or children. */
function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  data: readonly string[],
  content: string | readonly Node[] = [],
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  for (const d of data) e.setAttribute(`data-${d}`, '');
  if (typeof content === 'string') e.textContent = content;
  else e.append(...content);
  return e;
}

function button(label: string, data: string, enabled: boolean): HTMLButtonElement {
  const b = make('button', '', [data], label);
  b.type = 'button';
  b.disabled = !enabled;
  return b;
}

/** One saved position in the list: its name and color, Play, and its small menu. */
function entryItem(p: SavedPosition, enabled: boolean): HTMLLIElement {
  const li = make('li', 'entry', ['entry']);
  li.dataset['name'] = p.name;
  if (renaming === p.name) {
    const input = make('input', 'grow', ['rename-input']);
    input.value = p.name;
    input.setAttribute('aria-label', `New name for ${p.name}`);
    const form = make('form', 'row rename', ['rename-form'], [input]);
    li.append(form, make('div', 'error', ['rename-error']));
    return li;
  }
  const load = make(
    'button',
    'entry-load',
    ['load'],
    [make('span', 'entry-name', ['entry-name'], p.name), entrySub(p)],
  );
  load.type = 'button';
  load.disabled = !enabled;
  load.title = 'Load into setup';
  const menu = button('⋯', 'menu', enabled);
  menu.setAttribute('aria-label', `Menu for ${p.name}`);
  menu.setAttribute('aria-expanded', String(menuOpen === p.name));
  li.append(load, button('Play', 'play', enabled), menu);
  if (menuOpen === p.name) {
    li.append(
      make(
        'div',
        'entry-menu',
        [],
        [button('Rename', 'rename', enabled), button('Delete', 'delete', enabled)],
      ),
    );
  }
  return li;
}

/** The entry's color, and beside it the count of its speedrun games when it has any. */
function entrySub(p: SavedPosition): HTMLSpanElement {
  const count = entryCount(page.lookups, p);
  const color = make('span', 'muted', [], capitalized(p.color));
  return make(
    'span',
    'entry-sub',
    [],
    count ? [color, make('span', 'gcount', ['games'], count)] : [color],
  );
}

/** The speedrun games of the saved position loaded into setup, under "This start position". */
function renderSpeedrun(): void {
  const s = setupOf(page.flow);
  const savedName = s?.savedName ?? null;
  const entry =
    savedName === null ? undefined : readStore().positions.find((p) => p.name === savedName);
  const section = speedrunSection({
    mode: modeOf(page.flow),
    loaded: entry ?? null,
    setupFen: s?.board.fen ?? null,
    lookups: page.lookups,
    showAll: showsAllGames(page.flow),
  });
  // Drawn again only when it changes, so an open list keeps where it was scrolled to.
  const drawn = JSON.stringify(section);
  if (drawn === speedrunDrawn) return;
  speedrunDrawn = drawn;
  speedrunEl.hidden = section.kind === 'hidden';
  switch (section.kind) {
    case 'hidden':
      return;
    case 'note':
      speedrunHeading.textContent = section.heading;
      speedrunText.textContent = section.text;
      speedrunList.replaceChildren();
      speedrunList.classList.remove('tall');
      speedrunMoreBtn.hidden = true;
      return;
    case 'games':
      speedrunHeading.textContent = section.heading;
      speedrunText.textContent = section.intro;
      speedrunList.replaceChildren(...section.rows.map(gameRowEl));
      speedrunList.classList.toggle('tall', section.scrolls);
      speedrunMoreBtn.hidden = section.more === null;
      speedrunMoreBtn.textContent = section.more ?? '';
      return;
  }
}

/** One game: the result chip, episode, opponent's rating, date, and the link to its start. */
function gameRowEl(row: GameRow): HTMLDivElement {
  const parts: Node[] = [];
  if (row.result) {
    const chip = make('span', `res res-${row.result.kind}`, [], row.result.text);
    chip.title = row.result.title;
    parts.push(chip);
  }
  if (row.episode) parts.push(make('span', '', [], row.episode));
  if (row.opponentRating) parts.push(make('span', 'muted', [], row.opponentRating));
  parts.push(make('span', 'muted', [], row.date));
  // A new tab, so the app keeps its state.
  const link = make('a', 'yt', [], row.start);
  link.href = row.link;
  link.target = '_blank';
  link.rel = 'noopener';
  parts.push(make('span', 'end', [], [link]));
  return make('div', 'game-row', ['speedrun-game'], parts);
}

speedrunMoreBtn.addEventListener('click', () => dispatch({ kind: 'show all' }));

function renderSetup(s: SetupBoard | null): void {
  const { color, level, opponentRating } = page.picked;
  modeEl.textContent = 'Setup';
  for (const input of colorInputs) input.checked = input.value === color;
  levelSelect.value = String(level);
  opponentSelect.value = opponentRating === null ? '' : String(opponentRating);
  clearOpponentBtn.hidden = opponentRating === null;
  const controls = setupControlsOf(page);
  undoBtn.disabled = !controls.undo;
  for (const c of [...fenControls, initialBtn]) c.disabled = !controls.position;
  openEditorBtn.disabled = !controls.editor;
  for (const c of [...colorInputs, levelSelect, opponentSelect, clearOpponentBtn]) {
    c.disabled = !controls.settings;
  }
  startBtn.disabled = !controls.start;
  if (!s) {
    statusEl.textContent = '';
    return;
  }
  const b = s.board;
  // Both sides move in setup, so whoever is to move may move; the board keeps its orientation.
  const movers = b.gameOver ? undefined : b.turn;
  drawBoard(b.fen, b.turn, b.lastMove, b.check, b.legalMoves, movers);
  statusEl.textContent = setupStatus(b.turn, b.check, b.gameOver);
}

const sideToMove = (fen: string): Color => (fen.split(' ')[1] === 'b' ? 'black' : 'white');

function renderEditor(editor: EditorState): void {
  modeEl.textContent = 'Piece editor';
  statusEl.textContent = '';
  for (const input of editorTurnInputs) input.checked = input.value === editor.turn;
  for (const input of castleInputs) {
    input.checked = editor.castling.includes(input.value as CastlingRight);
  }
  editorFenEl.value = editorFen(editor);
  const off = busy(page);
  for (const c of [
    editorClearBtn,
    editorInitialBtn,
    editorDoneBtn,
    editorCancelBtn,
    ...editorTurnInputs,
    ...castleInputs,
  ]) {
    c.disabled = off;
  }
  // While busy, the board takes no drag, since chessground moves pieces only for its movable color.
  if (off) delete cg.state.movable.color;
  else cg.state.movable.color = 'both';
  // chessground may show a castling rook or an en passant capture the editor's board does not have.
  if (cg.getFen() !== editor.board) cg.set({ fen: editor.board });
}

/** Puts the board into free placement for the editor's position, or back to legal moves only. */
function setEditing(editor: EditorState | null): void {
  if (editor) {
    cg.set({
      fen: editor.board,
      orientation: page.picked.color,
      lastMove: [],
      check: false,
      movable: { free: true, color: 'both', dests: new Map(), showDests: false },
      draggable: { deleteOnDropOff: true },
      autoCastle: false,
    });
  } else {
    cg.set({
      movable: { free: false, showDests: true },
      draggable: { deleteOnDropOff: false },
      autoCastle: true,
    });
  }
}

/**
 * chessground takes an en passant pawn on any diagonal pawn move, free ones included. For a move it
 * calls this first, then onBoardChange, then onBoardMove. The piece move goes with the change, so
 * the editor works out the board after it from its own board.
 */
function onPieceMove(orig: Key, dest: Key): void {
  pieceMoved = { orig, dest };
}

function onBoardChange(): void {
  const moved = pieceMoved;
  pieceMoved = null;
  dispatch({ kind: 'board changed', board: cg.getFen(), moved });
}

function onBoardMove(orig: Key, dest: Key): void {
  dispatch({ kind: 'board move', orig, dest });
}

/** What the play-out panel says while it has no play-out to show. */
function playoutWait(flow: Flow): string {
  switch (flow.kind) {
    case 'loading':
      return 'Loading the play-out…';
    case 'starting':
      return 'Starting the play-out…';
    case 'setup':
    case 'editor':
    case 'playout':
      return '';
  }
}

/**
 * The play-out panel for the play-out `f`, or for none while Start or a reload's request for the
 * play-out is out. `reviewShown`: the review of an ended play-out is on screen.
 */
function renderPlayout(f: PlayoutFlow | null, reviewShown: boolean): void {
  const playout = f?.playout ?? null;
  const view = f?.view ?? 0;
  const controls = playoutControlsOf(page, review?.status === 'failed');
  takebackBtn.disabled = !controls.takeback;
  rerollBtn.disabled = !controls.reroll;
  endBtn.disabled = !controls.end;
  playoutLevel.disabled = !controls.level;
  restartBtn.disabled = !controls.restart;
  restartOtherBtn.disabled = !controls.restart;
  backBtn.disabled = !controls.backToSetup;
  continueBtn.disabled = !controls.continueHere;
  retryBtn.disabled = !controls.retry;
  const note = renderReviewNote(playout, controls, reviewShown);
  const hides = reviewHides({
    ended: !!f?.playout.outcome,
    reviewShown,
    reroll: controls.reroll,
    note: note !== null,
  });
  liveEl.hidden = hides.live;
  levelLabel.hidden = hides.level;
  requestReviewBtn.hidden = hides.requestReview;
  takebackBtn.hidden = hides.takeback;
  endBtn.hidden = hides.end;
  playControlsEl.hidden = hides.playRow;
  if (!playout) {
    // The server has not answered Start, or a reload's request for the play-out, yet. The panel
    // shows nothing of the previous play-out.
    freezeBoard();
    cg.set({ orientation: page.picked.color });
    playoutLevel.value = String(page.picked.level);
    modeEl.textContent = 'Play-out';
    statusEl.textContent = playoutWait(page.flow);
    infoEl.textContent = '';
    movesEl.innerHTML = '';
    reviewEl.hidden = true;
    return;
  }
  const s = playout;
  const latest = s.moves.length;
  const pos = s.positions[view];
  if (!pos) return;
  const turn = sideToMove(pos.fen);
  const canMoveHere = pos.legalMoves.length > 0;
  const lastMove = view > 0 ? (s.moves[view - 1]?.uci ?? null) : null;
  const movers = canMoveHere ? s.playerColor : undefined;
  drawBoard(pos.fen, turn, lastMove, pos.check, pos.legalMoves, movers);
  modeEl.textContent = s.outcome ? 'Play-out ended' : 'Play-out';
  statusEl.textContent = playoutStatus({
    outcome: s.outcome,
    playerColor: s.playerColor,
    turn,
    // A check of the play-out after a lost connection is no move of Maia's to wait for.
    waiting: requestOut(page)?.kind === 'playout',
    view,
    moveCount: latest,
    canMoveHere,
  });
  playoutLevel.value = String(s.level);
  const opponent = s.opponentRatingOverride === null ? 'same as level' : String(s.opponentRating);
  infoEl.textContent = `You: ${s.playerColor} · Opponent rating ${opponent}`;
  restartOtherBtn.textContent =
    otherColor(s.playerColor) === 'white' ? 'Restart as White' : 'Restart as Black';
  for (const b of navBtns) {
    const to = b.dataset['navTo'];
    b.disabled = busy(page) || !isStep(to) || navTarget(to, view, latest) === view;
  }
  renderMoves(s, view);
  renderReview(s, view);
}

// The next draw of a note that counts down, while one is due.
let noteTick: ReturnType<typeof setTimeout> | null = null;

/**
 * Request review and the note beside it, which says why the button does not work now. A note that
 * counts down to the next review is drawn again every second on its own, without the rest of the
 * page, so the move list is not rebuilt under the player's clicks.
 */
function renderReviewNote(
  p: PlayoutState | null,
  controls: Controls,
  reviewShown: boolean,
): ReviewNote | null {
  const note = p?.outcome
    ? reviewNote(
        {
          reviews: p.reviews,
          positions: p.positions.length,
          longestReview: p.longestReview,
          nextReviewAt: p.nextReviewAt,
        },
        Date.now(),
      )
    : null;
  requestReviewBtn.disabled = !controls.requestReview || note !== null;
  reviewNoteEl.textContent = note?.text ?? '';
  reviewNoteEl.hidden = reviewHides({
    ended: !!p?.outcome,
    reviewShown,
    reroll: controls.reroll,
    note: note !== null,
  }).reviewNote;
  if (note?.ticking && noteTick === null) {
    noteTick = setTimeout(() => {
      noteTick = null;
      const playout = playoutOf(page.flow);
      const controls = playoutControlsOf(page, review?.status === 'failed');
      renderReviewNote(playout, controls, !!playout && !!review);
    }, 1000);
  }
  return note;
}

const GRAPH_HEIGHT = 150;

/** The review in the play-out panel: the progress line and bar, then the annotated scoresheet. */
function renderReview(s: PlayoutState, view: number): void {
  reviewEl.hidden = review === null;
  if (!review) return;
  graphEl.innerHTML = graphSvg(
    evalGraph({
      width: boardEl.offsetWidth,
      height: GRAPH_HEIGHT,
      review,
      positions: s.positions.length,
      whiteFirst: sideToMove(s.startFen) === 'white',
      view,
    }),
    boardEl.offsetWidth,
  );
  reviewStatusEl.textContent = reviewStatus(review);
  const bar = reviewBar(review);
  reviewBarEl.hidden = bar === null;
  reviewBarEl.style.setProperty('--done', String(bar ?? 0));
  retryBtn.hidden = review.status !== 'failed';
  // The speedrun games of every position, whether or not the review has finished.
  const games: PlayoutGames = {
    fens: s.positions.map((p) => p.fen),
    sans: s.moves.map((m) => m.san),
    color: s.playerColor,
    lookups: page.lookups,
  };
  const marks = sheetMarks(games);
  const count = (c: ReviewCell | null | undefined) => (c ? marks.counts[c.view] : null) ?? null;
  const rows = reviewSheet(s.startFen, s.moves, review).map(
    (r, i) =>
      `<tr><td class="no">${r.number}.</td>` +
      `${sheetCell(r.white, count(r.white), view)}${sheetCell(r.black, count(r.black), view)}</tr>` +
      (i === marks.endRow
        ? '<tr><td></td><td colspan="2" class="games-end" data-games-end>' +
          'Speedrun games end here</td></tr>'
        : ''),
  );
  reviewSheetEl.innerHTML = `<table>${rows.join('')}</table>`;
  reviewSheetEl.querySelector('.cur')?.scrollIntoView({ block: 'nearest' });
  detailEl.innerHTML = detailHtml(moveDetail(s.startFen, s.moves, review, view));
  renderReviewGames(reviewGamesCard(games, view, showsAllGames(page.flow)));
  // Continue from here is the primary button where the server allows it, and greyed out elsewhere.
  const canContinue = s.positions[view]?.canContinue ?? false;
  continueBtn.classList.toggle('primary', canContinue);
  continueHint.hidden = canContinue;
}

/** The speedrun games in the detail card for the position on the board. */
function renderReviewGames(card: ReviewGamesCard): void {
  // Drawn again only when it changes, so an open list keeps where it was scrolled to.
  const drawn = JSON.stringify(card);
  if (drawn === reviewGamesDrawn) return;
  reviewGamesDrawn = drawn;
  reviewGamesEl.hidden = card.kind === 'hidden';
  switch (card.kind) {
    case 'hidden':
      reviewGamesEl.replaceChildren();
      return;
    case 'note': {
      const heading = make('h4', '', []);
      heading.innerHTML = `Speedrun games ${positionHtml(card.at)}`;
      const parts: Node[] = [heading, make('p', 'muted small', [], card.text)];
      if (card.left) {
        const left = make('p', 'small', []);
        left.innerHTML = `The last speedrun game left the play-out ${positionHtml(card.left.at)}. `;
        const goThere = make('button', 'linkish', ['go-there'], 'Go there');
        goThere.type = 'button';
        goThere.dataset['view'] = String(card.left.view);
        left.append(goThere);
        parts.push(left);
      }
      reviewGamesEl.replaceChildren(...parts);
      return;
    }
    case 'games': {
      const heading = make('h4', '', []);
      heading.innerHTML = `Speedrun games ${positionHtml(card.at)} · ${card.count}`;
      const list = make(
        'div',
        `review-games-list${card.scrolls ? ' tall' : ''}`,
        [],
        [...card.rows.map(gameRowEl)],
      );
      const parts: Node[] = [heading, list];
      if (card.more) {
        const more = make('button', 'linkish', ['review-games-more'], card.more);
        more.type = 'button';
        parts.push(more);
      }
      reviewGamesEl.replaceChildren(...parts);
      return;
    }
  }
}

/** "after 10… ♘bd7", or "at the start position". */
function positionHtml(at: LineMove | null): string {
  return at ? `after ${lineHtml([at])}` : 'at the start position';
}

reviewGamesEl.addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  if (target.closest('[data-review-games-more]')) {
    dispatch({ kind: 'show all' });
    return;
  }
  const goThere = target.closest<HTMLElement>('[data-go-there]');
  if (goThere) dispatch({ kind: 'go to', view: Number(goThere.dataset['view']) });
});

/** The evaluation graph: gaps and shaded bands where positions wait, dots on labeled moves. */
function graphSvg(g: Graph, width: number): string {
  const h = GRAPH_HEIGHT;
  const n = (v: number) => v.toFixed(1);
  const bands = g.pending
    .map((b) => `<rect x="${n(b.x)}" y="0" width="${n(b.width)}" height="${h}" fill="#ffffff08"/>`)
    .join('');
  const path = g.segments
    .map((run) => run.map((p, i) => `${i ? 'L' : 'M'}${n(p.x)},${n(p.y)}`).join(' '))
    .join(' ');
  const dots = g.dots
    .map(
      (d) =>
        `<circle data-dot cx="${n(d.x)}" cy="${n(d.y)}" r="5" fill="var(--${d.label})" ` +
        `stroke="#1a2d25" stroke-width="1.5"/>`,
    )
    .join('');
  return (
    `<svg class="graph" data-graph width="${width}" height="${h}" viewBox="0 0 ${width} ${h}">` +
    `<rect width="${width}" height="${h}" fill="var(--baize)" rx="4"/>${bands}` +
    `<line x1="0" x2="${width}" y1="${g.center}" y2="${g.center}" stroke="var(--line)"/>` +
    `<line data-marker x1="${n(g.marker)}" x2="${n(g.marker)}" y1="0" y2="${h}" ` +
    `stroke="var(--brass)" stroke-width="2"/>` +
    `<path d="${path}" fill="none" stroke="var(--paper)" stroke-width="2"/>${dots}</svg>`
  );
}

/** The detail card's text for the selected move: its verdict, evaluations, and the better line. */
function detailHtml(d: MoveDetail): string {
  switch (d.kind) {
    case 'start':
      return `<span class="muted">Start position · ${d.eval}</span>`;
    case 'pending':
      return `<b class="detail-move">${lineHtml([d.move])}</b> <span class="muted">being reviewed…</span>`;
    case 'reviewed': {
      const glyph = d.label ? `<span class="l-${d.label}">${d.glyph}</span>` : '';
      const tag = d.label ? ` <span class="tag bg-${d.label}">${d.verdict}</span>` : '';
      let html =
        `<div><b class="detail-move">${lineHtml([d.move])}${glyph}</b>${tag} ` +
        `<span class="muted">${d.who}</span></div>` +
        `<div class="muted small">Eval ${d.before} → <b class="paper">${d.after}</b> · ` +
        `Maia ${d.level}: ${d.probability} play this</div>`;
      if (d.better) {
        html +=
          `<div class="better">Better: <b>${sanHtml(d.better.san)}</b> ` +
          `<span class="muted small">(Maia ${d.better.probability})</span></div>` +
          `<div class="muted small" data-better-line>${lineHtml(d.better.line)}</div>`;
      }
      return html;
    }
  }
}

/** A numbered line of moves in figurine notation. */
function lineHtml(line: readonly LineMove[]): string {
  return line.map((m) => `${m.number ? `${m.number} ` : ''}${sanHtml(m.san)}`).join(' ');
}

/**
 * A scoresheet cell: the move with its glyph, and beside it the evaluation, Maia's percentage, and
 * `games`, the count of speedrun games after the move, when there are any.
 */
function sheetCell(c: ReviewCell | null | undefined, games: string | null, view: number): string {
  if (c === undefined) return '<td></td>';
  if (c === null) return '<td class="muted dots">…</td>';
  const classes = `cell${c.view === view ? ' cur' : ''}${c.mine ? ' mine' : ''}`;
  const glyph = c.label ? `<span class="l-${c.label}">${c.glyph}</span>` : '';
  return (
    `<td><div class="${classes}" data-view="${c.view}">` +
    `<span class="san">${sanHtml(c.san)}${glyph}</span>` +
    `<span class="meta">${c.eval}<br /><span class="muted">${c.probability}</span>` +
    (games ? `<br /><span class="gm" data-games-count>${games}</span>` : '') +
    `</span>` +
    `</div></td>`
  );
}

/**
 * Stops the play-out's review as the page leaves the play-out for setup. The server keeps the
 * play-out, so the page tells it to stop the review, and stops following the review's events.
 */
function stopReview(): void {
  if (reviewId) {
    void api
      .cancelReview(tab)
      .catch((error: unknown) => dispatch({ kind: 'cancel failed', error }));
  }
  followReview(null);
}

/** Follows the review the server named for the play-out: a new one opens its event stream. */
function followReview(id: string | null): void {
  if (id === reviewId) return;
  reviewSource?.close();
  reviewSource = null;
  reviewId = id;
  review = id ? newReview() : null;
  if (!id) return;
  const source = new EventSource(api.reviewEventsUrl(tab));
  reviewSource = source;
  for (const type of REVIEW_EVENTS) {
    source.addEventListener(type, (e) => {
      if (source !== reviewSource || !review) return;
      review = applyReviewEvent(review, type, JSON.parse((e as MessageEvent<string>).data));
      // The server ends the stream after these; without the close the browser would reconnect.
      if (isLastEvent(type)) {
        source.close();
        reviewSource = null;
      }
      render();
    });
  }
}

function renderMoves(s: PlayoutState, view: number): void {
  const cell = (c: SheetCell | null | undefined): string => {
    if (c === undefined) return '<td></td>';
    if (c === null) return '<td class="muted">…</td>';
    const cur = c.view === view ? ' cur' : '';
    return `<td><span class="mv${cur}" data-view="${c.view}">${sanHtml(c.san)}</span></td>`;
  };
  const sans = s.moves.map((m) => m.san);
  const rows = scoresheet(s.startFen, sans).map(
    (r) => `<tr><td class="no">${r.number}.</td>${cell(r.white)}${cell(r.black)}</tr>`,
  );
  movesEl.innerHTML = rows.length
    ? `<table>${rows.join('')}</table>`
    : '<p class="muted">No moves yet</p>';
  movesEl.querySelector('.cur')?.scrollIntoView({ block: 'nearest' });
}

function sanHtml(san: string): string {
  return figurineParts(san)
    .map((p) => (p.figurine ? `<span class="fig">${p.text}</span>` : p.text))
    .join('');
}

/** Shows a position while a request is out, so that moves slide one at a time. */
async function showFrame(frame: Frame): Promise<void> {
  cg.set({
    fen: frame.fen,
    orientation: frame.orientation,
    turnColor: sideToMove(frame.fen),
    lastMove: toKeys(frame.lastMove),
    check: frame.check,
    movable: { dests: new Map() },
  });
  await sleep(ANIMATION_MS);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

undoBtn.addEventListener('click', () => dispatch({ kind: 'undo' }));
initialBtn.addEventListener('click', () => dispatch({ kind: 'initial position' }));

fenForm.addEventListener('submit', (e) => {
  e.preventDefault();
  dispatch({ kind: 'load fen', fen: fenInput.value });
});

for (const input of colorInputs) {
  input.addEventListener('change', () => {
    dispatch({ kind: 'play as', color: input.value === 'black' ? 'black' : 'white' });
  });
}
levelSelect.addEventListener('change', () => {
  dispatch({ kind: 'level', level: Number(levelSelect.value) });
});
opponentSelect.addEventListener('change', () => {
  const rating = opponentSelect.value === '' ? null : Number(opponentSelect.value);
  dispatch({ kind: 'opponent rating', rating });
});
clearOpponentBtn.addEventListener('click', () => {
  dispatch({ kind: 'opponent rating', rating: null });
});

startBtn.addEventListener('click', () => dispatch({ kind: 'start' }));

savedListEl.addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  const name = target.closest<HTMLElement>('[data-entry]')?.dataset['name'];
  const entry = readStore().positions.find((p) => p.name === name);
  if (!entry || !target.closest('button')) return;
  const clicked = (data: string): boolean => target.closest(`[data-${data}]`) !== null;
  const wasOpen = menuOpen;
  menuOpen = null;
  if (clicked('play')) {
    dispatch({ kind: 'play saved', entry });
  } else if (clicked('load')) {
    dispatch({ kind: 'load saved', entry });
  } else if (clicked('menu')) {
    menuOpen = wasOpen === entry.name ? null : entry.name;
  } else if (clicked('rename')) {
    renaming = entry.name;
  } else if (clicked('delete')) {
    writeStore(deletePosition(readStore(), entry.name));
  }
  render();
});

savedListEl.addEventListener('submit', (e) => {
  e.preventDefault();
  const input = savedListEl.querySelector<HTMLInputElement>('[data-rename-input]');
  const errorLine = savedListEl.querySelector('[data-rename-error]');
  if (!input || !errorLine || renaming === null) return;
  const result = renamePosition(readStore(), renaming, input.value);
  switch (result.kind) {
    case 'renamed': {
      const from = renaming;
      renaming = null;
      // The store first, so the page draws the new name once, with the setup board following it.
      putStore(result.store);
      dispatch({ kind: 'renamed', from, to: input.value.trim() });
      render();
      return;
    }
    case 'taken':
      errorLine.textContent = `"${input.value.trim()}" is the name of another saved position.`;
      return;
    case 'no-name':
      errorLine.textContent = 'Give the position a name.';
      return;
  }
});

// On the document: opening a menu redraws the list, so the menu button that had focus is gone.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || (renaming === null && menuOpen === null)) return;
  renaming = null;
  menuOpen = null;
  render();
});

undoDeleteBtn.addEventListener('click', () => writeStore(undoDelete(readStore())));
undoOkBtn.addEventListener('click', () => writeStore(forgetDeleted(readStore())));

exportBtn.addEventListener('click', () => {
  const file = exportFile(readStore(), new Date());
  const url = URL.createObjectURL(new Blob([file.text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
  transferMessage.textContent = `Exported ${file.name}.`;
});

/** The server's FEN check for Import: the FEN as the server writes it, or null if refused. */
async function checkFen(fen: string): Promise<string | null> {
  try {
    return (await api.setup(fen, [])).fen;
  } catch (err) {
    if (err instanceof ApiError && err.status === 400) return null;
    throw err;
  }
}

importBtn.addEventListener('click', () => importInput.click());
importInput.addEventListener('change', () => {
  const chosen = importInput.files?.[0];
  importInput.value = ''; // the same file can be picked again
  if (!chosen) return;
  importBtn.disabled = true;
  transferMessage.textContent = 'Importing…';
  void (async () => {
    try {
      const read = await readImport(await chosen.text(), checkFen);
      if (read.kind === 'rejected') {
        transferMessage.textContent = read.reason;
        return;
      }
      // The list may have changed during the server checks: merge into it as it is stored now,
      // with no wait between reading and writing it.
      const merged = mergeImport(readStore(), read.file);
      transferMessage.textContent = importMessage(merged.summary);
      putStore(merged.store);
      dispatch({ kind: 'saved changed' });
      const taken = merged.settingsTaken;
      if (taken) {
        // The pickers follow the file's settings, which the store already holds.
        dispatch({
          kind: 'settings taken',
          picked: {
            color: taken.lastColor,
            level: taken.lastLevel,
            opponentRating: taken.opponentRatingOverride,
          },
        });
      }
      render();
    } catch (err) {
      transferMessage.textContent = `Import stopped: ${message(err)}`;
    } finally {
      importBtn.disabled = false;
    }
  })();
});

/** The start position on the board as a saved position under the name in the Save field. */
function startPositionEntry(): SavedPosition | null {
  const name = saveName.value;
  const setup = setupOf(page.flow);
  const playout = playoutOf(page.flow);
  switch (modeOf(page.flow)) {
    case 'setup':
      return setup && { name, fen: setup.board.fen, color: page.picked.color, lastPlayed: now() };
    case 'playout':
      return (
        playout && { name, fen: playout.startFen, color: playout.playerColor, lastPlayed: now() }
      );
    case 'editor':
      return null;
  }
}

function save(entry: SavedPosition, overwrite: boolean): void {
  const result = savePosition(readStore(), entry, { overwrite });
  pendingSave = null;
  switch (result.kind) {
    case 'saved':
      saveMessage.textContent = `Saved as "${entry.name.trim()}".`;
      writeStore(result.store);
      return;
    case 'exists':
      pendingSave = entry;
      saveAskText.textContent = `"${entry.name.trim()}" is already saved. Overwrite it?`;
      saveMessage.textContent = '';
      break;
    case 'no-name':
      saveMessage.textContent = 'Give the position a name first.';
      break;
  }
  render();
}

saveForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (!savedControlsOf(page).save) return;
  const entry = startPositionEntry();
  if (entry) save(entry, false);
});
overwriteBtn.addEventListener('click', () => {
  if (pendingSave) save(pendingSave, true);
});
async function copy(text: string, what: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    saveMessage.textContent = `${what} copied.`;
  } catch (err) {
    saveMessage.textContent = `${what} was not copied: ${message(err)}`;
  }
}

copyFenBtn.addEventListener('click', () => {
  const entry = startPositionEntry();
  if (entry) void copy(entry.fen, 'FEN');
});
copyPgnBtn.addEventListener('click', () => {
  const playout = playoutOf(page.flow);
  if (!playout) return;
  const pgn = pgnText({
    startFen: playout.startFen,
    sans: playout.moves.map((m) => m.san),
    playerColor: playout.playerColor,
    level: playout.level,
    outcome: playout.outcome,
  });
  void copy(pgn, 'PGN');
});

overwriteCancelBtn.addEventListener('click', () => {
  pendingSave = null;
  render();
});

const control = (c: PlayoutControl) => () => dispatch({ kind: 'playout control', control: c });
endBtn.addEventListener('click', control('end'));
takebackBtn.addEventListener('click', control('takeback'));
rerollBtn.addEventListener('click', control('reroll'));
restartBtn.addEventListener('click', control('restart'));
restartOtherBtn.addEventListener('click', control('restart other'));
continueBtn.addEventListener('click', control('continue'));
retryBtn.addEventListener('click', control('retry'));
requestReviewBtn.addEventListener('click', control('request review'));
// The app lost the play-out: a new one starts from the start position the page still holds.
connectionRestartBtn.addEventListener('click', () => dispatch({ kind: 'restart after loss' }));

playoutLevel.addEventListener('change', () => {
  dispatch({ kind: 'playout level', level: Number(playoutLevel.value) });
});

openEditorBtn.addEventListener('click', () => dispatch({ kind: 'open editor' }));
editorCancelBtn.addEventListener('click', () => dispatch({ kind: 'editor cancel' }));
editorDoneBtn.addEventListener('click', () => dispatch({ kind: 'editor done' }));
editorClearBtn.addEventListener('click', () => {
  dispatch({ kind: 'edit', change: { kind: 'clear' } });
});
editorInitialBtn.addEventListener('click', () => {
  dispatch({ kind: 'edit', change: { kind: 'initial' } });
});
for (const input of editorTurnInputs) {
  input.addEventListener('change', () => {
    const turn = input.value === 'black' ? 'black' : 'white';
    dispatch({ kind: 'edit', change: { kind: 'turn', turn } });
  });
}
for (const input of castleInputs) {
  input.addEventListener('change', () => {
    const right = input.value as CastlingRight;
    dispatch({ kind: 'edit', change: { kind: 'castling', right, on: input.checked } });
  });
}

function startTrayDrag(e: MouseEvent | TouchEvent): void {
  const target = (e.target as HTMLElement).closest<HTMLElement>('[data-piece]');
  if (!target || !takesTrayPieces(page)) return;
  const [pieceColor, role] = (target.dataset['piece'] ?? '').split(' ');
  const piece: Piece = { color: pieceColor === 'black' ? 'black' : 'white', role: role as Role };
  e.preventDefault();
  dragNewPiece(cg.state, piece, e, true);
}
trayEl.addEventListener('mousedown', startTrayDrag);
trayEl.addEventListener('touchstart', startTrayDrag, { passive: false });

backBtn.addEventListener('click', () => dispatch({ kind: 'back to setup' }));
muteBtn.addEventListener('click', () => writeStore(setMuted(readStore(), !muted())));

const stepTo = (to: Step): void => dispatch({ kind: 'step', to });

for (const b of navBtns) {
  b.addEventListener('click', () => {
    const to = b.dataset['navTo'];
    if (isStep(to)) stepTo(to);
  });
}
arrowToggle.addEventListener('change', () => render());
graphEl.addEventListener('click', (e) => {
  // The SVG is as wide as the board, and the wrapper can be wider, so measure the SVG itself.
  const svg = (e.target as Element).closest('[data-graph]');
  const playout = playoutOf(page.flow);
  if (!playout || !svg) return;
  const box = svg.getBoundingClientRect();
  const view = viewAtX(e.clientX - box.left, box.width, playout.positions.length);
  dispatch({ kind: 'go to', view });
});
// The graph is as wide as the board, which follows the window's height.
new ResizeObserver(() => {
  if (!graphEl.hidden) render();
}).observe(boardEl);
for (const list of [movesEl, reviewSheetEl]) {
  list.addEventListener('click', (e) => {
    const mv = (e.target as HTMLElement).closest<HTMLElement>('[data-view]');
    if (mv) dispatch({ kind: 'go to', view: Number(mv.dataset['view']) });
  });
}
document.addEventListener('keydown', (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  switch (modeOf(page.flow)) {
    case 'setup':
    case 'editor':
      return;
    case 'playout':
      break;
  }
  // The arrow checkbox takes no arrow keys, so stepping still works after a click on it.
  if ((e.target as HTMLElement).closest('input:not([type=checkbox]), select, textarea')) return;
  if (e.key === 'ArrowLeft') stepTo('back');
  else if (e.key === 'ArrowRight') stepTo('forward');
  else return;
  e.preventDefault();
});

/** Starts the page on what the tab remembers, with the setup pickers this browser last used. */
function init(): void {
  const memory = restoreMemory(sessionStorage.getItem(MEMORY_KEY));
  const { settings } = readStore();
  const first = initialPage(memory, {
    color: settings.lastColor,
    level: settings.lastLevel,
    opponentRating: settings.opponentRatingOverride,
  });
  // The saved list's counts are asked for at once.
  const asked = askGames(first.page, listed(readStore()));
  page = asked.page;
  remembered = JSON.stringify(memoryOf(page));
  render();
  for (const effect of [...first.effects, ...asked.effects]) run(effect);
}

const LINK_CHECK_MS = 2000;

/**
 * Asks the app whether it answers. When it answers again after a lost connection, the page checks
 * the play-out on screen, which shows whether a restart of the app lost it.
 */
async function checkLink(): Promise<void> {
  if (!checksLink(page)) return;
  try {
    await api.health();
  } catch (error) {
    dispatch({ kind: 'link failed', error });
    return;
  }
  dispatch({ kind: 'link answered' });
}

async function watchLink(): Promise<void> {
  await checkLink();
  setTimeout(() => void watchLink(), LINK_CHECK_MS);
}

init();
setTimeout(() => void watchLink(), LINK_CHECK_MS);
