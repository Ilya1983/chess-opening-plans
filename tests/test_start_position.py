import chess
import pytest

from chess_opening_plans.start_position import BadFen, IllegalSetupMove, check_fen, setup_board

NAJDORF_BLACK_TO_MOVE = "rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N5/PPP2PPP/R1BQKB1R w KQkq - 0 6"
NAJDORF_AFTER_BE3 = "rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N1B3/PPP2PPP/R2QKB1R b KQkq - 1 6"


def test_a_good_fen_passes_and_gives_its_board():
    board = check_fen(NAJDORF_AFTER_BE3)
    assert board.fen() == NAJDORF_AFTER_BE3
    assert board.turn == chess.BLACK


def test_surrounding_spaces_are_ignored():
    assert check_fen(f"  {chess.STARTING_FEN}\n").fen() == chess.STARTING_FEN


@pytest.mark.parametrize(
    "fen",
    [
        "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq",  # no en passant or counters
        "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w",
        "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR",
        "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1 extra",
    ],
)
def test_a_fen_without_exactly_six_fields_is_rejected(fen):
    with pytest.raises(BadFen, match="six fields"):
        check_fen(fen)


@pytest.mark.parametrize(
    "fen",
    [
        "",
        "hello world",
        "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP w KQkq - 0 1 x",
        "rnbqkbnr/pppppppp/9/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
        "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR x KQkq - 0 1",
    ],
)
def test_a_malformed_fen_is_rejected(fen):
    with pytest.raises(BadFen, match="This FEN needs fixing"):
        check_fen(fen)


@pytest.mark.parametrize(
    ("fen", "reason"),
    [
        ("8/8/8/8/8/8/8/K7 w - - 0 1", "Black has no king"),
        ("k7/8/8/8/8/8/8/8 w - - 0 1", "White has no king"),
        ("kK6/8/8/8/8/8/8/K7 w - - 0 1", "more than one king"),
        ("k7/8/8/8/8/8/8/K6P w - - 0 1", "first or last rank"),
        ("k7/8/8/8/8/8/8/K7 w KQkq - 0 1", "castling rights"),
        ("k7/8/8/8/8/8/8/K6r b - - 0 1", "side not to move is in check"),
    ],
)
def test_an_illegal_position_is_rejected_with_its_reason(fen, reason):
    with pytest.raises(BadFen, match=reason):
        check_fen(fen)


def test_a_checkmate_is_rejected():
    fools_mate = "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3"
    with pytest.raises(BadFen, match="checkmate"):
        check_fen(fools_mate)


def test_a_stalemate_is_rejected():
    with pytest.raises(BadFen, match="stalemate"):
        check_fen("k7/8/1Q6/8/8/8/8/7K b - - 0 1")


def test_setup_moves_for_both_sides_from_the_initial_position():
    s = setup_board(chess.STARTING_FEN, ["e2e4", "c7c5", "g1f3"])
    assert s.fen == "rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2"
    assert s.turn == chess.BLACK
    assert s.sans == ["e4", "c5", "Nf3"]
    assert s.last_move == "g1f3"
    assert "d7d6" in s.legal_moves
    assert s.check is False
    assert s.game_over is None


def test_setup_with_no_moves_is_the_base_position():
    s = setup_board(NAJDORF_AFTER_BE3, [])
    assert s.fen == NAJDORF_AFTER_BE3
    assert s.sans == []
    assert s.last_move is None


def test_an_illegal_setup_move_is_refused():
    with pytest.raises(IllegalSetupMove):
        setup_board(chess.STARTING_FEN, ["e2e4", "e2e4"])
    with pytest.raises(IllegalSetupMove):
        setup_board(chess.STARTING_FEN, ["nonsense"])


def test_a_bad_base_fen_is_refused():
    with pytest.raises(BadFen):
        setup_board("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq", [])


def test_setup_moves_that_end_the_game_say_so_and_leave_no_moves():
    s = setup_board(chess.STARTING_FEN, ["f2f3", "e7e5", "g2g4", "d8h4"])
    assert s.game_over == "checkmate"
    assert s.legal_moves == []
    assert s.check is True


def test_the_message_does_not_repeat_the_fen():
    fen = "rnbqkbnr/pppppppp/9/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
    with pytest.raises(BadFen) as caught:
        check_fen(fen)
    assert fen not in str(caught.value)
    assert "position part of FEN" in str(caught.value)


@pytest.mark.parametrize(
    "fen",
    [
        "k7/8/8/8/8/8/8/K7 w - - 0 1",  # king against king
        "k7/8/8/8/8/8/8/K6R w - - 100 80",  # the fifty-move rule already applies
        "k7/8/8/8/8/8/8/K6R w - - 99 80",  # one more quiet move reaches it
    ],
)
def test_a_drawn_start_position_is_accepted(fen):
    assert check_fen(fen).fen() == fen
