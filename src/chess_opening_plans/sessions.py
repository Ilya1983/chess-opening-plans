"""Play-outs kept in memory per browser tab, dropped after 24 idle hours, or sooner when a cap on
how many are kept is reached."""

import time
from collections.abc import Callable

IDLE_LIMIT_SECONDS = 24 * 60 * 60


class SessionStore[T]:
    def __init__(
        self, clock: Callable[[], float] = time.monotonic, idle_limit: float = IDLE_LIMIT_SECONDS
    ):
        self._clock = clock
        self._idle_limit = idle_limit
        self._entries: dict[str, tuple[T, float]] = {}

    def put(self, tab_id: str, value: T, keep: int | None = None) -> None:
        """Keeps the tab's value. With `keep`, a new tab past that many entries drops the entry
        idle longest first."""
        self._expire()
        if keep is not None and tab_id not in self._entries:
            while self._entries and len(self._entries) >= keep:
                del self._entries[min(self._entries, key=lambda k: self._entries[k][1])]
        self._entries[tab_id] = (value, self._clock())

    def get(self, tab_id: str) -> T | None:
        """The tab's value, or None. Reading counts as use and resets the idle timer."""
        self._expire()
        entry = self._entries.get(tab_id)
        if entry is None:
            return None
        self._entries[tab_id] = (entry[0], self._clock())
        return entry[0]

    def values(self) -> list[T]:
        """Every value kept now. Reading them counts as no use."""
        self._expire()
        return [value for value, _ in self._entries.values()]

    def __len__(self) -> int:
        self._expire()
        return len(self._entries)

    def _expire(self) -> None:
        now = self._clock()
        stale = [k for k, (_, t) in self._entries.items() if now - t > self._idle_limit]
        for k in stale:
            del self._entries[k]
