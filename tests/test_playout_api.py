import chess
import pytest
from fastapi.testclient import TestClient

from chess_opening_plans.app import create_app


class FirstLegalModel:
    """Prefers the listed moves when legal, otherwise the first legal move in UCI order."""

    def __init__(self, preferred=()):
        self.preferred = list(preferred)

    def probabilities(self, board, level, opponent_rating):
        legal = sorted(m.uci() for m in board.legal_moves)
        pick = next((m for m in self.preferred if m in legal), legal[0])
        return {m: (1.0 if m == pick else 0.0) for m in legal}


@pytest.fixture
def client():
    with TestClient(create_app(model=FirstLegalModel(["e7e5", "b8c6", "g8f6"]), backend=None)) as c:
        yield c


def start(client, tab="tab-1", **body):
    return client.post("/api/playout/start", json={"tab": tab, **body})


def test_start_from_the_initial_position_as_white(client):
    r = start(client)
    assert r.status_code == 200
    s = r.json()
    assert s["fen"] == chess.STARTING_FEN
    assert s["turn"] == "white"
    assert s["playerColor"] == "white"
    assert s["level"] == 1500
    assert s["moves"] == []
    assert s["lastMove"] is None
    assert s["check"] is False
    assert s["outcome"] is None
    assert len(s["legalMoves"]) == 20
    assert "e2e4" in s["legalMoves"]


def test_a_move_returns_the_position_after_maias_reply(client):
    start(client)
    s = client.post("/api/playout/move", json={"tab": "tab-1", "uci": "e2e4"}).json()
    assert [m["san"] for m in s["moves"]] == ["e4", "e5"]
    assert [m["by"] for m in s["moves"]] == ["player", "maia"]
    assert s["lastMove"] == "e7e5"
    assert s["turn"] == "white"
    assert "g1f3" in s["legalMoves"]


def test_starting_as_black_gets_maias_first_move(client):
    s = start(client, color="black").json()
    assert s["playerColor"] == "black"
    assert len(s["moves"]) == 1
    assert s["moves"][0]["by"] == "maia"
    assert s["turn"] == "black"


def test_an_illegal_move_is_refused(client):
    start(client)
    r = client.post("/api/playout/move", json={"tab": "tab-1", "uci": "e2e5"})
    assert r.status_code == 400
    assert r.json()["detail"] == "Illegal move: e2e5"


def test_a_move_on_maias_turn_is_refused(client):
    start(client)
    client.post("/api/playout/move", json={"tab": "tab-1", "uci": "e2e4"})
    r = client.post("/api/playout/move", json={"tab": "tab-1", "uci": "e7e5", "ply": 1})
    assert r.status_code == 409
    assert r.json()["detail"] == "It is not your turn."


def test_tabs_have_separate_play_outs(client):
    start(client, tab="a")
    start(client, tab="b")
    client.post("/api/playout/move", json={"tab": "a", "uci": "d2d4"})
    assert len(client.get("/api/playout", params={"tab": "a"}).json()["moves"]) == 2
    assert client.get("/api/playout", params={"tab": "b"}).json()["moves"] == []


def test_an_unknown_tab_has_no_play_out(client):
    r = client.get("/api/playout", params={"tab": "nobody"})
    assert r.status_code == 404


def test_checkmate_ends_the_play_out_with_no_legal_moves(client):
    start(client)
    for uci in ["e2e4", "f1c4", "d1h5"]:
        client.post("/api/playout/move", json={"tab": "tab-1", "uci": uci})
    s = client.post("/api/playout/move", json={"tab": "tab-1", "uci": "h5f7"}).json()
    assert s["outcome"] == {"result": "1-0", "reason": "checkmate"}
    assert s["check"] is True
    assert s["legalMoves"] == []


def test_end_stops_the_play_out(client):
    start(client)
    s = client.post("/api/playout/end", json={"tab": "tab-1"}).json()
    assert s["outcome"] == {"result": "*", "reason": "ended by the player"}
    assert s["legalMoves"] == []
    r = client.post("/api/playout/move", json={"tab": "tab-1", "uci": "e2e4"})
    assert r.status_code == 409
    assert r.json()["detail"] == "The play-out has ended."


@pytest.mark.parametrize("level", [999, 1050, 2300])
def test_levels_outside_the_scale_are_refused(client, level):
    assert start(client, level=level).status_code == 422
