import random

import chess
import pytest

from chess_opening_plans.playout import (
    CannotDoThat,
    IllegalMove,
    NotPlayersTurn,
    PlayOut,
    position_key,
)
from test_playout import FixedModel, new

# White to move; after 1.Rh2+ Black's king has two moves, Kg8 and Kg7.
TWO_REPLIES = "7k/8/8/8/8/8/8/K6R w - - 0 1"
# White to move; after 1.Rh2 Black's king has one move, Ka7.
ONE_REPLY = "k7/2K5/8/8/8/8/8/7R w - - 0 1"
# After 1.f3 e5 2.g4, Black to move: Qh4 is mate.
FOOLS_MATE_NEXT = "rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2"


class ScriptedModel:
    """On its n-th call, gives all the probability to the n-th scripted move."""

    def __init__(self, script: list[str]):
        self.script = list(script)

    def probabilities(self, board: chess.Board, level: int, opponent_rating: int):
        pick = self.script.pop(0)
        return {m.uci(): (1.0 if m.uci() == pick else 0.0) for m in board.legal_moves}


def ucis(p: PlayOut) -> list[str]:
    return [m.uci for m in p.moves]


def board_after(*moves: str, fen: str = chess.STARTING_FEN) -> chess.Board:
    b = chess.Board(fen)
    for m in moves:
        b.push_uci(m)
    return b


# Takeback


def test_takeback_undoes_the_players_move_and_maias_reply():
    p = new(FixedModel(["e7e5", "b8c6"]))
    p.player_move("e2e4")
    p.player_move("g1f3")
    p.takeback()
    assert ucis(p) == ["e2e4", "e7e5"]
    assert p.board == board_after("e2e4", "e7e5")
    assert p.players_turn


def test_takebacks_have_no_limit():
    p = new(FixedModel(["e7e5", "b8c6"]))
    p.player_move("e2e4")
    p.player_move("g1f3")
    p.takeback()
    p.takeback()
    assert ucis(p) == []
    assert not p.can_takeback


def test_takeback_never_undoes_maias_opening_move():
    p = new(FixedModel(["e2e4"]), color=chess.BLACK)
    p.player_move("e7e5")
    p.takeback()
    assert ucis(p) == ["e2e4"]
    assert not p.can_takeback
    with pytest.raises(CannotDoThat):
        p.takeback()


def test_no_takeback_after_the_end():
    p = new(FixedModel(["e7e5", "b8c6", "g8f6"]))
    for uci in ["e2e4", "f1c4", "d1h5", "h5f7"]:
        p.player_move(uci)
    assert p.outcome is not None
    assert not p.can_takeback
    with pytest.raises(CannotDoThat):
        p.takeback()


def test_after_a_takeback_maia_draws_its_reply_from_untried_moves():
    p = new(FixedModel(["e7e5"]))
    p.player_move("e2e4")
    p.takeback()
    p.player_move("e2e4")
    # e7e5 was tried after 1.e4, so Maia draws another move there.
    assert ucis(p)[0] == "e2e4"
    assert ucis(p)[1] != "e7e5"


# Moves from an earlier position


def test_a_move_from_an_earlier_position_discards_the_later_moves():
    p = new(FixedModel(["e7e5", "b8c6", "d7d5"]))
    p.player_move("e2e4")
    p.player_move("g1f3")
    p.player_move("d2d4", ply=2)  # after 1.e4 e5
    assert ucis(p)[:3] == ["e2e4", "e7e5", "d2d4"]
    assert len(p.moves) == 4
    assert p.moves[3].by == "maia"
    assert p.board == board_after(*ucis(p))


def test_a_move_from_an_earlier_position_must_be_on_the_players_turn():
    p = new(FixedModel(["e7e5", "b8c6"]))
    p.player_move("e2e4")
    with pytest.raises(NotPlayersTurn):
        p.player_move("e7e6", ply=1)
    assert ucis(p) == ["e2e4", "e7e5"]


def test_a_ply_out_of_range_is_refused():
    p = new(FixedModel(["e7e5"]))
    p.player_move("e2e4")
    with pytest.raises(CannotDoThat):
        p.player_move("d2d4", ply=5)
    with pytest.raises(CannotDoThat):
        p.player_move("d2d4", ply=-1)


def test_an_illegal_move_from_an_earlier_position_changes_nothing():
    p = new(FixedModel(["e7e5", "b8c6"]))
    p.player_move("e2e4")
    p.player_move("g1f3")
    with pytest.raises(IllegalMove):
        p.player_move("e2e5", ply=0)
    assert ucis(p) == ["e2e4", "e7e5", "g1f3", "b8c6"]
    assert p.board == board_after(*ucis(p))


def test_no_move_from_an_earlier_position_after_the_end():
    p = new(FixedModel(["e7e5"]))
    p.player_move("e2e4")
    p.end()
    with pytest.raises(CannotDoThat, match="The play-out has ended."):
        p.player_move("d2d4", ply=0)


# Reroll


def test_reroll_replaces_maias_last_move_with_a_move_not_yet_tried():
    p = new(ScriptedModel(["e7e5", "c7c5"]))
    p.player_move("e2e4")
    p.reroll()
    assert ucis(p) == ["e2e4", "c7c5"]
    assert p.tried[position_key(board_after("e2e4"))] == {"e7e5", "c7c5"}


def test_reroll_works_on_maias_opening_move():
    p = new(ScriptedModel(["e2e4", "d2d4"]), color=chess.BLACK)
    p.reroll()
    assert ucis(p) == ["d2d4"]


def test_rerolls_go_through_every_move_without_repeating():
    p = new(FixedModel())
    p.player_move("e2e4")
    seen = [p.moves[-1].uci]
    for _ in range(19):
        p.reroll()
        seen.append(p.moves[-1].uci)
    assert len(set(seen)) == 20  # Black has 20 replies to 1.e4
    assert set(seen) == {m.uci() for m in board_after("e2e4").legal_moves}


def test_once_every_move_was_tried_the_pool_starts_over_without_the_move_on_the_board():
    p = new(FixedModel(), fen=TWO_REPLIES)
    p.player_move("h1h2")
    first = p.moves[-1].uci
    p.reroll()
    second = p.moves[-1].uci
    assert {first, second} == {"h8g8", "h8g7"}
    p.reroll()
    assert p.moves[-1].uci == first
    p.reroll()
    assert p.moves[-1].uci == second


def test_reroll_is_refused_when_maia_has_only_one_move():
    p = new(FixedModel(), fen=ONE_REPLY)
    p.player_move("h1h2")
    assert ucis(p)[-1] == "a8a7"
    assert not p.can_reroll
    with pytest.raises(CannotDoThat):
        p.reroll()


def test_reroll_is_refused_when_the_player_moved_last_or_ended_it():
    p = new(FixedModel(["e7e5"]))
    assert not p.can_reroll  # no moves yet
    p.player_move("e2e4")
    p.end()
    assert not p.can_reroll
    with pytest.raises(CannotDoThat):
        p.reroll()


def test_reroll_reopens_a_play_out_that_maias_own_move_ended():
    p = new(ScriptedModel(["d8h4", "a7a6"]), fen=FOOLS_MATE_NEXT)
    assert p.outcome is not None and p.outcome.reason == "checkmate"
    assert p.can_reroll
    p.reroll()
    assert p.outcome is None
    assert ucis(p) == ["a7a6"]
    assert p.players_turn


# Level and restart


def test_the_level_changes_mid_play_out_and_applies_to_maias_next_move():
    model = FixedModel(["e7e5", "b8c6"])
    p = new(model, level=1500)
    p.player_move("e2e4")
    p.set_level(1900)
    p.player_move("g1f3")
    assert model.calls[-1][1:] == (1900, 1900)
    assert p.level == 1900


def test_the_opponent_rating_override_stays_when_the_level_changes():
    model = FixedModel(["e7e5"])
    p = new(model, level=1500, opp=1200)
    p.set_level(2000)
    p.player_move("e2e4")
    assert model.calls[-1][1:] == (2000, 1200)


def test_the_level_is_locked_after_the_end():
    p = new()
    p.end()
    with pytest.raises(CannotDoThat):
        p.set_level(1900)


def test_restart_keeps_start_color_level_and_override_with_a_fresh_memory():
    p = new(FixedModel(["e7e5"]), level=1700, opp=1300)
    p.player_move("e2e4")
    p.end()
    r = p.restarted(rng=random.Random(1))
    assert r.start_fen == p.start_fen
    assert r.player_color == chess.WHITE
    assert (r.level, r.opponent_rating) == (1700, 1300)
    assert r.moves == [] and r.tried == {} and r.outcome is None


def test_restart_as_the_other_color_gets_maias_move_at_once():
    p = new(FixedModel(["e2e4"]))
    r = p.restarted(other_color=True, rng=random.Random(1))
    assert r.player_color == chess.BLACK
    assert ucis(r) == ["e2e4"]
    assert r.players_turn


def test_each_move_keeps_the_level_it_was_played_at():
    p = new(FixedModel(["e7e5", "b8c6"]), level=1500)
    p.player_move("e2e4")
    p.set_level(1900)
    p.player_move("g1f3")
    assert [m.level for m in p.moves] == [1500, 1500, 1900, 1900]


# Continue from here


def test_continue_from_here_reopens_an_ended_play_out_at_the_players_position():
    p = new(FixedModel(["e7e5", "b8c6", "g8f6"]))
    p.player_move("e2e4")
    p.player_move("g1f3")
    p.end()
    tried = {k: set(v) for k, v in p.tried.items()}

    p.continue_from(2)

    assert ucis(p) == ["e2e4", "e7e5"]
    assert p.outcome is None
    assert p.players_turn
    assert p.tried == tried  # Maia's reroll memory stays
    p.player_move("d2d4")
    assert ucis(p)[2] == "d2d4"


def test_continue_from_the_last_position_after_end():
    p = new(FixedModel(["e7e5"]))
    p.player_move("e2e4")
    p.end()
    assert p.can_continue_from(2)
    p.continue_from(2)
    assert ucis(p) == ["e2e4", "e7e5"] and p.players_turn


def test_continue_needs_the_player_to_move_there():
    p = new(FixedModel(["e7e5"]))
    p.player_move("e2e4")
    p.end()
    assert not p.can_continue_from(1)
    with pytest.raises(CannotDoThat):
        p.continue_from(1)
    assert p.outcome is not None and len(p.moves) == 2


def test_continue_needs_an_ended_play_out():
    p = new(FixedModel(["e7e5"]))
    p.player_move("e2e4")
    assert not p.can_continue_from(0)
    with pytest.raises(CannotDoThat):
        p.continue_from(0)


def test_continue_is_refused_where_the_game_is_over_and_out_of_range():
    p = new(FixedModel(["e7e5", "d8h4"]))
    p.player_move("f2f3")
    p.player_move("g2g4")  # 2...Qh4#
    assert p.outcome is not None and p.outcome.reason == "checkmate"
    assert not p.can_continue_from(4)
    assert not p.can_continue_from(6)
    assert p.can_continue_from(2)
    with pytest.raises(CannotDoThat):
        p.continue_from(4)
