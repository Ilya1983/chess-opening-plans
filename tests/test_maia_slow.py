"""Tests with the real Maia-3 model. Run with `uv run pytest -m slow`."""

import chess
import pytest

pytestmark = pytest.mark.slow


@pytest.fixture(scope="module")
def maia():
    from chess_opening_plans.maia import Maia

    return Maia()


def _after(ucis: str) -> chess.Board:
    board = chess.Board()
    for uci in ucis.split():
        board.push_uci(uci)
    return board


@pytest.mark.parametrize(
    "moves",
    ["", "e2e4", "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6"],
    ids=["White to move", "Black to move", "Najdorf"],
)
def test_every_legal_move_gets_a_probability_and_they_sum_to_one(maia, moves):
    board = _after(moves)
    probs = maia.probabilities(board, 1500, 1500)
    assert set(probs) == {m.uci() for m in board.legal_moves}
    assert sum(probs.values()) == pytest.approx(1.0, abs=1e-4)


def test_black_moves_come_back_unmirrored(maia):
    probs = maia.probabilities(_after("e2e4"), 1500, 1500)
    top = max(probs, key=probs.get)
    assert top in {"c7c5", "e7e5", "e7e6", "c7c6", "d7d5"}


def test_the_level_changes_the_probabilities(maia):
    board = _after("e2e4 e7e5 g1f3 b8c6 f1b5")
    low = maia.probabilities(board, 1000, 1000)
    high = maia.probabilities(board, 2200, 2200)
    assert sum(abs(low[m] - high[m]) for m in low) > 0.05
