"""The public server's side of the private backend's API: the speedrun games, the review's
Stockfish work, whether reviews are open, and the limits. The backend answers only requests with
the shared token, which this client sends with each one."""

import json
from collections.abc import AsyncIterator, Sequence
from typing import Protocol

import httpx2


class BackendUnavailable(Exception):
    """The backend did not answer, or answered with an error of its own."""


class BackendRefused(Exception):
    """The backend refused the request as it was asked, such as a position that is no FEN. The
    message is the backend's, meant for the player."""


class Backend(Protocol):
    async def speedrun_games(self, fens: Sequence[str], color: str) -> dict:
        """The speedrun games that reached each position, in the page's answer shape."""
        ...

    async def reviews_open(self) -> bool: ...

    async def limits(self) -> dict: ...

    def review(
        self, review_id: str, start_fen: str, moves: Sequence[str]
    ) -> AsyncIterator[tuple[str, dict]]:
        """The review's Stockfish work as (event, data), up to its last event."""
        ...

    async def cancel_review(self, review_id: str) -> None: ...

    async def aclose(self) -> None: ...


class HttpBackend:
    """The backend at `url`, reached over HTTP."""

    def __init__(self, url: str, token: str) -> None:
        self._client = httpx2.AsyncClient(
            base_url=url,
            headers={"Authorization": f"Bearer {token}"},
            # A review's stream waits as long as the review runs, so reads have no limit.
            timeout=httpx2.Timeout(10.0, read=None),
        )

    async def _call(self, method: str, path: str, body: dict | None = None) -> dict:
        try:
            r = await self._client.request(method, path, json=body)
        except httpx2.HTTPError as exc:
            raise BackendUnavailable(str(exc)) from exc
        return _answer(r.status_code, r.content)

    async def speedrun_games(self, fens: Sequence[str], color: str) -> dict:
        return await self._call("POST", "/speedrun/games", {"fens": list(fens), "color": color})

    async def reviews_open(self) -> bool:
        return bool((await self._call("GET", "/reviews/open"))["open"])

    async def limits(self) -> dict:
        return await self._call("GET", "/limits")

    async def review(
        self, review_id: str, start_fen: str, moves: Sequence[str]
    ) -> AsyncIterator[tuple[str, dict]]:
        body = {"id": review_id, "startFen": start_fen, "moves": list(moves)}
        try:
            async with self._client.stream("POST", "/reviews", json=body) as r:
                if r.status_code != 200:
                    _answer(r.status_code, await r.aread())
                kind = "message"
                async for line in r.aiter_lines():
                    if line.startswith("event:"):
                        kind = line.removeprefix("event:").strip()
                    elif line.startswith("data:"):
                        yield kind, json.loads(line.removeprefix("data:"))
                        kind = "message"
        except httpx2.HTTPError as exc:
            raise BackendUnavailable(str(exc)) from exc

    async def cancel_review(self, review_id: str) -> None:
        await self._call("POST", f"/reviews/{review_id}/cancel")

    async def aclose(self) -> None:
        await self._client.aclose()


def _answer(status: int, content: bytes) -> dict:
    try:
        data = json.loads(content)
    except ValueError:
        data = {}
    if status == 400:
        raise BackendRefused(str(data.get("detail", "The backend refused the request.")))
    if status != 200:
        raise BackendUnavailable(f"The backend answered {status}: {data.get('detail', '')}")
    return data
