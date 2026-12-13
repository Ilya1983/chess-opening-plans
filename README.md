# Chess Opening Plans

Get used to the middlegames your openings lead to. Play them out against Maia, an engine that plays like human players of your rating. This repo holds the page and the public server of the site: setup, the play-outs, and Maia.

Copyright (C) 2026 Ilya Goldstein

This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version (AGPL-3.0-or-later). The license is in [LICENSE](LICENSE).

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU Affero General Public License for more details.

## What a clone runs

A clone of this repo plays out positions against Maia. Reviews and speedrun games need a backend this repo does not hold. It runs Stockfish for the reviews and keeps the index of the speedrun videos' games. Without it, the page shows reviews and speedrun games as unavailable. With `POS_CHESS_BACKEND_URL` and `POS_CHESS_BACKEND_TOKEN` set, the public server calls the backend at that URL with that token.

Each deploy of the site replaces this repo's tree with the code the site runs, as one commit, so a pull request cannot be merged here.

## Build and run

Install once:

- **uv**: `winget install astral-sh.uv` on Windows, `curl -LsSf https://astral.sh/uv/install.sh | sh` on Linux, or `pip install uv`. uv installs Python 3.12 if it is missing.
- **Node 24 or newer**, from https://nodejs.org. It builds the page.
- **Git**, which uv uses to install maia3 from its repo.

Then:

```
git clone https://github.com/Ilya1983/chess-opening-plans.git
cd chess-opening-plans
uv run chess-opening-plans
```

Open http://127.0.0.1:8000 when it prints `Ready at http://127.0.0.1:8000`.

The first run installs the Python dependencies, builds the page with `npm ci` and `npm run build`, and downloads the Maia-3 weights (92 MB) from Hugging Face at a pinned revision. Later runs start in a few seconds.

- `uv run chess-opening-plans prepare` builds the page and downloads the weights, doing only what is missing.
- `uv run chess-opening-plans serve` starts the server, and refuses to start when `prepare` has not run.
- `--port` and `--host` choose where it listens. Ctrl+C stops it.

On Linux, uv installs torch's CPU build from PyTorch's own index, so the server needs no GPU.

The `Dockerfile` builds the site's image of the public server for x86-64:

```
docker build --platform linux/amd64 -t chess-opening-plans .
docker run -p 8000:8000 chess-opening-plans
```

The tests: `uv run pytest` for the server and `npm test` for the page's modules.

## Credits

- **Maia-3**, by the Computational Social Science Lab at the University of Toronto, under the AGPL-3.0. The server installs maia3 from the fork https://github.com/Ilya1983/maia3 at commit `1e13597`, a copy of https://github.com/CSSLab/maia3. The weights are `UofTCSSLab/Maia3-23M` on Hugging Face at revision `51a0145`.
- **chessground** 10.5.0, the board, by Lichess, under the GPL-3.0-or-later. The page installs `@lichess-org/chessground` 10.5.0 from npm. Its source is at the tag `v10.5.0` of the fork https://github.com/Ilya1983/chessground, a copy of https://github.com/lichess-org/chessground.
- The fonts Atkinson Hyperlegible Next, by the Braille Institute, and Noto Sans Symbols 2, by Google, both under the SIL Open Font License 1.1, from npm's `@fontsource` packages.
- The move and capture sounds, under CC0 1.0. `web/static/sounds/README.txt` names their recordings.
