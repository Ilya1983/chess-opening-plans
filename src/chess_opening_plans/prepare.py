"""`chess-opening-plans prepare`: build the page and fetch the Maia weights, only when missing.

Every step leaves nothing half-written: huggingface_hub moves the weights into its cache only once
they are complete, and a failed page build deletes its output so the next run rebuilds.
"""

import shutil
import subprocess
import sys
from pathlib import Path

from chess_opening_plans.config import MAIA_FILE, MAIA_REPO, MAIA_REVISION, Config

__all__ = ["PrepareError", "prepare"]

AGAIN = "Run the command again"


class PrepareError(Exception):
    """A step failed. The message says what failed and what to do."""


# The page


def _project_root(web_dir: Path) -> Path:
    """The folder that holds package.json: two levels above web/static."""
    return web_dir.parent.parent


def _main_js(web_dir: Path) -> Path:
    return web_dir / "js" / "main.js"


def page_built(web_dir: Path) -> bool:
    fonts = web_dir / "fonts"
    vendored = web_dir / "vendor" / "chessground" / "chessground.js"
    return (
        _main_js(web_dir).exists() and vendored.exists() and fonts.is_dir() and any(fonts.iterdir())
    )


def page_needs_build(web_dir: Path) -> bool:
    """True when the page is missing or older than its sources, the lockfile, or the build setup.

    The build's age is the age of main.js, which `tsc` writes after the vendor step. The vendored
    files keep the modification time they had in node_modules, so they cannot date the build.
    """
    if not page_built(web_dir):
        return True
    root = _project_root(web_dir)
    sources = [p for p in (root / "web" / "src").rglob("*") if p.is_file()]
    sources += [
        p
        for p in (
            root / "package.json",
            root / "package-lock.json",
            root / "tsconfig.json",
            root / "scripts" / "vendor.mjs",
        )
        if p.exists()
    ]
    if not sources:
        return False
    newest_source = max(p.stat().st_mtime for p in sources)
    return newest_source > _main_js(web_dir).stat().st_mtime


def _npm(args: list[str], cwd: Path) -> None:
    npm = shutil.which("npm")
    if npm is None:
        raise PrepareError(
            "Building the page needs Node 24 or newer. Install it from https://nodejs.org and "
            f"{AGAIN.lower()}."
        )
    result = subprocess.run([npm, *args], cwd=cwd)
    if result.returncode != 0:
        raise PrepareError(
            f"Building the page failed: `npm {' '.join(args)}` exited with code "
            f"{result.returncode}. Fix the error above and {AGAIN.lower()}."
        )


def build_page(web_dir: Path) -> None:
    """Install the page's packages when needed, then build it. A failure deletes the output."""
    root = _project_root(web_dir)
    installed = root / "node_modules" / ".package-lock.json"
    lock = root / "package-lock.json"
    print("Building the page…", flush=True)
    try:
        if not installed.exists() or (
            lock.exists() and lock.stat().st_mtime > installed.stat().st_mtime
        ):
            _npm(["ci"], root)
        _npm(["run", "build"], root)
    except PrepareError:
        shutil.rmtree(web_dir / "js", ignore_errors=True)
        raise


# Downloads


def _mb(n: int) -> int:
    return round(n / 1_000_000)


def _progress(label: str, done: int, total: int) -> str:
    of = f" of {_mb(total)}" if total else ""
    return f"{label}: {_mb(done)}{of} MB"


# Maia


def maia_cached() -> bool:
    from huggingface_hub import try_to_load_from_cache

    return isinstance(try_to_load_from_cache(MAIA_REPO, MAIA_FILE, revision=MAIA_REVISION), str)


MAIA_LABEL = "Maia-3 23M weights"


def fetch_maia() -> None:
    """Download the pinned Maia3-23M weights into the Hugging Face cache, unless already there.

    huggingface_hub writes to an incomplete file and moves it into the cache only once complete.
    """
    if maia_cached():
        return
    import huggingface_hub
    from tqdm import tqdm

    class Progress(tqdm):
        """huggingface_hub's progress bar, drawn as one line that counts megabytes.

        The pinned weights come through Xet, whose reporter makes a second bar for the bytes
        transferred unless the bar class takes them itself. Xet reports bytes written only once,
        at the end, so the line shows the bytes transferred until then. Those add up to less
        than the file size, and the final bytes-written report sets the line to the full size.
        """

        def __init__(self, *args, **kwargs):
            self.transferred = 0  # before tqdm's __init__, which draws the line
            kwargs.update(file=sys.stdout, mininterval=0.5, disable=False)
            super().__init__(*args, **kwargs)

        def update_transfer(self, n: float | None = 1) -> None:
            self.transferred += int(n or 0)
            now = self._time()
            if now - self.last_print_t >= self.mininterval:
                self.last_print_t = now
                self.refresh()

        def set_transfer_postfix_str(self, s: str = "", refresh: bool = True) -> None:
            pass

        def display(self, msg=None, pos=None):
            total = int(self.total or 0)
            done = max(int(self.n), self.transferred)
            self.fp.write(f"\r{_progress(MAIA_LABEL, min(done, total) if total else done, total)}")
            self.fp.flush()
            return True

    try:
        huggingface_hub.hf_hub_download(
            MAIA_REPO, MAIA_FILE, revision=MAIA_REVISION, tqdm_class=Progress
        )
    except Exception as exc:  # network, HTTP, or disk errors from huggingface_hub
        raise PrepareError(f"Maia weights download failed: {exc}. {AGAIN} when online.") from exc


# The whole step


def prepare(config: Config) -> None:
    if page_needs_build(config.web_dir):
        build_page(config.web_dir)
    fetch_maia()
