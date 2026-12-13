import chess
import pytest
from fastapi.testclient import TestClient

from chess_opening_plans.app import create_app
from test_playout_api import FirstLegalModel

NAJDORF_WHITE_TO_MOVE = "rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N5/PPP2PPP/R1BQKB1R w KQkq - 0 6"
NAJDORF_BLACK_TO_MOVE = "rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N1B3/PPP2PPP/R2QKB1R b KQkq - 1 6"


@pytest.fixture
def client():
    with TestClient(create_app(model=FirstLegalModel(["e7e5"]), backend=None)) as c:
        yield c


def test_setup_plays_moves_for_both_sides(client):
    r = client.post("/api/setup", json={"fen": chess.STARTING_FEN, "moves": ["e2e4", "c7c5"]})
    assert r.status_code == 200
    s = r.json()
    assert s["fen"] == "rnbqkbnr/pp1ppppp/8/2p5/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2"
    assert s["turn"] == "white"
    assert s["sans"] == ["e4", "c5"]
    assert s["lastMove"] == "c7c5"
    assert "g1f3" in s["legalMoves"]
    assert s["check"] is False
    assert s["gameOver"] is None


def test_setup_from_a_pasted_fen_with_black_to_move(client):
    s = client.post("/api/setup", json={"fen": NAJDORF_BLACK_TO_MOVE, "moves": []}).json()
    assert s["fen"] == NAJDORF_BLACK_TO_MOVE
    assert s["turn"] == "black"
    assert s["legalMoves"]


def test_setup_answers_with_the_fen_as_the_server_writes_it(client):
    # Import saves this FEN, so an entry compares equal to one saved from the setup board.
    after_e4_with_en_passant = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1"
    s = client.post("/api/setup", json={"fen": after_e4_with_en_passant, "moves": []}).json()
    assert s["fen"] == "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"


def test_setup_rejects_a_shortened_fen_with_a_message(client):
    r = client.post(
        "/api/setup", json={"fen": "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w", "moves": []}
    )
    assert r.status_code == 400
    assert r.json()["detail"].startswith("This FEN needs fixing")


def test_setup_rejects_an_illegal_position(client):
    r = client.post("/api/setup", json={"fen": "8/8/8/8/8/8/8/K7 w - - 0 1", "moves": []})
    assert r.status_code == 400
    assert "Black has no king" in r.json()["detail"]


def test_setup_refuses_an_illegal_move(client):
    r = client.post("/api/setup", json={"fen": chess.STARTING_FEN, "moves": ["e2e5"]})
    assert r.status_code == 400
    assert r.json()["detail"] == "Illegal move: e2e5"


def test_start_from_a_black_to_move_fen_as_black_waits_for_the_player(client):
    r = client.post(
        "/api/playout/start",
        json={"tab": "t", "fen": NAJDORF_BLACK_TO_MOVE, "color": "black", "level": 1900},
    )
    assert r.status_code == 200
    s = r.json()
    assert s["startFen"] == NAJDORF_BLACK_TO_MOVE
    assert s["moves"] == []
    assert s["turn"] == "black"
    assert s["playerColor"] == "black"
    assert s["level"] == 1900
    assert s["legalMoves"]


def test_start_with_maias_side_to_move_gets_maias_move_at_once(client):
    s = client.post(
        "/api/playout/start", json={"tab": "t", "fen": NAJDORF_WHITE_TO_MOVE, "color": "black"}
    ).json()
    assert len(s["moves"]) == 1
    assert s["moves"][0]["by"] == "maia"
    assert s["turn"] == "black"


def test_start_takes_the_opponent_rating_override(client):
    s = client.post(
        "/api/playout/start", json={"tab": "t", "level": 1200, "opponentRating": 2000}
    ).json()
    assert s["level"] == 1200
    assert s["opponentRating"] == 2000


@pytest.mark.parametrize(
    "fen",
    [
        "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq",
        "8/8/8/8/8/8/8/K7 w - - 0 1",
        "rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3",
    ],
)
def test_start_rejects_what_setup_rejects(client, fen):
    r = client.post("/api/playout/start", json={"tab": "t", "fen": fen})
    assert r.status_code == 400
    assert r.json()["detail"].startswith("This FEN needs fixing")
    assert client.get("/api/playout", params={"tab": "t"}).status_code == 404


@pytest.mark.parametrize("level", [900, 1550, 2300])
def test_start_rejects_a_level_off_the_scale(client, level):
    r = client.post("/api/playout/start", json={"tab": "t", "level": level})
    assert r.status_code == 422


# FENs as the piece editor builds them: en passant "-", counters "0 1".
@pytest.mark.parametrize(
    ("fen", "reason"),
    [
        ("8/8/8/8/8/8/8/8 w - - 0 1", "the board is empty"),
        ("k7/8/8/8/8/8/8/KK6 w - - 0 1", "more than one king"),
        ("k7/8/8/8/8/8/8/7K w - - 0 1", None),
        ("k6R/8/8/8/8/8/8/7K w - - 0 1", "side not to move is in check"),
        ("4k3/8/8/8/8/8/8/4K3 w KQ - 0 1", "castling rights"),
        ("r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1", None),
        ("P3k3/8/8/8/8/8/8/4K3 w - - 0 1", "first or last rank"),
    ],
)
def test_editor_fens_go_through_the_same_check(client, fen, reason):
    r = client.post("/api/setup", json={"fen": fen, "moves": []})
    if reason is None:
        assert r.status_code == 200
        assert r.json()["fen"] == fen
    else:
        assert r.status_code == 400
        assert reason in r.json()["detail"]


def test_a_rook_endgame_from_the_editor_can_start_a_play_out(client):
    fen = "8/5k2/8/3R4/8/2K5/8/6r1 w - - 0 1"
    assert client.post("/api/setup", json={"fen": fen, "moves": []}).status_code == 200
    s = client.post("/api/playout/start", json={"tab": "e", "fen": fen}).json()
    assert s["startFen"] == fen
    assert s["legalMoves"]
