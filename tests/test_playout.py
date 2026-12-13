import random

import chess
import pytest

from chess_opening_plans.playout import CannotDoThat, IllegalMove, Outcome, PlayOut, position_key


class FixedModel:
    """Gives all probability to one preferred move when legal, else spreads it evenly."""

    def __init__(self, preferred: list[str] | None = None):
        self.preferred = preferred or []
        self.calls: list[tuple[str, int, int]] = []

    def probabilities(self, board: chess.Board, level: int, opponent_rating: int):
        self.calls.append((board.fen(), level, opponent_rating))
        legal = [m.uci() for m in board.legal_moves]
        for uci in self.preferred:
            if uci in legal:
                return {m: (1.0 if m == uci else 0.0) for m in legal}
        return {m: 1 / len(legal) for m in legal}


def new(model=None, fen=chess.STARTING_FEN, color=chess.WHITE, level=1500, opp=None):
    return PlayOut.start(
        model or FixedModel(),
        fen=fen,
        player_color=color,
        level=level,
        opponent_rating=opp,
        rng=random.Random(0),
    )


def test_player_move_gets_a_maia_reply():
    p = new(FixedModel(["e7e5"]))
    p.player_move("e2e4")
    assert [m.uci for m in p.moves] == ["e2e4", "e7e5"]
    assert [m.by for m in p.moves] == ["player", "maia"]
    assert p.board.turn == chess.WHITE


def test_maia_moves_first_when_its_side_is_to_move():
    p = new(FixedModel(["e2e4"]), color=chess.BLACK)
    assert [m.uci for m in p.moves] == ["e2e4"]
    assert p.board.turn == chess.BLACK


def test_level_goes_to_maia_and_opponent_rating_defaults_to_it():
    model = FixedModel()
    new(model, color=chess.BLACK, level=1700)
    assert model.calls[0][1:] == (1700, 1700)


def test_an_opponent_rating_override_reaches_maia():
    model = FixedModel()
    new(model, color=chess.BLACK, level=1700, opp=1200)
    assert model.calls[0][1:] == (1700, 1200)


def test_illegal_move_is_refused_and_changes_nothing():
    p = new()
    with pytest.raises(IllegalMove):
        p.player_move("e2e5")
    assert p.moves == []


def test_promotion_needs_the_piece_letter():
    p = new(fen="8/P6k/8/8/8/8/8/K7 w - - 0 1")
    with pytest.raises(IllegalMove):
        p.player_move("a7a8")
    p.player_move("a7a8n")
    assert p.moves[0].san == "a8=N"


def test_checkmate_by_the_player_ends_without_a_maia_reply():
    # Scholar's mate: White mates with Qxf7#.
    p = new(FixedModel(["e7e5", "b8c6", "g8f6"]))
    for uci in ["e2e4", "f1c4", "d1h5"]:
        p.player_move(uci)
    p.player_move("h5f7")
    assert p.outcome is not None
    assert p.outcome.reason == "checkmate"
    assert p.outcome.result == "1-0"
    assert p.moves[-1].uci == "h5f7"


def test_threefold_repetition_ends_the_play_out():
    p = new(FixedModel(["g8f6", "f6g8"]))
    for uci in ["g1f3", "f3g1", "g1f3", "f3g1"]:
        p.player_move(uci)
        if p.outcome:
            break
    assert p.outcome is not None
    assert p.outcome.reason == "threefold repetition"
    assert p.outcome.result == "1/2-1/2"


def test_insufficient_material_ends_the_play_out():
    p = new(fen="8/8/8/8/8/1k6/8/Kq6 w - - 0 1")  # White's king takes the last black piece
    p.player_move("a1b1")
    assert p.outcome is not None
    assert p.outcome.reason == "insufficient material"


def test_end_by_the_player():
    p = new()
    p.player_move("e2e4")
    p.end()
    assert p.outcome is not None
    assert p.outcome.reason == "ended by the player"
    assert p.outcome.result == "*"
    with pytest.raises(CannotDoThat, match="The play-out has ended."):
        p.player_move("d2d4")


def test_maia_avoids_a_move_it_already_tried_in_the_same_position():
    p = new(FixedModel())
    after_e4 = chess.Board()
    after_e4.push_uci("e2e4")
    p.tried[position_key(after_e4)] = {m.uci() for m in after_e4.legal_moves} - {"c7c5"}
    p.player_move("e2e4")
    assert p.moves[-1].uci == "c7c5"


def test_maia_remembers_its_move_as_tried_in_that_position():
    p = new(FixedModel(["e7e5"]))
    p.player_move("e2e4")
    after_e4 = chess.Board()
    after_e4.push_uci("e2e4")
    assert p.tried[position_key(after_e4)] == {"e7e5"}


def test_position_key_ignores_move_counters():
    a = chess.Board("8/8/8/8/8/1k6/8/K7 w - - 0 1")
    b = chess.Board("8/8/8/8/8/1k6/8/K7 w - - 12 40")
    assert position_key(a) == position_key(b)


@pytest.mark.parametrize(
    ("fen", "reason"),
    [
        ("k7/8/8/8/8/8/8/K7 w - - 0 1", "insufficient material"),
        ("k7/8/8/8/8/8/8/K6R b - - 100 80", "fifty-move rule"),
        # One quiet move reaches the rule, so the draw can be claimed now.
        ("k7/8/8/8/8/8/8/K6R w - - 99 80", "fifty-move rule"),
    ],
)
def test_a_drawn_start_position_ends_the_play_out_at_once_as_a_draw(fen, reason):
    model = FixedModel()
    p = new(model, fen=fen)
    assert p.outcome == Outcome("1/2-1/2", reason)
    assert p.moves == []
    assert model.calls == []
