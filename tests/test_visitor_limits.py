"""VisitorLimits on its own: what holds while the backend has not answered yet."""

import asyncio

from chess_opening_plans.limits import VisitorLimits


def test_a_request_during_the_first_read_of_the_limits_meets_the_defaults():
    async def run():
        answered = asyncio.Event()

        async def settings() -> dict:
            await answered.wait()  # the backend is slow to answer the first time
            return {}

        limits = VisitorLimits(settings, lambda: 1000.0)
        first = asyncio.create_task(limits.maia_move("203.0.113.7"))
        await asyncio.sleep(0)
        await limits.maia_move("203.0.113.8")  # during the first read
        answered.set()
        await first

    asyncio.run(run())
