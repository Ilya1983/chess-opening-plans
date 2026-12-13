"""How Maia picks a move from the model's probabilities ("Maia's strength at a level").

Maia samples among all legal moves in proportion to the model's probabilities at the level, with
no cut-off, so rare moves and blunders appear as often as players of the level play them. Moves
Maia already tried in the position are skipped until every move there has been tried.
"""

import random
from collections.abc import Mapping, Set


def choose_move(probabilities: Mapping[str, float], tried: Set[str], rng: random.Random) -> str:
    """Sample a move not in `tried`; when every move was tried, sample among all of them."""
    pool = [m for m in probabilities if m not in tried] or list(probabilities)
    weights = [probabilities[m] for m in pool]
    if sum(weights) <= 0:
        return max(pool, key=lambda m: probabilities[m])
    return rng.choices(pool, weights=weights, k=1)[0]
