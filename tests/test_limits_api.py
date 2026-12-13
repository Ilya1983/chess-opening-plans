"""The limits per visitor over HTTP, as "Limits for a public site" settled: Maia moves, new
play-outs, and reviews per IP address, the longest play-out reviewed, and the play-outs kept. The
numbers come from the private backend's GET /limits, which a fake answers, and a fake clock stands
in for the time."""

import ipaddress
import random

import pytest
from fastapi.testclient import TestClient

from chess_opening_plans.app import create_app
from chess_opening_plans.config import Config
from fake_backend import FakeBackend
from test_playout_api import FirstLegalModel
from test_review_api import MAIA, SCHOLAR, stream

VISITOR = "203.0.113.7"
CADDY = "172.18.0.1"


class Clock:
    def __init__(self):
        self.now = 1_800_000_000.0

    def __call__(self):
        return self.now


@pytest.fixture
def clock():
    return Clock()


def site(backend, clock, *, limits=True, trusted=()):
    config = Config(limits=limits, trusted_proxies=tuple(ipaddress.ip_network(t) for t in trusted))
    return create_app(config, model=FirstLegalModel(MAIA), backend=backend, clock=clock)


def post(client, path, tab="t", headers=None, **body):
    return client.post(f"/api/{path}", json={"tab": tab, **body}, headers=headers)


def move(client, tab="t", headers=None):
    """1.e4 from the start position, which drops any later moves, so it is always legal."""
    return post(client, "playout/move", tab, headers, uci="e2e4", ply=0)


def test_maia_moves_answer_429_one_past_the_burst_and_pass_once_a_move_refills(clock):
    backend = FakeBackend(limits={"maiaMoveBurst": 3, "maiaMovesPerMinute": 60})
    with TestClient(site(backend, clock), client=(VISITOR, 50000)) as c:
        post(c, "playout/start")
        for _ in range(3):
            assert move(c).status_code == 200
        r = move(c)
        assert r.status_code == 429
        assert "try again shortly" in r.json()["detail"].lower()
        assert r.headers["retry-after"] == "1"
        clock.now += 1  # 60 a minute: one move a second
        assert move(c).status_code == 200
        assert move(c).status_code == 429


def test_a_reroll_and_a_level_change_count_as_maia_moves(clock):
    backend = FakeBackend(limits={"maiaMoveBurst": 3})
    with TestClient(site(backend, clock), client=(VISITOR, 50000)) as c:
        post(c, "playout/start")
        assert move(c).status_code == 200
        assert post(c, "playout/reroll").status_code == 200
        assert post(c, "playout/level", level=1600).status_code == 200
        assert post(c, "playout/level", level=1700).status_code == 429
        assert post(c, "playout/reroll").status_code == 429


def test_without_the_limits_nothing_is_counted(clock):
    backend = FakeBackend(limits={"maiaMoveBurst": 1, "playoutsPerHour": 1})
    with TestClient(site(backend, clock, limits=False), client=(VISITOR, 50000)) as c:
        for tab in ("a", "b", "c"):
            assert post(c, "playout/start", tab).status_code == 200
            for _ in range(3):
                assert move(c, tab).status_code == 200
    assert backend.limits_asked == 0


def test_a_forged_address_header_from_outside_caddy_counts_the_real_address(clock):
    backend = FakeBackend(limits={"maiaMoveBurst": 2})
    app = site(backend, clock, trusted=[CADDY])
    with TestClient(app, client=(VISITOR, 50000)) as c:
        post(c, "playout/start")
        forged = [{"X-Forwarded-For": f"198.51.100.{i}"} for i in range(3)]
        assert move(c, headers=forged[0]).status_code == 200
        assert move(c, headers=forged[1]).status_code == 200
        assert move(c, headers=forged[2]).status_code == 429


def test_behind_caddy_each_address_it_names_is_a_visitor_of_its_own(clock):
    backend = FakeBackend(limits={"maiaMoveBurst": 2})
    app = site(backend, clock, trusted=[CADDY])
    with TestClient(app, client=(CADDY, 50000)) as c:
        post(c, "playout/start")
        # Caddy appends the address it sees to what the visitor sent, so the last one counts.
        one = {"X-Forwarded-For": "10.9.9.9, 198.51.100.1"}
        two = {"X-Forwarded-For": "198.51.100.2"}
        assert move(c, headers=one).status_code == 200
        assert move(c, headers=one).status_code == 200
        assert move(c, headers=one).status_code == 429
        assert move(c, headers=two).status_code == 200
        assert move(c, headers={"X-Forwarded-For": "10.9.9.9, 198.51.100.2"}).status_code == 200
        assert move(c, headers=two).status_code == 429


def test_without_a_trusted_proxy_the_address_header_counts_for_nothing(clock):
    backend = FakeBackend(limits={"maiaMoveBurst": 2})
    with TestClient(site(backend, clock), client=(CADDY, 50000)) as c:
        post(c, "playout/start")
        for i, status in enumerate([200, 200, 429]):
            assert move(c, headers={"X-Forwarded-For": f"198.51.100.{i}"}).status_code == status


def test_new_play_outs_answer_429_one_past_the_hours_count_and_pass_an_hour_after_the_first(clock):
    backend = FakeBackend(limits={"playoutsPerHour": 2})
    with TestClient(site(backend, clock), client=(VISITOR, 50000)) as c:
        first = clock.now
        assert post(c, "playout/start", "a").status_code == 200
        clock.now += 10
        assert post(c, "playout/restart", "a").status_code == 200  # a restart is a new play-out
        clock.now += 10
        r = post(c, "playout/start", "b")
        assert r.status_code == 429
        assert "try again shortly" in r.json()["detail"].lower()
        assert r.headers["retry-after"] == str(3600 - 20)
        assert post(c, "playout/restart", "a").status_code == 429
        clock.now = first + 3600
        assert post(c, "playout/start", "b").status_code == 200
        assert post(c, "playout/start", "c").status_code == 429


def test_a_new_play_out_past_the_ones_kept_drops_the_one_idle_longest(clock):
    backend = FakeBackend(limits={"playoutsKept": 3})
    with TestClient(site(backend, clock), client=(CADDY, 50000)) as c:
        for tab in ("a", "b", "c"):
            assert post(c, "playout/start", tab).status_code == 200
            clock.now += 1
        assert c.get("/api/playout", params={"tab": "a"}).status_code == 200
        clock.now += 1
        assert post(c, "playout/start", "d").status_code == 200
        assert c.get("/api/playout", params={"tab": "b"}).status_code == 404
        for tab in ("a", "c", "d"):
            assert c.get("/api/playout", params={"tab": tab}).status_code == 200


def test_without_the_limits_no_play_out_is_dropped_before_its_idle_hours(clock):
    backend = FakeBackend(limits={"playoutsKept": 1})
    with TestClient(site(backend, clock, limits=False), client=(CADDY, 50000)) as c:
        post(c, "playout/start", "a")
        post(c, "playout/start", "b")
        assert c.get("/api/playout", params={"tab": "a"}).status_code == 200


def mated(client, tab):
    """A play-out of the tab that Scholar's mate ends."""
    post(client, "playout/start", tab)
    for uci in SCHOLAR:
        post(client, "playout/move", tab, uci=uci)


def request(client, tab):
    return post(client, "review/request", tab)


def test_review_requests_answer_429_within_the_cool_down_and_pass_once_it_has_passed(clock):
    backend = FakeBackend(limits={"reviewCooldownSeconds": 120})
    with TestClient(site(backend, clock), client=(VISITOR, 50000)) as c:
        mated(c, "a")
        mated(c, "b")
        first = clock.now
        assert request(c, "a").status_code == 200
        assert stream(c, "a")[-1][0] == "done"
        clock.now += 100
        r = request(c, "b")
        assert r.status_code == 429
        assert "try again shortly" in r.json()["detail"].lower()
        assert r.headers["retry-after"] == "20"
        # The ended play-out says how long until the next review can be requested, in ms.
        s = c.get("/api/playout", params={"tab": "b"}).json()
        assert s["nextReviewIn"] == 20_000
        assert "nextReviewAt" not in s
        clock.now = first + 120
        assert c.get("/api/playout", params={"tab": "b"}).json()["nextReviewIn"] is None
        assert request(c, "b").status_code == 200
        assert len(backend.started) == 2


def test_a_second_request_for_the_review_that_runs_is_no_new_request(clock):
    backend = FakeBackend(held=True, limits={"reviewCooldownSeconds": 120})
    with TestClient(site(backend, clock), client=(VISITOR, 50000)) as c:
        mated(c, "a")
        review_id = request(c, "a").json()["reviewId"]
        clock.now += 10
        r = request(c, "a")  # a double click
        assert r.status_code == 200
        assert r.json()["reviewId"] == review_id
        backend.release()


def test_one_review_per_visitor_waits_or_runs_at_a_time(clock):
    backend = FakeBackend(held=True, limits={"reviewCooldownSeconds": 0})
    with TestClient(site(backend, clock), client=(VISITOR, 50000)) as c:
        mated(c, "a")
        mated(c, "b")
        assert request(c, "a").status_code == 200
        r = request(c, "b")
        assert r.status_code == 429
        assert "try again shortly" in r.json()["detail"].lower()
        backend.release()
        assert stream(c, "a")[-1][0] == "done"
        assert request(c, "b").status_code == 200


def test_a_retry_counts_toward_neither_review_limit(clock):
    backend = FakeBackend(fail=True, limits={"reviewCooldownSeconds": 120})
    with TestClient(site(backend, clock), client=(VISITOR, 50000)) as c:
        mated(c, "a")
        mated(c, "b")
        first = clock.now
        assert request(c, "a").status_code == 200
        assert stream(c, "a")[-1][0] == "failed"
        clock.now += 60
        backend.fail = False
        backend.held = True
        assert post(c, "review/retry", "a").status_code == 200  # inside the cool-down
        clock.now = first + 120  # counted from the request, not the retry
        assert request(c, "b").status_code == 200  # while the retried review runs
        backend.release()


def played(client, tab, color, moves, seed):
    """A play-out of `moves` moves, the player's chosen at random from a seed that reaches that
    many without the game ending, which the play-out then ends."""
    rng = random.Random(seed)
    s = post(client, "playout/start", tab, color=color).json()
    while len(s["moves"]) < moves:
        assert s["outcome"] is None, f"seed {seed} ends the game after {len(s['moves'])} moves"
        s = post(client, "playout/move", tab, uci=rng.choice(s["legalMoves"])).json()
    return post(client, "playout/end", tab).json()


def test_a_play_out_of_151_positions_cannot_be_reviewed_and_one_of_150_can(clock):
    backend = FakeBackend(limits={"maiaMoveBurst": 1000, "reviewCooldownSeconds": 0})
    with TestClient(site(backend, clock), client=(VISITOR, 50000)) as c:
        long = played(c, "long", "white", 150, seed=2)
        assert len(long["positions"]) == 151
        assert long["longestReview"] == 150
        r = request(c, "long")
        assert r.status_code == 409
        assert r.json()["detail"] == "This play-out has 151 positions. Reviews take at most 150."
        assert backend.started == []

        short = played(c, "short", "black", 149, seed=0)
        assert len(short["positions"]) == 150
        assert request(c, "short").status_code == 200


def test_without_the_limits_the_play_out_names_no_limit_on_its_review(clock):
    backend = FakeBackend(limits={"reviewCooldownSeconds": 120, "longestReview": 2})
    with TestClient(site(backend, clock, limits=False), client=(VISITOR, 50000)) as c:
        mated(c, "a")
        mated(c, "b")
        assert request(c, "a").status_code == 200
        s = request(c, "b").json()
        assert s["longestReview"] is None
        assert s["nextReviewIn"] is None


def test_a_changed_setting_applies_within_a_minute_without_a_restart(clock):
    backend = FakeBackend(limits={"longestReview": 5})
    with TestClient(site(backend, clock), client=(VISITOR, 50000)) as c:
        mated(c, "a")  # 8 positions
        assert request(c, "a").status_code == 409
        backend.limits_set["longestReview"] = 150
        clock.now += 59
        assert request(c, "a").status_code == 409
        clock.now += 1
        assert request(c, "a").status_code == 200


def test_the_defaults_hold_until_the_backend_answers_and_its_last_answer_after(clock):
    backend = FakeBackend(reachable=False, limits={"maiaMoveBurst": 2})
    with TestClient(site(backend, clock), client=(VISITOR, 50000)) as c:
        post(c, "playout/start")
        for _ in range(20):  # the default burst
            assert move(c).status_code == 200
        assert move(c).status_code == 429

        backend.reachable = True
        clock.now += 60  # the bucket is full again, and the backend's burst of 2 applies
        assert [move(c).status_code for _ in range(3)] == [200, 200, 429]

        backend.reachable = False
        clock.now += 60
        assert [move(c).status_code for _ in range(3)] == [200, 200, 429]


def test_a_visitors_counters_are_forgotten_once_none_of_them_holds_anything_back(clock):
    backend = FakeBackend(limits={"reviewCooldownSeconds": 120})
    app = site(backend, clock, trusted=[CADDY])
    with TestClient(app, client=(CADDY, 50000)) as c:
        for i in range(5):
            who = {"X-Forwarded-For": f"198.51.100.{i}"}
            post(c, "playout/start", f"t{i}", who)
            move(c, f"t{i}", who)
        mated(c, "a")
        assert request(c, "a").status_code == 200
        assert stream(c, "a")[-1][0] == "done"
        assert len(app.state.limits) == 6
        # The counters are swept once a minute at most.
        clock.now += 3000
        move(c, "t0", {"X-Forwarded-For": "198.51.100.0"})
        assert len(app.state.limits) == 6  # the hour of the first play-outs has not passed
        clock.now += 600
        move(c, "t0", {"X-Forwarded-For": "198.51.100.0"})
        assert len(app.state.limits) == 1  # the one that moved now


def test_no_maia_moves_a_minute_lets_the_burst_through_and_then_none(clock):
    backend = FakeBackend(limits={"maiaMovesPerMinute": 0, "maiaMoveBurst": 2})
    with TestClient(site(backend, clock), client=(VISITOR, 50000)) as c:
        assert post(c, "playout/start").status_code == 200
        assert move(c).status_code == 200
        assert move(c).status_code == 200
        r = move(c)
        assert r.status_code == 429
        assert "try again shortly" in r.json()["detail"].lower()
        assert r.headers["retry-after"] == "60"  # the soonest the setting can change
        clock.now += 3600
        assert move(c).status_code == 429


def test_no_play_outs_an_hour_refuses_every_start(clock):
    backend = FakeBackend(limits={"playoutsPerHour": 0})
    with TestClient(site(backend, clock), client=(VISITOR, 50000)) as c:
        r = post(c, "playout/start")
        assert r.status_code == 429
        assert "try again shortly" in r.json()["detail"].lower()
        assert r.headers["retry-after"] == "60"


def test_a_setting_that_is_no_number_or_below_0_keeps_its_default(clock):
    backend = FakeBackend(limits={"maiaMoveBurst": "20", "playoutsPerHour": -1})
    with TestClient(site(backend, clock), client=(VISITOR, 50000)) as c:
        assert post(c, "playout/start").status_code == 200
        for _ in range(20):  # the default burst
            assert move(c).status_code == 200
        assert move(c).status_code == 429


def test_a_whole_number_given_as_a_float_counts_as_that_number(clock):
    backend = FakeBackend(limits={"playoutsPerHour": 2.0})
    with TestClient(site(backend, clock), client=(VISITOR, 50000)) as c:
        assert post(c, "playout/start", "a").status_code == 200
        assert post(c, "playout/start", "b").status_code == 200
        assert post(c, "playout/start", "c").status_code == 429
