from chess_opening_plans.sessions import SessionStore

DAY = 24 * 60 * 60


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


def test_put_and_get_by_tab_id():
    store = SessionStore(clock=Clock())
    store.put("tab-a", "play-out A")
    store.put("tab-b", "play-out B")
    assert store.get("tab-a") == "play-out A"
    assert store.get("tab-b") == "play-out B"
    assert store.get("tab-c") is None


def test_entries_idle_for_24_hours_are_dropped():
    clock = Clock()
    store = SessionStore(clock=clock)
    store.put("old", 1)
    clock.now += DAY - 1
    store.put("new", 2)
    assert store.get("old") == 1  # reading it counts as use
    clock.now += DAY - 1
    assert len(store) == 2  # both last touched DAY - 1 ago
    clock.now += 2
    assert store.get("new") is None
    assert store.get("old") is None
    assert len(store) == 0


def test_a_new_entry_past_the_cap_drops_the_one_idle_longest():
    clock = Clock()
    store = SessionStore(clock=clock)
    for i in range(1000):
        store.put(f"tab-{i}", i, keep=1000)
        clock.now += 1
    assert store.get("tab-0") == 0  # read now, so tab-1 is the one idle longest
    store.put("tab-1000", 1000, keep=1000)
    assert len(store) == 1000
    assert store.get("tab-1") is None
    assert store.get("tab-0") == 0
    assert store.get("tab-2") == 2
    assert store.get("tab-1000") == 1000


def test_putting_a_kept_entry_again_at_the_cap_drops_nothing():
    store = SessionStore(clock=Clock())
    store.put("a", 1, keep=2)
    store.put("b", 2, keep=2)
    store.put("a", 3, keep=2)  # a restart replaces the tab's play-out
    assert len(store) == 2
    assert store.get("b") == 2


def test_without_a_cap_nothing_is_dropped_before_its_idle_limit():
    store = SessionStore(clock=Clock())
    for i in range(1001):
        store.put(f"tab-{i}", i)
    assert len(store) == 1001
