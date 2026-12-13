"""The review of a finished play-out on the public server. The private backend runs its Stockfish
work and sends the evaluations and the labels, and this server adds Maia's probability of each
played move and of each better move.

The stream to the page follows "Review results at the end": `queued` while the review waits,
`progress` after each position, then one `results` event and `done`, or `failed` or `cancelled`.
"""

import asyncio
import contextlib
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass
from typing import Literal

import chess

from chess_opening_plans.backend import Backend, BackendUnavailable
from chess_opening_plans.playout import PlayedMove, PlayOut

TERMINAL = frozenset({"done", "failed", "cancelled"})
UNREACHABLE = "The review stopped: the server that runs Stockfish did not answer."
NOT_FINISHED = "The review stopped: the server could not finish it."


@dataclass(frozen=True)
class ReviewMove:
    """A played move and the rating inputs Maia's probability for it uses."""

    uci: str
    level: int
    opponent_rating: int


@dataclass(frozen=True)
class PlayOutSnapshot:
    """What the review needs from a finished play-out."""

    start_fen: str
    moves: tuple[ReviewMove, ...]


def snapshot_of(p: PlayOut) -> PlayOutSnapshot:
    """The play-out's moves with Maia's rating inputs for each: the level in force when it was
    played, and for Maia's own moves the opponent rating override, as in play."""
    override = p.opponent_rating_override

    def opponent(m: PlayedMove) -> int:
        return override if m.by == "maia" and override is not None else m.level

    return PlayOutSnapshot(
        p.start_fen, tuple(ReviewMove(m.uci, m.level, opponent(m)) for m in p.moves)
    )


# Maia's probability of every legal move, given the level and the opponent rating.
Probabilities = Callable[[chess.Board, int, int], Awaitable[dict[str, float]]]


@dataclass(frozen=True)
class Event:
    """One server-sent event of a review."""

    type: str  # queued, progress, results, done, failed, or cancelled
    data: dict


# Every review that has not ended, so Ctrl+C can end their streams.
_live: set["Review"] = set()


class Review:
    """One review. Its events are kept, so a late or returning listener gets them all."""

    def __init__(self, snapshot: PlayOutSnapshot):
        self.id = uuid.uuid4().hex
        self.snapshot = snapshot
        self.status: Literal["queued", "running", "done", "failed", "cancelled"] = "queued"
        self._log: list[Event] = []
        self._changed = asyncio.Event()
        self._task: asyncio.Task | None = None
        self._loop = asyncio.get_running_loop()

    async def events(self) -> AsyncIterator[Event]:
        """Every event so far, then each new one, up to and including the last."""
        i = 0
        while True:
            while i < len(self._log):
                event = self._log[i]
                i += 1
                yield event
                if event.type in TERMINAL:
                    return
            await self._changed.wait()

    def cancel(self) -> None:
        """Stops the review, and with it the backend's Stockfish work. A finished review stays as
        it is."""
        if self.status in TERMINAL:
            return
        self._finish("cancelled", {})
        if self._task is not None:
            self._task.cancel()

    def _emit(self, type: str, data: dict) -> None:
        if self._log and self._log[-1].type in TERMINAL:
            return
        self._log.append(Event(type, data))
        self._changed.set()
        self._changed = asyncio.Event()

    def _finish(self, status: Literal["done", "failed", "cancelled"], data: dict) -> None:
        if self.status in TERMINAL:
            return
        self.status = status
        _live.discard(self)
        self._emit(status, data)


def start_review(
    snapshot: PlayOutSnapshot, backend: Backend, probabilities: Probabilities
) -> Review:
    """Starts the review on the backend. It runs until it ends or is cancelled."""
    review = Review(snapshot)
    _live.add(review)
    review._task = asyncio.create_task(_run(review, backend, probabilities))
    return review


def stop_reviews() -> None:
    """Cancels every review of this server. Ctrl+C calls this before the server stops, so an
    open review stream does not hold the shutdown. Safe to call from a signal handler."""
    for review in list(_live):
        review._loop.call_soon_threadsafe(review.cancel)


# The backend's cancels in flight, kept so they are not collected before they run.
_cancels: set[asyncio.Task] = set()


async def _run(review: Review, backend: Backend, probabilities: Probabilities) -> None:
    # Maia's part runs while the backend searches, since it needs only the played positions.
    maia = asyncio.create_task(_maia_part(review.snapshot, probabilities))
    snapshot = review.snapshot
    try:
        events = backend.review(review.id, snapshot.start_fen, [m.uci for m in snapshot.moves])
        async for kind, data in events:
            if kind == "queued":
                review._emit(kind, data)
            elif kind == "progress":
                review.status = "running"
                review._emit(kind, data)
            elif kind == "results":
                review._emit(kind, _with_maia(data, snapshot, await maia))
            elif kind in ("done", "failed", "cancelled"):
                review._finish(kind, data)
                return
        review._finish("failed", {"message": UNREACHABLE})
    except asyncio.CancelledError:
        review._finish("cancelled", {})
        task = asyncio.create_task(_cancel_on(backend, review.id))
        _cancels.add(task)
        task.add_done_callback(_cancels.discard)
        raise
    except BackendUnavailable:
        review._finish("failed", {"message": UNREACHABLE})
    except Exception:
        review._finish("failed", {"message": NOT_FINISHED})
    finally:
        maia.cancel()


async def _cancel_on(backend: Backend, review_id: str) -> None:
    with contextlib.suppress(BackendUnavailable):  # a backend that does not answer runs nothing
        await backend.cancel_review(review_id)


async def _maia_part(
    snapshot: PlayOutSnapshot, probabilities: Probabilities
) -> list[dict[str, float]]:
    """Maia's probability of every legal move before each played move, with that move's rating
    inputs: the list's item i is for the move that led to position i + 1."""
    board = chess.Board(snapshot.start_fen)
    out = []
    for move in snapshot.moves:
        out.append(await probabilities(board.copy(), move.level, move.opponent_rating))
        board.push_uci(move.uci)
    return out


def _with_maia(results: dict, snapshot: PlayOutSnapshot, probs: list[dict[str, float]]) -> dict:
    """The backend's results with Maia's probabilities and each move's level added."""
    moves = []
    for judged in results["moves"]:
        ply = judged["ply"]
        before, played = probs[ply - 1], snapshot.moves[ply - 1]
        better = judged["better"]
        if better is not None:
            better = {**better, "probability": before.get(better["uci"], 0.0)}
        moves.append(
            {
                "ply": ply,
                "probability": before.get(played.uci, 0.0),
                "label": judged["label"],
                "better": better,
                "level": played.level,
            }
        )
    return {"positions": results["positions"], "moves": moves}
