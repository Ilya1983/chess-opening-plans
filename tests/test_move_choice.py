import random

import pytest

from chess_opening_plans.move_choice import choose_move


def test_sampling_follows_the_probabilities_of_every_move():
    probs = {"e2e4": 0.6, "d2d4": 0.3, "a2a3": 0.1}
    rng = random.Random(1)
    counts = dict.fromkeys(probs, 0)
    for _ in range(5000):
        counts[choose_move(probs, tried=set(), rng=rng)] += 1
    assert counts["e2e4"] / 5000 == pytest.approx(0.6, abs=0.03)
    assert counts["a2a3"] / 5000 == pytest.approx(0.1, abs=0.02)


def test_a_rare_move_under_two_percent_can_be_played():
    probs = {"e2e4": 0.99, "g1h3": 0.01}
    rng = random.Random(4)
    picks = [choose_move(probs, tried=set(), rng=rng) for _ in range(2000)]
    assert 5 <= picks.count("g1h3") <= 40


def test_moves_already_tried_in_the_position_are_skipped():
    probs = {"e2e4": 0.6, "d2d4": 0.3, "g1f3": 0.1}
    rng = random.Random(2)
    picks = {choose_move(probs, tried={"e2e4", "d2d4"}, rng=rng) for _ in range(50)}
    assert picks == {"g1f3"}


def test_when_every_move_was_tried_all_moves_are_open_again():
    probs = {"e2e4": 0.6, "d2d4": 0.4}
    rng = random.Random(3)
    picks = {choose_move(probs, tried={"e2e4", "d2d4"}, rng=rng) for _ in range(50)}
    assert picks == {"e2e4", "d2d4"}


def test_moves_with_zero_probability_are_still_drawn_when_nothing_else_is_left():
    probs = {"e2e4": 1.0, "a2a3": 0.0}
    assert choose_move(probs, tried={"e2e4"}, rng=random.Random(5)) == "a2a3"
