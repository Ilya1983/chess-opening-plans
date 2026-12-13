"""Where the public server listens, where the page lives, the private backend it calls, whether
it limits each visitor, and the pinned Maia weights `prepare` fetches."""

import ipaddress
import os
from dataclasses import dataclass
from pathlib import Path

type Network = ipaddress.IPv4Network | ipaddress.IPv6Network

# The folder that holds pyproject.toml and package.json.
ROOT = Path(__file__).resolve().parents[2]


@dataclass(frozen=True)
class Config:
    host: str = "127.0.0.1"
    port: int = 8000
    web_dir: Path = ROOT / "web" / "static"
    # The private backend, which answers the speedrun games and runs the review's Stockfish work.
    # Without its URL the server runs play-outs, and reviews and speedrun games are unavailable.
    backend_url: str = ""
    # The token the backend asks of every request.
    backend_token: str = ""
    # The limits per visitor, which the site turns on. On this PC and in the dev container they
    # are off.
    limits: bool = False
    # The proxies, such as Caddy on the site, whose X-Forwarded-For header names the visitor's
    # address. A request from any other address is counted under that address.
    trusted_proxies: tuple[Network, ...] = ()


class ConfigError(ValueError):
    """Settings in the environment that the server cannot use, each named on a line of its own."""


def load_config() -> Config:
    """The defaults, overridden by POS_CHESS_HOST, POS_CHESS_PORT, POS_CHESS_WEB_DIR,
    POS_CHESS_BACKEND_URL, POS_CHESS_BACKEND_TOKEN, POS_CHESS_LIMITS (on or off), and
    POS_CHESS_TRUSTED_PROXIES (addresses or networks, separated by commas). A limits setting it
    cannot use raises ConfigError, which names every one of them."""
    d = Config()
    env = os.environ.get
    problems: list[str] = []
    config = Config(
        host=env("POS_CHESS_HOST", d.host),
        port=int(env("POS_CHESS_PORT", d.port)),
        web_dir=Path(env("POS_CHESS_WEB_DIR", d.web_dir)),
        backend_url=env("POS_CHESS_BACKEND_URL", d.backend_url),
        backend_token=env("POS_CHESS_BACKEND_TOKEN", d.backend_token),
        limits=_on_or_off(env("POS_CHESS_LIMITS", "off"), problems),
        trusted_proxies=_networks(env("POS_CHESS_TRUSTED_PROXIES", ""), problems),
    )
    if problems:
        raise ConfigError("\n".join(problems))
    return config


def _on_or_off(value: str, problems: list[str]) -> bool:
    if value not in ("on", "off"):
        problems.append(f"POS_CHESS_LIMITS is {value!r}, where it takes on or off.")
    return value == "on"


def _networks(value: str, problems: list[str]) -> tuple[Network, ...]:
    networks = []
    for part in filter(None, (p.strip() for p in value.split(","))):
        try:
            networks.append(ipaddress.ip_network(part, strict=False))
        except ValueError:
            problems.append(
                f"POS_CHESS_TRUSTED_PROXIES names {part!r}, which is no address or network."
            )
    return tuple(networks)


# Maia3-23M weights on Hugging Face, pinned to one commit of the model repository.
MAIA_REPO = "UofTCSSLab/Maia3-23M"
MAIA_FILE = "maia3-23m.pt"
MAIA_REVISION = "51a0145a8178046f7de23119160b136672deeb2b"
