import chess
import pytest
from fastapi.testclient import TestClient

from chess_opening_plans.app import create_app
from test_playout_api import FirstLegalModel


@pytest.fixture
def client():
    with TestClient(
        create_app(model=FirstLegalModel(["e7e5", "b8c6", "g8f6", "d7d5"]), backend=None)
    ) as c:
        yield c


def post(client, path, **body):
    return client.post(f"/api/playout/{path}", json={"tab": "t", **body})


def test_the_state_lists_every_position_with_legal_moves_on_the_players_turns(client):
    post(client, "start")
    s = post(client, "move", uci="e2e4").json()
    positions = s["positions"]
    assert [p["fen"] for p in positions] == [
        chess.STARTING_FEN,
        "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
        s["fen"],
    ]
    assert len(positions[0]["legalMoves"]) == 20
    assert positions[1]["legalMoves"] == []  # Maia's turn there
    assert positions[2]["legalMoves"] == s["legalMoves"]
    assert positions[2]["check"] is False
    assert s["canTakeback"] is True
    assert s["canReroll"] is True


def test_takeback_route(client):
    post(client, "start")
    post(client, "move", uci="e2e4")
    s = post(client, "takeback").json()
    assert s["moves"] == []
    assert s["canTakeback"] is False
    assert post(client, "takeback").status_code == 409


def test_move_from_an_earlier_position_route(client):
    post(client, "start")
    post(client, "move", uci="e2e4")
    post(client, "move", uci="g1f3")
    s = post(client, "move", uci="d2d4", ply=2).json()
    assert [m["uci"] for m in s["moves"]][:3] == ["e2e4", "e7e5", "d2d4"]
    assert len(s["moves"]) == 4


def test_reroll_route(client):
    post(client, "start")
    post(client, "move", uci="e2e4")
    s = post(client, "reroll").json()
    assert s["moves"][-1]["uci"] != "e7e5"
    assert s["moves"][-1]["by"] == "maia"
    post(client, "end")
    assert post(client, "reroll").status_code == 409


def test_level_route(client):
    post(client, "start", level=1500)
    s = post(client, "level", level=2100).json()
    assert s["level"] == 2100
    assert s["opponentRating"] == 2100
    assert s["opponentRatingOverride"] is None
    assert post(client, "level", level=2150).status_code == 422
    post(client, "end")
    assert post(client, "level", level=1900).status_code == 409


def test_restart_routes(client):
    post(client, "start", level=1700, opponentRating=1200)
    post(client, "move", uci="e2e4")
    post(client, "end")
    s = post(client, "restart").json()
    assert s["moves"] == [] and s["outcome"] is None
    assert (s["playerColor"], s["level"], s["opponentRating"]) == ("white", 1700, 1200)
    assert s["opponentRatingOverride"] == 1200
    s = post(client, "restart", otherColor=True).json()
    assert s["playerColor"] == "black"
    assert len(s["moves"]) == 1 and s["moves"][0]["by"] == "maia"


def test_controls_need_a_play_out(client):
    for path in ["takeback", "reroll", "restart"]:
        assert post(client, path).status_code == 404
