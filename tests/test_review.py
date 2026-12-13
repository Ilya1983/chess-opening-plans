"""The review on the public server: the private backend's Stockfish work, which a fake backend
plays, with Maia's probability of each move added by a fake Maia."""

import asyncio

import chess

from chess_opening_plans.backend import BackendRefused
from chess_opening_plans.review import PlayOutSnapshot, ReviewMove, snapshot_of, start_review
from fake_backend import FakeBackend
from test_playout import FixedModel, new

# Scholar's mate: 1.e4 e5 2.Qh5 Nc6 3.Bc4 Nf6?? 4.Qxf7#. The player is White at 1500, and Maia's
# moves carry the opponent rating override 1200.
SCHOLAR = PlayOutSnapshot(
    start_fen=chess.STARTING_FEN,
    moves=tuple(
        ReviewMove(uci, level=1500, opponent_rating=1500 if i % 2 == 0 else 1200)
        for i, uci in enumerate(["e2e4", "e7e5", "d1h5", "b8c6", "f1c4", "g8f6", "h5f7"])
    ),
)
# What the backend says of 3...Nf6, as the private backend's own test of Scholar's mate has it.
BLUNDER = {
    "ply": 6,
    "label": "blunder",
    "better": {"uci": "g7g6", "san": "g6", "line": ["g6", "Qf3", "Nf6", "Nc3", "Bg7"]},
}


class FakeMaia:
    """Every legal move gets 1%, except the listed ones. It records the rating inputs it got."""

    def __init__(self, probs: dict[str, float]):
        self.probs = probs
        self.calls: list[tuple[int, int, int]] = []  # (moves played, level, opponent rating)

    async def __call__(self, board: chess.Board, level: int, opponent_rating: int):
        self.calls.append((len(board.move_stack), level, opponent_rating))
        return {m.uci(): self.probs.get(m.uci(), 0.01) for m in board.legal_moves}


async def collect(review) -> list[tuple[str, dict]]:
    return [(e.type, e.data) async for e in review.events()]


def results_of(events: list[tuple[str, dict]]) -> dict:
    """The data of the one `results` event."""
    [results] = [d for t, d in events if t == "results"]
    return results


async def until(condition, timeout: float = 2.0) -> None:
    async with asyncio.timeout(timeout):
        while not condition():
            await asyncio.sleep(0.01)


async def test_the_results_add_maias_probabilities_to_the_backends_labels():
    backend = FakeBackend(moves={6: BLUNDER})
    maia = FakeMaia({"g8f6": 0.4, "g7g6": 0.05, "e2e4": 0.3})

    events = await asyncio.wait_for(collect(start_review(SCHOLAR, backend, maia)), 5)

    assert events[0] == ("progress", {"done": 0, "total": 8})
    assert [t for t, _ in events[-3:]] == ["progress", "results", "done"]
    results = results_of(events)
    assert results["positions"][7] == {"ply": 7, "eval": {"mate": 0}}
    moves = {d["ply"]: d for d in results["moves"]}
    assert sorted(moves) == [1, 2, 3, 4, 5, 6, 7]
    assert moves[1] == {"ply": 1, "probability": 0.3, "label": None, "better": None, "level": 1500}
    assert moves[6] == {
        "ply": 6,
        "probability": 0.4,
        "label": "blunder",
        "level": 1500,
        "better": {
            "uci": "g7g6",
            "san": "g6",
            "probability": 0.05,
            "line": ["g6", "Qf3", "Nf6", "Nc3", "Bg7"],
        },
    }


async def test_the_backend_gets_the_start_and_the_moves_under_the_reviews_id():
    backend = FakeBackend()

    review = start_review(SCHOLAR, backend, FakeMaia({}))
    await asyncio.wait_for(collect(review), 5)

    assert backend.started == [
        (review.id, chess.STARTING_FEN, ("e2e4", "e7e5", "d1h5", "b8c6", "f1c4", "g8f6", "h5f7"))
    ]


async def test_maias_probabilities_use_the_rating_inputs_of_each_move():
    maia = FakeMaia({})

    await asyncio.wait_for(collect(start_review(SCHOLAR, FakeBackend(), maia)), 5)

    assert sorted(maia.calls) == [
        (0, 1500, 1500),
        (1, 1500, 1200),
        (2, 1500, 1500),
        (3, 1500, 1200),
        (4, 1500, 1500),
        (5, 1500, 1200),
        (6, 1500, 1500),
    ]


async def test_the_results_name_the_level_in_force_when_each_move_was_played():
    # The level changes from 1500 to 2000 after 2...Nc6.
    levels = [1500, 1500, 1500, 1500, 2000, 2000, 2000]
    snapshot = PlayOutSnapshot(
        start_fen=SCHOLAR.start_fen,
        moves=tuple(
            ReviewMove(m.uci, level=lv, opponent_rating=m.opponent_rating)
            for m, lv in zip(SCHOLAR.moves, levels, strict=True)
        ),
    )

    events = await asyncio.wait_for(collect(start_review(snapshot, FakeBackend(), FakeMaia({}))), 5)

    moves = {d["ply"]: d["level"] for d in results_of(events)["moves"]}
    assert moves == {1: 1500, 2: 1500, 3: 1500, 4: 1500, 5: 2000, 6: 2000, 7: 2000}


def test_the_rating_inputs_come_from_the_level_of_each_move_and_the_override():
    p = new(FixedModel(["e7e5", "b8c6"]), level=1500, opp=1200)
    p.player_move("e2e4")
    p.set_level(1900)
    p.player_move("g1f3")
    p.end()

    snapshot = snapshot_of(p)

    assert snapshot.start_fen == chess.STARTING_FEN
    # The player's moves use the level for both inputs; the override applies to Maia's only.
    assert snapshot.moves == (
        ReviewMove("e2e4", 1500, 1500),
        ReviewMove("e7e5", 1500, 1200),
        ReviewMove("g1f3", 1900, 1900),
        ReviewMove("b8c6", 1900, 1200),
    )


async def test_the_backends_queue_and_progress_pass_through_and_nothing_else_until_the_end():
    backend = FakeBackend(held=True, queued=1)
    review = start_review(SCHOLAR, backend, FakeMaia({}))

    await until(lambda: len(review._log) == 2)
    await asyncio.sleep(0.05)

    assert [(e.type, e.data) for e in review._log] == [
        ("queued", {"ahead": 1}),
        ("progress", {"done": 0, "total": 8}),
    ]
    assert review.status == "running"
    backend.release()
    assert (await asyncio.wait_for(collect(review), 5))[-1] == ("done", {})


async def test_a_review_the_backend_fails_sends_its_message_and_no_results():
    review = start_review(SCHOLAR, FakeBackend(fail=True), FakeMaia({}))

    events = await asyncio.wait_for(collect(review), 5)

    assert events == [
        ("progress", {"done": 0, "total": 8}),
        ("failed", {"message": "Stockfish stopped during the review."}),
    ]
    assert review.status == "failed"


async def test_a_backend_that_cannot_be_reached_fails_the_review():
    review = start_review(SCHOLAR, FakeBackend(reachable=False), FakeMaia({}))

    events = await asyncio.wait_for(collect(review), 5)

    assert events == [
        (
            "failed",
            {"message": "The review stopped: the server that runs Stockfish did not answer."},
        )
    ]


async def test_cancelling_a_review_tells_the_backend_to_stop_its_stockfish_work():
    backend = FakeBackend(held=True)
    review = start_review(SCHOLAR, backend, FakeMaia({}))
    await until(lambda: backend.started != [])

    review.cancel()

    assert review._log[-1].type == "cancelled"
    assert {e.type for e in review._log} == {"progress", "cancelled"}
    await until(lambda: backend.cancelled == [review.id])


async def test_a_listener_that_comes_late_gets_every_event_from_the_start():
    review = start_review(SCHOLAR, FakeBackend(), FakeMaia({}))
    first = await asyncio.wait_for(collect(review), 5)

    assert await asyncio.wait_for(collect(review), 5) == first


NOT_FINISHED = ("failed", {"message": "The review stopped: the server could not finish it."})


async def test_a_review_whose_maia_part_raises_fails_with_no_results():
    async def broken_maia(board, level, opponent_rating):
        raise RuntimeError("Maia broke")

    review = start_review(SCHOLAR, FakeBackend(), broken_maia)

    events = await asyncio.wait_for(collect(review), 5)

    assert events[-1] == NOT_FINISHED
    assert "results" not in [t for t, _ in events]
    assert review.status == "failed"


class RefusingBackend(FakeBackend):
    """A backend that refuses the review, as HttpBackend does on the backend's 400."""

    async def review(self, review_id, start_fen, moves):
        raise BackendRefused("Not a play-out: illegal uci")
        yield  # an async generator, as the real client is


async def test_a_review_the_backend_refuses_fails():
    review = start_review(SCHOLAR, RefusingBackend(), FakeMaia({}))

    events = await asyncio.wait_for(collect(review), 5)

    assert events == [NOT_FINISHED]
