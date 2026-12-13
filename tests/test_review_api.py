"""The review over HTTP: it starts when the player requests it for an ended play-out, runs on the
private backend, which a fake plays, and streams over server-sent events."""

import json
import time

import pytest
from fastapi.testclient import TestClient

from chess_opening_plans.app import create_app
from fake_backend import FakeBackend
from test_playout_api import FirstLegalModel

# Maia answers 1.e4 e5 2.Qh5 Nc6 3.Bc4 Nf6, and 4.Qxf7 is mate.
MAIA = ["e7e5", "b8c6", "g8f6"]
SCHOLAR = ["e2e4", "d1h5", "f1c4", "h5f7"]


@pytest.fixture
def backend():
    return FakeBackend()


def server(backend):
    return TestClient(create_app(model=FirstLegalModel(MAIA), backend=backend))


@pytest.fixture
def client(backend):
    with server(backend) as c:
        yield c


def post(client, path, tab="t", **body):
    return client.post(f"/api/{path}", json={"tab": tab, **body})


def play(client, ucis, tab="t"):
    s = post(client, "playout/start", tab).json()
    for uci in ucis:
        s = post(client, "playout/move", tab, uci=uci).json()
    return s


def end_and_request(client, tab="t"):
    """Ends the play-out and requests its review, as the page's End and Request review do."""
    post(client, "playout/end", tab)
    return post(client, "review/request", tab).json()["reviewId"]


def stream(client, tab="t"):
    """The review's events as (type, data), read until the server ends the stream."""
    events, kind = [], None
    with client.stream("GET", "/api/review", params={"tab": tab}) as r:
        assert r.status_code == 200, r.read()
        assert r.headers["content-type"].startswith("text/event-stream")
        assert r.headers["x-accel-buffering"] == "no"
        for line in r.iter_lines():
            if line.startswith("event:"):
                kind = line.removeprefix("event:").strip()
            elif line.startswith("data:"):
                events.append((kind, json.loads(line.removeprefix("data:"))))
    return events


def wait_for(condition, timeout=2.0):
    end = time.monotonic() + timeout
    while not condition():
        assert time.monotonic() < end, "timed out"
        time.sleep(0.01)


def test_a_play_out_that_ends_starts_no_review_until_the_player_requests_one(client, backend):
    s = play(client, SCHOLAR)
    assert s["outcome"]["reason"] == "checkmate"
    assert s["reviewId"] is None
    assert client.get("/api/review", params={"tab": "t"}).status_code == 404
    assert backend.started == []

    s = post(client, "review/request").json()

    assert s["reviewId"]
    assert s["outcome"]["reason"] == "checkmate"
    events = stream(client)
    # Progress while the review runs, then every evaluation and move together, then done.
    assert {t for t, _ in events[:-2]} == {"progress"}
    assert [t for t, _ in events[-2:]] == ["results", "done"]
    results = events[-2][1]
    assert [d["ply"] for d in results["positions"]] == list(range(8))
    assert [d["ply"] for d in results["moves"]] == list(range(1, 8))
    assert ("progress", {"done": 8, "total": 8}) in events
    assert client.get("/api/playout", params={"tab": "t"}).json()["reviewId"] == s["reviewId"]


def test_end_starts_no_review_and_a_play_out_in_progress_cannot_request_one(client, backend):
    assert play(client, ["e2e4"])["reviewId"] is None
    assert post(client, "review/request").status_code == 409

    s = post(client, "playout/end").json()

    assert s["reviewId"] is None
    assert client.get("/api/playout", params={"tab": "t"}).json()["reviewId"] is None
    assert backend.started == []


def test_a_second_request_keeps_the_review_that_runs(client, backend):
    play(client, ["e2e4"])
    post(client, "playout/end")
    first = post(client, "review/request").json()["reviewId"]
    assert stream(client)[-1] == ("done", {})

    again = post(client, "review/request").json()["reviewId"]

    assert again == first
    assert [r for r, _, _ in backend.started] == [first]


def test_a_tab_without_a_play_out_cannot_request_a_review(client):
    assert post(client, "review/request", tab="none").status_code == 404


@pytest.mark.parametrize(
    ("path", "body"),
    [
        ("playout/restart", {}),
        ("playout/start", {}),
        ("playout/continue", {"ply": 2}),
        ("review/cancel", {}),
    ],
    ids=["restart", "new play-out", "continue from here", "back to setup"],
)
def test_the_tabs_next_action_cancels_its_review_on_the_backend(path, body):
    backend = FakeBackend(held=True)
    with server(backend) as client:
        play(client, ["e2e4"])
        review = end_and_request(client)
        wait_for(lambda: len(backend.started) == 1)

        r = post(client, path, **body)

        assert r.status_code == 200, r.json()
        assert stream(client)[-1] == ("cancelled", {})
        wait_for(lambda: backend.cancelled == [review])


def test_continue_from_here_reopens_the_play_out(client):
    play(client, ["e2e4", "g1f3"])
    post(client, "playout/end")

    s = post(client, "playout/continue", ply=2).json()

    assert [m["uci"] for m in s["moves"]] == ["e2e4", "e7e5"]
    assert s["outcome"] is None
    assert s["reviewId"] is None
    assert "d2d4" in s["legalMoves"]


def test_a_play_out_that_ends_again_can_request_a_fresh_review(client, backend):
    play(client, ["e2e4"])
    first = end_and_request(client)
    assert stream(client)[-1] == ("done", {})
    post(client, "playout/continue", ply=2)

    assert post(client, "playout/end").json()["reviewId"] is None
    again = post(client, "review/request").json()["reviewId"]

    assert again not in (None, first)
    assert stream(client)[-1] == ("done", {})
    assert [r for r, _, _ in backend.started] == [first, again]


def test_a_failed_review_is_not_brought_back_when_the_play_out_ends_again():
    backend = FakeBackend(fail=True)
    with server(backend) as client:
        play(client, ["e2e4"])
        first = end_and_request(client)
        assert stream(client)[-1][0] == "failed"
        post(client, "playout/continue", ply=2)
        backend.fail = False

        assert post(client, "playout/end").json()["reviewId"] is None
        again = post(client, "review/request").json()["reviewId"]

        assert again not in (None, first)
        assert stream(client)[-1] == ("done", {})


def test_continue_from_a_position_with_maia_to_move_is_refused(client):
    play(client, ["e2e4"])
    post(client, "playout/end")
    r = post(client, "playout/continue", ply=1)
    assert r.status_code == 409


def test_positions_say_where_the_player_can_continue(client):
    play(client, ["e2e4"])
    before = post(client, "playout/end").json()
    assert [p["canContinue"] for p in before["positions"]] == [True, False, True]
    s = play(client, SCHOLAR)  # a new play-out, ended by mate with Black to move
    assert [p["canContinue"] for p in s["positions"]] == [
        True,
        False,
        True,
        False,
        True,
        False,
        True,
        False,
    ]


def test_retry_runs_a_failed_review_again():
    backend = FakeBackend(fail=True)
    with server(backend) as client:
        play(client, ["e2e4"])
        first = end_and_request(client)
        assert stream(client)[-1] == ("failed", {"message": "Stockfish stopped during the review."})
        backend.fail = False

        s = post(client, "review/retry").json()

        assert s["reviewId"] not in (None, first)
        assert stream(client)[-1] == ("done", {})
        assert post(client, "review/retry").status_code == 409


def test_stopping_the_server_cancels_its_review_on_the_backend():
    backend = FakeBackend(held=True)
    with server(backend) as client:
        play(client, ["e2e4"])
        review = end_and_request(client)
        wait_for(lambda: len(backend.started) == 1)
    assert backend.cancelled == [review]
