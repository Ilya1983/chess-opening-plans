"""The FastAPI app: the API under /api and the page's static files at the root."""

import asyncio
import math
import mimetypes
import random
import time
from collections.abc import AsyncIterable, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass
from typing import Annotated, Literal

import chess
from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from fastapi.sse import EventSourceResponse, ServerSentEvent
from fastapi.staticfiles import StaticFiles
from pydantic import AfterValidator, BaseModel

from chess_opening_plans.backend import Backend, BackendRefused, BackendUnavailable, HttpBackend
from chess_opening_plans.config import MAIA_REVISION, Config, load_config
from chess_opening_plans.limits import OverLimit, VisitorLimits, visitor_of
from chess_opening_plans.playout import (
    CannotDoThat,
    IllegalMove,
    MoveModel,
    NotPlayersTurn,
    PlayOut,
)
from chess_opening_plans.review import PlayOutSnapshot, Review, snapshot_of, start_review
from chess_opening_plans.sessions import SessionStore
from chess_opening_plans.start_position import (
    BadFen,
    IllegalSetupMove,
    SetupBoard,
    check_fen,
    setup_board,
)

# The static files take their type from Python's table, which says audio/x-wav for the sounds.
# Windows' registry overrides it with audio/wav and Linux does not, so the app sets it itself.
mimetypes.add_type("audio/wav", ".wav")


def _on_scale(low: int, high: int):
    def check(v: int) -> int:
        if not (low <= v <= high and v % 100 == 0):
            raise ValueError(f"must be {low} to {high} in steps of 100")
        return v

    return AfterValidator(check)


Level = Annotated[int, _on_scale(1000, 2200)]
Rating = Annotated[int, _on_scale(600, 2600)]


class StartRequest(BaseModel):
    tab: str
    fen: str = chess.STARTING_FEN
    color: Literal["white", "black"] = "white"
    level: Level = 1500
    opponentRating: Rating | None = None


class SetupRequest(BaseModel):
    fen: str = chess.STARTING_FEN
    moves: list[str] = []


class MoveRequest(BaseModel):
    tab: str
    uci: str
    ply: int | None = None  # play from the position after this many moves, dropping later ones


class LevelRequest(BaseModel):
    tab: str
    level: Level


class RestartRequest(BaseModel):
    tab: str
    otherColor: bool = False


class TabRequest(BaseModel):
    tab: str


class SpeedrunGamesRequest(BaseModel):
    fens: list[str]
    color: Literal["white", "black"]


class ContinueRequest(BaseModel):
    tab: str
    ply: int  # the position after this many moves


@dataclass
class TabReview:
    """A tab's review and the play-out state it reviews."""

    playout: PlayOut
    snapshot: PlayOutSnapshot
    review: Review
    # The play-out has moved on since. When it ends again, the player can request a fresh review.
    superseded: bool = False

    def reviews(self, p: PlayOut) -> bool:
        """Whether this is the live review of the play-out as it is now."""
        return (
            not self.superseded
            and self.playout is p
            and p.outcome is not None
            and self.snapshot == snapshot_of(p)
            and self.review.status != "cancelled"
        )


def _color(c: chess.Color) -> str:
    return "white" if c == chess.WHITE else "black"


def setup_state(s: SetupBoard) -> dict:
    return {
        "fen": s.fen,
        "turn": _color(s.turn),
        "sans": s.sans,
        "lastMove": s.last_move,
        "legalMoves": s.legal_moves,
        "check": s.check,
        "gameOver": s.game_over,
    }


def _positions(p: PlayOut) -> list[dict]:
    """Every position from the start, with legal moves only where the player may move."""
    board = chess.Board(p.start_fen)
    ucis = [m.uci for m in p.moves]
    out = []
    for i in range(len(ucis) + 1):
        movable = p.outcome is None and board.turn == p.player_color
        out.append(
            {
                "fen": board.fen(),
                "check": board.is_check(),
                "legalMoves": [m.uci() for m in board.legal_moves] if movable else [],
                "canContinue": p.can_continue_from(i),
            }
        )
        if i < len(ucis):
            board.push_uci(ucis[i])
    return out


ReviewsState = Literal["open", "unavailable"]


class ReviewsUnavailable(Exception):
    """No backend takes reviews now."""


def playout_state(
    p: PlayOut,
    review: Review | None = None,
    reviews: ReviewsState | None = None,
    longest_review: int | None = None,
    next_review_in: float | None = None,
) -> dict:
    """What the page needs to draw a play-out. The page carries no chess rules."""
    board = p.board
    return {
        "fen": board.fen(),
        "turn": _color(board.turn),
        "playerColor": _color(p.player_color),
        "level": p.level,
        "opponentRating": p.opponent_rating,
        "opponentRatingOverride": p.opponent_rating_override,
        "legalMoves": [m.uci() for m in board.legal_moves] if p.players_turn else [],
        "lastMove": p.moves[-1].uci if p.moves else None,
        "check": board.is_check(),
        "outcome": {"result": p.outcome.result, "reason": p.outcome.reason} if p.outcome else None,
        "startFen": p.start_fen,
        "moves": [{"uci": m.uci, "san": m.san, "by": m.by} for m in p.moves],
        "positions": _positions(p),
        "canTakeback": p.can_takeback,
        "canReroll": p.can_reroll,
        # The review the player requested once the play-out ended; its events stream from
        # /api/review. Null until then.
        "reviewId": review.id if review else None,
        # Whether "Request review" can be used once the play-out has ended: "unavailable" without
        # a backend that takes reviews. Null while the play-out runs.
        "reviews": reviews,
        # The most positions a review takes, and the time in ms until the visitor can request the
        # next review. Null where the limits are off, and the time is null once the visitor can
        # request one now. The page turns the time into a deadline by its own clock.
        "longestReview": longest_review,
        "nextReviewIn": None if next_review_in is None else math.ceil(next_review_in * 1000),
    }


def backend_of(config: Config) -> Backend | None:
    """The private backend the config names, or None when it names none."""
    if not config.backend_url:
        return None
    return HttpBackend(config.backend_url, config.backend_token)


_FROM_CONFIG = object()


def create_app(
    config: Config | None = None,
    model: MoveModel | None = None,
    backend: Backend | None | object = _FROM_CONFIG,
    clock: Callable[[], float] = time.monotonic,
) -> FastAPI:
    """The app. `model` stands in for Maia and `backend` for the private backend; by default
    Maia is real and the backend is the one the config names. Without a backend, play-outs run,
    and reviews and speedrun games are unavailable. `clock` gives the time the play-outs' idle
    hours and the limits per visitor, which the config turns on, count by."""
    config = config or load_config()
    if backend is _FROM_CONFIG:
        backend = backend_of(config)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if model is None:
            from chess_opening_plans.maia import (
                Maia,
            )  # imports torch; kept out of tests that use a fake

            print("Loading Maia-3 23M…", flush=True)
            app.state.model = await asyncio.to_thread(
                Maia, revision=MAIA_REVISION, local_files_only=True
            )
            # The command prints "Ready at" once the server listens, after this.
        else:
            app.state.model = model
        yield
        for entry in reviews.values():
            entry.review.cancel()  # and with it the backend's Stockfish work
        if app.state.backend is not None:
            await app.state.backend.aclose()

    app = FastAPI(title="Chess Opening Plans", docs_url=None, redoc_url=None, lifespan=lifespan)
    app.state.backend = backend

    async def limit_settings() -> dict:
        """The limits the backend gives, or the defaults without a backend."""
        backend = app.state.backend
        return await backend.limits() if backend is not None else {}

    # The limits per visitor, or None where they are off.
    app.state.limits = VisitorLimits(limit_settings, clock) if config.limits else None

    # What the rules refuse goes to the page as `detail`, in words for the player.
    def refuse(status: int, detail: Callable[[Exception], str]) -> Callable:
        async def handler(request: Request, exc: Exception) -> JSONResponse:
            return JSONResponse({"detail": detail(exc)}, status_code=status)

        return handler

    app.add_exception_handler(BadFen, refuse(400, str))
    app.add_exception_handler(BackendRefused, refuse(400, str))
    app.add_exception_handler(ReviewsUnavailable, refuse(503, lambda e: "Reviews are unavailable."))
    app.add_exception_handler(IllegalSetupMove, refuse(400, lambda e: f"Illegal move: {e}"))
    app.add_exception_handler(IllegalMove, refuse(400, lambda e: f"Illegal move: {e}"))
    app.add_exception_handler(NotPlayersTurn, refuse(409, lambda e: "It is not your turn."))
    app.add_exception_handler(CannotDoThat, refuse(409, str))

    async def over_limit(request: Request, exc: Exception) -> JSONResponse:
        assert isinstance(exc, OverLimit)
        wait = str(max(1, math.ceil(exc.retry_after)))
        return JSONResponse({"detail": str(exc)}, status_code=429, headers={"Retry-After": wait})

    app.add_exception_handler(OverLimit, over_limit)

    def limits() -> VisitorLimits | None:
        return app.state.limits

    def visitor(request: Request) -> str:
        return visitor_of(request, config.trusted_proxies)

    async def count_maia_move(who: str) -> None:
        if (lim := limits()) is not None:
            await lim.maia_move(who)

    async def count_new_playout(who: str) -> None:
        if (lim := limits()) is not None:
            await lim.new_playout(who)

    async def kept() -> int | None:
        """How many play-outs the server keeps, or None where the limits are off."""
        lim = limits()
        return (await lim.current()).playoutsKept if lim is not None else None

    sessions: SessionStore[PlayOut] = SessionStore(clock)
    # One play-out changes at a time, so Maia's model is never called from two threads at once.
    lock = asyncio.Lock()

    async def probabilities(board: chess.Board, level: int, opponent_rating: int):
        async with lock:
            return await asyncio.to_thread(
                app.state.model.probabilities, board, level, opponent_rating
            )

    reviews: SessionStore[TabReview] = SessionStore(clock)

    async def reviews_state() -> ReviewsState:
        backend = app.state.backend
        try:
            return "open" if backend is not None and await backend.reviews_open() else "unavailable"
        except BackendUnavailable:
            return "unavailable"

    async def state(p: PlayOut, review: Review | None, who: str) -> dict:
        """The play-out's state, with whether reviews can be requested once it has ended, and
        the limits on the visitor's next review."""
        if p.outcome is None:
            return playout_state(p, review)
        lim = limits()
        if lim is None:
            return playout_state(p, review, await reviews_state())
        longest = (await lim.current()).longestReview
        return playout_state(p, review, await reviews_state(), longest, await lim.next_review(who))

    def find(tab: str) -> PlayOut:
        playout = sessions.get(tab)
        if playout is None:
            raise HTTPException(
                404, "No play-out for this tab. It may have been lost on a restart."
            )
        return playout

    def live_review(tab: str, playout: PlayOut) -> Review | None:
        entry = reviews.get(tab)
        return entry.review if entry and entry.reviews(playout) else None

    async def new_review(tab: str, playout: PlayOut, who: str, retry: bool = False) -> Review:
        """Starts a review of the play-out. A request meets the limits per visitor, and a retry
        counts toward none of them."""
        if await reviews_state() != "open":
            raise ReviewsUnavailable()
        lim = limits()
        if lim is not None and not retry:
            await lim.review_request(who, len(playout.moves) + 1)
        snapshot = snapshot_of(playout)
        review = start_review(snapshot, app.state.backend, probabilities)
        reviews.put(tab, TabReview(playout, snapshot, review))
        if lim is not None and not retry:
            lim.review_started(who, review)
        return review

    async def respond(tab: str, playout: PlayOut, who: str) -> dict:
        """The play-out's state after a change. A review of an earlier state is cancelled. An
        ending starts no review: the player requests one."""
        review = live_review(tab, playout)
        if review is None:
            entry = reviews.get(tab)
            if entry is not None:
                entry.review.cancel()
                entry.superseded = True
        return await state(playout, review, who)

    @app.get("/api/health")
    def health() -> dict[str, str]:
        return {"app": "pos-chess", "status": "ok"}

    @app.post("/api/setup")
    def setup(req: SetupRequest) -> dict:
        """The setup board after the setup moves. Stateless: the page keeps the FEN and moves."""
        return setup_state(setup_board(req.fen, req.moves))

    @app.post("/api/playout/start")
    async def start(req: StartRequest, request: Request) -> dict:
        fen = check_fen(req.fen).fen()
        who = visitor(request)
        await count_new_playout(who)
        async with lock:
            playout = await asyncio.to_thread(
                PlayOut.start,
                app.state.model,
                fen=fen,
                player_color=chess.WHITE if req.color == "white" else chess.BLACK,
                level=req.level,
                opponent_rating=req.opponentRating,
                rng=random.Random(),
            )
        sessions.put(req.tab, playout, keep=await kept())
        return await respond(req.tab, playout, who)

    @app.get("/api/playout")
    async def get_playout(tab: Annotated[str, Query()], request: Request) -> dict:
        playout = find(tab)
        return await state(playout, live_review(tab, playout), visitor(request))

    @app.post("/api/playout/move")
    async def move(req: MoveRequest, request: Request) -> dict:
        playout = find(req.tab)
        who = visitor(request)
        await count_maia_move(who)
        async with lock:
            await asyncio.to_thread(playout.player_move, req.uci, req.ply)
        return await respond(req.tab, playout, who)

    @app.post("/api/playout/takeback")
    async def takeback(req: TabRequest, request: Request) -> dict:
        playout = find(req.tab)
        who = visitor(request)
        async with lock:
            playout.takeback()
        return await respond(req.tab, playout, who)

    @app.post("/api/playout/reroll")
    async def reroll(req: TabRequest, request: Request) -> dict:
        playout = find(req.tab)
        who = visitor(request)
        await count_maia_move(who)
        async with lock:
            await asyncio.to_thread(playout.reroll)
        return await respond(req.tab, playout, who)

    @app.post("/api/playout/level")
    async def level(req: LevelRequest, request: Request) -> dict:
        playout = find(req.tab)
        who = visitor(request)
        await count_maia_move(who)
        async with lock:
            playout.set_level(req.level)
        return await respond(req.tab, playout, who)

    @app.post("/api/playout/restart")
    async def restart(req: RestartRequest, request: Request) -> dict:
        old = find(req.tab)
        who = visitor(request)
        await count_new_playout(who)
        async with lock:
            playout = await asyncio.to_thread(
                old.restarted, other_color=req.otherColor, rng=random.Random()
            )
        sessions.put(req.tab, playout, keep=await kept())
        return await respond(req.tab, playout, who)

    @app.post("/api/playout/end")
    async def end(req: TabRequest, request: Request) -> dict:
        playout = find(req.tab)
        who = visitor(request)
        playout.end()
        return await respond(req.tab, playout, who)

    @app.post("/api/playout/continue")
    async def continue_from(req: ContinueRequest, request: Request) -> dict:
        """Continue from here: reopens the ended play-out at a position where the player moves."""
        playout = find(req.tab)
        who = visitor(request)
        async with lock:
            playout.continue_from(req.ply)
        return await respond(req.tab, playout, who)

    def tab_review(tab: Annotated[str, Query()]) -> TabReview:
        entry = reviews.get(tab)
        if entry is None:
            raise HTTPException(404, "This tab has no review.")
        return entry

    @app.get("/api/review", response_class=EventSourceResponse)
    async def review_events(
        entry: Annotated[TabReview, Depends(tab_review)],
    ) -> AsyncIterable[ServerSentEvent]:
        """The tab's latest review as server-sent events, from its first event to its last."""
        async for event in entry.review.events():
            yield ServerSentEvent(event=event.type, data=event.data)

    @app.post("/api/review/cancel")
    async def cancel_review(req: TabRequest) -> dict:
        """Back to setup: stops the tab's review and its Stockfish processes."""
        entry = reviews.get(req.tab)
        if entry is not None:
            entry.review.cancel()
        return {}

    @app.post("/api/review/request")
    async def request_review(req: TabRequest, request: Request) -> dict:
        """Request review: starts the review of the ended play-out, or keeps the one it has."""
        playout = find(req.tab)
        who = visitor(request)
        if playout.outcome is None:
            raise CannotDoThat("The play-out has not ended.")
        review = live_review(req.tab, playout) or await new_review(req.tab, playout, who)
        return await state(playout, review, who)

    @app.post("/api/review/retry")
    async def retry_review(req: TabRequest, request: Request) -> dict:
        playout = find(req.tab)
        who = visitor(request)
        entry = reviews.get(req.tab)
        if entry is None or not entry.reviews(playout) or entry.review.status != "failed":
            raise CannotDoThat("There is no failed review to retry.")
        return await state(playout, await new_review(req.tab, playout, who, retry=True), who)

    @app.post("/api/speedrun/games")
    async def speedrun(req: SpeedrunGamesRequest) -> dict:
        """The speedrun games where the speedrunner played the color, for each position, as the
        backend answers. Without a backend the index is "unavailable"."""
        backend = app.state.backend
        try:
            if backend is not None:
                return await backend.speedrun_games(req.fens, req.color)
        except BackendUnavailable:
            pass
        return {"index": "unavailable", "positions": [{"fen": f, "games": []} for f in req.fens]}

    # Mounted last so the API routes above take precedence. html=True serves index.html at "/".
    app.mount("/", StaticFiles(directory=config.web_dir, html=True), name="static")
    return app
