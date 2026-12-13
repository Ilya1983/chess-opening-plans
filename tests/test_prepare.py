import logging
import os
from pathlib import Path
from types import SimpleNamespace

import pytest

from chess_opening_plans import prepare
from chess_opening_plans.prepare import PrepareError


def touch(path: Path, mtime: float, text: str = "x") -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    os.utime(path, (mtime, mtime))
    return path


def built_page(root: Path, built_at: float = 2000.0, src_at: float = 1000.0) -> Path:
    web = root / "web"
    touch(web / "src" / "main.ts", src_at)
    touch(web / "static" / "js" / "main.js", built_at)
    touch(web / "static" / "vendor" / "chessground" / "chessground.js", built_at)
    touch(web / "static" / "fonts" / "font.woff2", built_at)
    for name in ["package.json", "package-lock.json", "tsconfig.json"]:
        touch(root / name, src_at)
    return web / "static"


# The page


def test_a_page_built_after_its_sources_is_fresh(tmp_path):
    assert not prepare.page_needs_build(built_page(tmp_path))


def test_a_missing_build_needs_building(tmp_path):
    web = built_page(tmp_path)
    (web / "js" / "main.js").unlink()
    assert prepare.page_needs_build(web)


def test_missing_vendored_files_need_building(tmp_path):
    web = built_page(tmp_path)
    (web / "vendor" / "chessground" / "chessground.js").unlink()
    assert prepare.page_needs_build(web)


def test_a_source_newer_than_the_build_needs_building(tmp_path):
    web = built_page(tmp_path)
    touch(tmp_path / "web" / "src" / "setup.ts", 3000.0)
    assert prepare.page_needs_build(web)


def test_vendored_files_keep_their_package_time_and_do_not_force_a_build(tmp_path):
    # The vendor step copies chessground with its modification time from `npm ci`, which is
    # older than any later edit to the sources. The page build that follows is what counts.
    web = built_page(tmp_path, built_at=3000.0, src_at=2000.0)
    chessground = web / "vendor" / "chessground" / "chessground.js"
    os.utime(chessground, (1000.0, 1000.0))
    assert not prepare.page_needs_build(web)


def test_a_newer_lockfile_needs_building(tmp_path):
    web = built_page(tmp_path)
    touch(tmp_path / "package-lock.json", 3000.0)
    assert prepare.page_needs_build(web)


def test_a_failed_build_leaves_no_output_behind(tmp_path, monkeypatch):
    web = built_page(tmp_path)
    touch(tmp_path / "web" / "src" / "setup.ts", 3000.0)

    def failing_npm(args, cwd):
        raise PrepareError("Building the page failed.")

    monkeypatch.setattr(prepare, "_npm", failing_npm)
    with pytest.raises(PrepareError):
        prepare.build_page(web)
    assert not (web / "js").exists()


def test_a_page_build_without_node_names_the_version_to_install(tmp_path, monkeypatch):
    web = built_page(tmp_path)
    touch(tmp_path / "web" / "src" / "setup.ts", 3000.0)
    monkeypatch.setattr(prepare.shutil, "which", lambda name: None)
    with pytest.raises(PrepareError, match="Building the page needs Node 24 or newer"):
        prepare.build_page(web)


# Maia


def http_download(repo, filename, *, revision, tqdm_class):
    """huggingface_hub's plain HTTP download: one bar for the bytes received."""
    with tqdm_class(total=92_000_000, desc=filename) as bar:
        for _ in range(4):
            bar.update(23_000_000)
    return "path"


def xet_reports(filename, total, tqdm_class, reports):
    """Send (bytes written, bytes transferred) reports through huggingface_hub's Xet reporter,
    which makes a second bar for the bytes transferred unless the bar class can count both."""
    from huggingface_hub.utils._xet_progress_reporting import XetDownloadProgressReporter

    reporter = XetDownloadProgressReporter(
        reconstruction_desc=filename, total=total, log_level=logging.INFO, tqdm_class=tqdm_class
    )
    for written, transferred in reports:
        reporter.update_progress(
            SimpleNamespace(
                total_bytes=total,
                total_bytes_completed=written,
                total_bytes_completion_rate=None,
                total_transfer_bytes_completed=transferred,
                total_transfer_bytes_completion_rate=None,
            )
        )
    reporter.close()


def xet_download(repo, filename, *, revision, tqdm_class):
    """huggingface_hub's Xet download, which the pinned weights take."""
    mb = 1_000_000
    reports = [(20 * mb, 10 * mb), (40 * mb, 30 * mb), (60 * mb, 40 * mb), (92 * mb, 73 * mb)]
    xet_reports(filename, 92 * mb, tqdm_class, reports)
    return "path"


@pytest.mark.parametrize("fake_download", [http_download, xet_download])
def test_the_maia_download_prints_one_progress_line(fake_download, monkeypatch, capsys):
    import huggingface_hub

    monkeypatch.setattr(prepare, "maia_cached", lambda: False)
    monkeypatch.setattr(huggingface_hub, "hf_hub_download", fake_download)
    prepare.fetch_maia()
    out = capsys.readouterr().out
    lines = out.split("\n")
    assert lines[1:] == [""]  # one line, ended once
    assert lines[0].split("\r")[-1] == "Maia-3 23M weights: 92 of 92 MB"


def test_the_maia_progress_line_moves_with_the_bytes_transferred(monkeypatch, capsys):
    """The shape of a real download of the pinned weights: 532 transfer reports over 57 seconds
    with no bytes written, adding up to less than the file size, then one report of the whole
    file written."""
    import huggingface_hub
    import tqdm.std

    clock = SimpleNamespace(t=1000.0)
    monkeypatch.setattr(tqdm.std, "time", lambda: clock.t)
    size, transferred, count = 91_799_307, 86_493_352, 532

    def reports():
        for i in range(1, count + 1):
            clock.t += 57.2 / count
            yield 0, transferred * i // count
        yield size, transferred

    def real_shaped_download(repo, filename, *, revision, tqdm_class):
        xet_reports(filename, size, tqdm_class, reports())
        return "path"

    monkeypatch.setattr(prepare, "maia_cached", lambda: False)
    monkeypatch.setattr(huggingface_hub, "hf_hub_download", real_shaped_download)
    prepare.fetch_maia()
    lines = capsys.readouterr().out.split("\n")
    assert lines[1:] == [""]  # one line, ended once
    frames = [f for f in lines[0].split("\r") if f]
    shown = [int(f.removeprefix("Maia-3 23M weights: ").split()[0]) for f in frames]
    assert shown == sorted(shown)
    assert len(set(shown) & set(range(1, 92))) >= 50  # it moves through the download
    assert max(shown[:-1]) == 86  # the transfer bytes, until the last report
    assert frames[-1] == "Maia-3 23M weights: 92 of 92 MB"
    assert len(frames) < 200  # redrawn about twice a second, not on every report
