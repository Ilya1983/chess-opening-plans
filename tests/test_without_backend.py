"""The public server and the private backend: the speedrun games and the reviews come from the
backend, and without one, or with one that does not answer, play-outs go on while reviews and
speedrun games are unavailable."""

import pytest
from fastapi.testclient import TestClient

from chess_opening_plans.app import create_app
from fake_backend import FakeBackend
from test_playout_api import FirstLegalModel

MAIA = ["e7e5", "b8c6", "g8f6"]
INITIAL = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
UNAVAILABLE = {"index": "unavailable", "positions": [{"fen": INITIAL, "games": []}]}


def post(client, path, tab="t", **body):
    return client.post(f"/api/{path}", json={"tab": tab, **body})


def server(backend):
    return TestClient(create_app(model=FirstLegalModel(MAIA), backend=backend))


@pytest.fixture(params=["no backend", "a backend that does not answer"])
def without(request):
    return None if request.param == "no backend" else FakeBackend(reachable=False)


def test_without_a_backend_a_play_out_plays(without):
    with server(without) as client:
        s = post(client, "playout/start").json()
        s = post(client, "playout/move", uci="e2e4").json()

    assert [m["uci"] for m in s["moves"]] == ["e2e4", "e7e5"]


def test_without_a_backend_an_ended_play_out_says_reviews_are_unavailable(without):
    with server(without) as client:
        post(client, "playout/start")
        post(client, "playout/move", uci="e2e4")
        s = post(client, "playout/end").json()
        r = post(client, "review/request")

    assert s["reviews"] == "unavailable"
    assert r.status_code == 503
    assert r.json() == {"detail": "Reviews are unavailable."}


def test_without_a_backend_speedrun_games_are_unavailable(without):
    with server(without) as client:
        r = client.post("/api/speedrun/games", json={"fens": [INITIAL], "color": "white"})

    assert r.status_code == 200
    assert r.json() == UNAVAILABLE


def test_a_play_out_in_progress_names_no_review_state():
    backend = FakeBackend()
    with server(backend) as client:
        s = post(client, "playout/start").json()

    assert s["reviews"] is None


def test_an_ended_play_out_says_reviews_are_open_when_the_backend_takes_them():
    with server(FakeBackend()) as client:
        post(client, "playout/start")
        s = post(client, "playout/end").json()

    assert s["reviews"] == "open"


def test_reviews_the_backend_closed_are_unavailable():
    backend = FakeBackend(open=False)
    with server(backend) as client:
        post(client, "playout/start")
        assert post(client, "playout/end").json()["reviews"] == "unavailable"
        assert post(client, "review/request").status_code == 503
    assert backend.started == []


def test_the_speedrun_games_come_from_the_backend_as_it_answers():
    answer = {
        "index": "ready",
        "positions": [{"fen": INITIAL, "games": [{"videoId": "vidAAAAAAAA", "startSecond": 100}]}],
    }
    backend = FakeBackend(games=answer)
    with server(backend) as client:
        r = client.post("/api/speedrun/games", json={"fens": [INITIAL], "color": "black"})

    assert r.json() == answer
    assert backend.games_asked == [([INITIAL], "black")]


def test_stopping_the_server_closes_its_connection_to_the_backend():
    backend = FakeBackend()
    with server(backend):
        pass
    assert backend.closed
