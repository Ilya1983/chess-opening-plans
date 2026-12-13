"""The limits per visitor that "Limits for a public site" settled. The visitor is the IP address,
and each one's counters live in this server's memory only: no address is written to a file, a log,
or the settings store, and a restart forgets them all.

The numbers are settings of the private backend, which GET /limits gives. This server asks for them
again at most once a minute, so a change to the settings applies without a deploy."""

import contextlib
import ipaddress
import math
from collections import deque
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, fields

from fastapi import Request

from chess_opening_plans.backend import BackendUnavailable
from chess_opening_plans.config import Network
from chess_opening_plans.playout import CannotDoThat
from chess_opening_plans.review import Review

# How long the numbers from the backend hold before this server asks for them again.
REFRESH_SECONDS = 60.0
HOUR = 3600.0


@dataclass(frozen=True)
class Limits:
    """The numbers, by the names of the backend's settings. The defaults are the backend's own,
    in its `limits.py`, and hold until it first answers."""

    maiaMovesPerMinute: float = 120  # requests per visitor that make Maia move
    maiaMoveBurst: int = 20
    playoutsPerHour: int = 60  # new play-outs per visitor
    reviewCooldownSeconds: float = 120  # between one visitor's review requests
    longestReview: int = 150  # positions
    playoutsKept: int = 1000  # in memory, the one idle longest dropped first

    @classmethod
    def of(cls, settings: dict) -> "Limits":
        """The limits the backend gives. A 0 allows none. A number it leaves out, or gives as no
        number or below 0, keeps its default here."""
        names = {f.name for f in fields(cls)}
        return cls(**{k: v for k, v in settings.items() if k in names and _count(v)})


def _count(value: object) -> bool:
    """Whether a setting's value is a number that can be a limit: 0 or more, and no bool."""
    return isinstance(value, int | float) and not isinstance(value, bool) and value >= 0


class OverLimit(Exception):
    """The visitor asked past a limit. The message is meant for the visitor, and `retry_after` is
    how many seconds they wait."""

    def __init__(self, message: str, retry_after: float):
        super().__init__(message)
        self.retry_after = retry_after


def visitor_of(request: Request, trusted: tuple[Network, ...]) -> str:
    """The visitor's address: the one the trusted proxy names last in X-Forwarded-For, when the
    request comes from that proxy, and the address the request comes from otherwise."""
    peer = request.client.host if request.client else ""
    if not _in(peer, trusted):
        return peer
    forwarded = ",".join(request.headers.getlist("x-forwarded-for")).split(",")[-1].strip()
    try:
        return str(ipaddress.ip_address(forwarded))
    except ValueError:
        return peer


def _in(address: str, networks: tuple[Network, ...]) -> bool:
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return False
    return any(ip in n for n in networks)


@dataclass
class _Bucket:
    tokens: float
    at: float


@dataclass
class _ReviewRequest:
    """A visitor's last request that started a review, and that review."""

    at: float
    review: Review


class VisitorLimits:
    """Each visitor's counters, checked against the limits `settings` gives."""

    def __init__(self, settings: Callable[[], Awaitable[dict]], clock: Callable[[], float]):
        self._settings = settings
        self._clock = clock
        self._limits = Limits()  # the defaults, until the backend first answers
        self._read_at = -math.inf
        self._buckets: dict[str, _Bucket] = {}
        self._playouts: dict[str, deque[float]] = {}  # when each new play-out of the last hour came
        self._reviews: dict[str, _ReviewRequest] = {}
        self._swept_at = -math.inf

    def __len__(self) -> int:
        """How many visitors have counters now."""
        return len(self._buckets.keys() | self._playouts.keys() | self._reviews.keys())

    async def current(self) -> Limits:
        """The limits now, asked of the backend at most once a minute. When it does not answer,
        the last ones it gave hold, or the defaults before it has given any."""
        now = self._clock()
        if now - self._read_at >= REFRESH_SECONDS:
            self._read_at = now
            with contextlib.suppress(BackendUnavailable):  # the last limits hold
                self._limits = Limits.of(await self._settings())
        if now - self._swept_at >= REFRESH_SECONDS:
            self._swept_at = now
            self._forget(self._limits, now)
        return self._limits

    def _forget(self, limits: Limits, now: float) -> None:
        """Drops the counters that hold nothing back any more, so a bot that comes from many
        addresses leaves nothing behind once its limits have passed."""
        rate = limits.maiaMovesPerMinute / 60
        for visitor, bucket in list(self._buckets.items()):
            if bucket.tokens + (now - bucket.at) * rate >= limits.maiaMoveBurst:  # full again
                del self._buckets[visitor]
        for visitor, starts in list(self._playouts.items()):
            if not starts or now - starts[-1] >= HOUR:
                del self._playouts[visitor]
        for visitor, last in list(self._reviews.items()):
            running = last.review.status in ("queued", "running")
            if not running and now - last.at >= limits.reviewCooldownSeconds:
                del self._reviews[visitor]

    async def maia_move(self, visitor: str) -> None:
        """Counts a request that makes Maia move: a move, a reroll, or a level change."""
        limits = await self.current()
        now = self._clock()
        rate = limits.maiaMovesPerMinute / 60
        bucket = self._buckets.get(visitor) or _Bucket(limits.maiaMoveBurst, now)
        bucket.tokens = min(limits.maiaMoveBurst, bucket.tokens + (now - bucket.at) * rate)
        bucket.at = now
        self._buckets[visitor] = bucket
        if bucket.tokens < 1:
            raise OverLimit(
                "Too many moves in a short time. Slow down and try again shortly.",
                # With no moves a minute, the soonest the setting can change.
                (1 - bucket.tokens) / rate if rate > 0 else REFRESH_SECONDS,
            )
        bucket.tokens -= 1

    async def new_playout(self, visitor: str) -> None:
        """Counts a new play-out: a start or a restart."""
        limits = await self.current()
        now = self._clock()
        starts = self._playouts.setdefault(visitor, deque())
        while starts and now - starts[0] >= HOUR:
            starts.popleft()
        allowed = int(limits.playoutsPerHour)
        if len(starts) >= allowed:
            raise OverLimit(
                "Too many new play-outs in an hour. Slow down and try again shortly.",
                # With none an hour, the soonest the setting can change.
                starts[len(starts) - allowed] + HOUR - now if allowed > 0 else REFRESH_SECONDS,
            )
        starts.append(now)

    async def review_request(self, visitor: str, positions: int) -> None:
        """Checks a request for a new review of a play-out of `positions` positions: one review
        per visitor waits or runs at a time, a cool-down follows each request that started one,
        and a play-out longer than the longest review gets none."""
        limits = await self.current()
        if positions > limits.longestReview:
            raise CannotDoThat(
                f"This play-out has {positions} positions. "
                f"Reviews take at most {limits.longestReview}."
            )
        last = self._reviews.get(visitor)
        if last is None:
            return
        wait = last.at + limits.reviewCooldownSeconds - self._clock()
        if last.review.status in ("queued", "running"):
            raise OverLimit(
                "Your review of another play-out is still running. Try again shortly, once it "
                "has ended.",
                max(wait, 10),
            )
        if wait > 0:
            raise OverLimit(
                "You can request one review every "
                f"{_duration(limits.reviewCooldownSeconds)}. Try again shortly.",
                wait,
            )

    def review_started(self, visitor: str, review: Review) -> None:
        """Records a request that started a review, which the cool-down counts from."""
        self._reviews[visitor] = _ReviewRequest(self._clock(), review)

    async def next_review(self, visitor: str) -> float | None:
        """The seconds left until the visitor can request a review again, or None when they can
        now."""
        last = self._reviews.get(visitor)
        if last is None:
            return None
        left = last.at + (await self.current()).reviewCooldownSeconds - self._clock()
        return left if left > 0 else None


def _duration(seconds: float) -> str:
    """Such as "2 minutes", "1 minute", or "90 seconds"."""
    if seconds % 60 == 0:
        minutes = int(seconds // 60)
        return f"{minutes} minute{'s' if minutes != 1 else ''}"
    return f"{int(seconds)} seconds"
