# The public server's image: the page, the public server, torch's CPU build, and the Maia3-23M
# weights at the pinned revision, for x86-64. It builds from this folder alone, so it holds only
# the public code. The source is copied in at build time, with no mounts.
#
#   docker build --platform linux/amd64 -t chess-opening-plans .
#   docker run -p 8000:8000 chess-opening-plans
#
# Without POS_CHESS_BACKEND_URL and POS_CHESS_BACKEND_TOKEN the server runs play-outs, and the
# page shows reviews and speedrun games as unavailable.

# The page, built with the versions package-lock.json pins.
FROM node:24-bookworm AS page
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
COPY scripts ./scripts
RUN npm ci
COPY web ./web
RUN npm run build

# The Python environment from uv.lock. maia3 comes from a git repository, so this stage has git.
FROM python:3.12-slim-trixie AS python
COPY --from=ghcr.io/astral-sh/uv:0.13.8 /uv /usr/local/bin/uv
# Debian's mirror over HTTPS: on one development PC plain HTTP downloads stalled for a minute at
# a time, outside Docker too, and HTTPS ones did not.
RUN sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources \
    && apt-get update \
    && apt-get install -y --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/*
# The image's own Python 3.12, compiled bytecode, and files copied out of uv's cache, so the
# environment can move to the next stage without the cache.
ENV UV_PYTHON_DOWNLOADS=never UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy
WORKDIR /app
COPY pyproject.toml uv.lock ./
# The dependencies first, so a change to the source leaves this layer, with torch, as it was.
RUN uv sync --frozen --no-dev --no-install-project
COPY src ./src
RUN uv sync --frozen --no-dev --no-editable

# What the site runs.
FROM python:3.12-slim-trixie
RUN useradd --create-home --uid 1000 app
WORKDIR /app
COPY --from=python /app/.venv /app/.venv
COPY --from=page /app/web/static /app/web/static
# The weights go into the image, so the site starts without Hugging Face and each deploy runs the
# weights it was built with. `prepare` finds the page built and fetches only the weights.
# OMP_NUM_THREADS=1 gives torch one thread, which the e2-micro's 0.25 vCPU calls for.
ENV PATH=/app/.venv/bin:$PATH \
    POS_CHESS_WEB_DIR=/app/web/static \
    HF_HOME=/app/hf \
    OMP_NUM_THREADS=1 \
    PYTHONUNBUFFERED=1
RUN chess-opening-plans prepare
ENV HF_HUB_OFFLINE=1
USER app
EXPOSE 8000
CMD ["chess-opening-plans", "serve", "--host", "0.0.0.0", "--port", "8000"]
