"""A fake private backend for the public server's tests, at the public server's Backend seam
(chess_opening_plans.backend.Backend).

Its review stream has the shape the private backend's own stream has, as the backend's contract
test records it through HTTP: `queued` while waiting, `progress` from 0 of N to N of N, then
`results` with an evaluation for every position and a label for every move, then `done`. A failed
review sends progress and `failed` with Stockfish's message only.
"""

import asyncio
from collections.abc import AsyncIterator, Sequence

import chess

from chess_opening_plans.backend import BackendUnavailable

FAILED = {"message": "Stockfish stopped during the review."}

# The private backend's answer to GET /limits with its defaults, as "The private backend's API"
# recorded it: the six limits per visitor by name.
LIMITS = {
    "maiaMovesPerMinute": 120,
    "maiaMoveBurst": 20,
    "playoutsPerHour": 60,
    "reviewCooldownSeconds": 120,
    "longestReview": 150,
    "playoutsKept": 1000,
}


class FakeBackend:
    def __init__(
        self,
        *,
        games: dict | None = None,
        open: bool = True,
        held: bool = False,
        fail: bool = False,
        reachable: bool = True,
        moves: dict[int, dict] | None = None,
        queued: int = 0,
        limits: dict | None = None,
    ):
        self.games = games  # the speedrun answer, or None for every position without games
        self.open = open
        self.fail = fail
        self.reachable = reachable
        self.moves = moves or {}  # by ply: the label and better move the backend sends
        self.queued = queued  # reviews ahead of each review
        self.limits_set = {**LIMITS, **(limits or {})}  # what GET /limits answers
        self.limits_asked = 0
        self.held = held  # the review waits before its last positions until release()
        self.started: list[tuple[str, str, tuple[str, ...]]] = []  # (id, start FEN, moves)
        self.cancelled: list[str] = []
        self.games_asked: list[tuple[list[str], str]] = []
        self.closed = False
        self._cancel_events: dict[str, asyncio.Event] = {}

    def _reach(self) -> None:
        if not self.reachable:
            raise BackendUnavailable("The backend did not answer.")

    async def speedrun_games(self, fens: Sequence[str], color: str) -> dict:
        self._reach()
        self.games_asked.append((list(fens), color))
        if self.games is not None:
            return self.games
        return {"index": "ready", "positions": [{"fen": f, "games": []} for f in fens]}

    async def reviews_open(self) -> bool:
        self._reach()
        return self.open

    async def limits(self) -> dict:
        self._reach()
        self.limits_asked += 1
        return dict(self.limits_set)

    def release(self) -> None:
        self.held = False

    async def review(
        self, review_id: str, start_fen: str, moves: Sequence[str]
    ) -> AsyncIterator[tuple[str, dict]]:
        self._reach()
        self.started.append((review_id, start_fen, tuple(moves)))
        cancelled = self._cancel_events.setdefault(review_id, asyncio.Event())
        total = len(moves) + 1
        if self.queued:
            yield "queued", {"ahead": self.queued}
        yield "progress", {"done": 0, "total": total}
        if self.fail:
            yield "failed", FAILED
            return
        while self.held and not cancelled.is_set():
            await asyncio.sleep(0.01)
        if cancelled.is_set():
            yield "cancelled", {}
            return
        for done in range(1, total + 1):
            yield "progress", {"done": done, "total": total}
        board = chess.Board(start_fen)
        for uci in moves:
            board.push_uci(uci)
        positions = [{"ply": p, "eval": {"cp": 0}} for p in range(total)]
        if board.is_checkmate():
            positions[-1] = {"ply": total - 1, "eval": {"mate": 0}}
        judged = [
            self.moves.get(p, {"ply": p, "label": None, "better": None}) for p in range(1, total)
        ]
        yield "results", {"positions": positions, "moves": judged}
        yield "done", {}

    async def cancel_review(self, review_id: str) -> None:
        self.cancelled.append(review_id)
        self._cancel_events.setdefault(review_id, asyncio.Event()).set()

    async def aclose(self) -> None:
        self.closed = True
