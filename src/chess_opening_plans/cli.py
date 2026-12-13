"""The chess-opening-plans command, which runs the public server: `prepare`, `serve`, or both in
that order when no subcommand is given."""

import argparse
import errno
import socket
import sys
from types import FrameType

import uvicorn

from chess_opening_plans.config import Config, ConfigError, load_config
from chess_opening_plans.prepare import PrepareError, maia_cached, page_built, prepare
from chess_opening_plans.review import stop_reviews


def missing(config: Config) -> list[str]:
    """What `prepare` provides that is not there yet."""
    gaps = []
    if not page_built(config.web_dir):
        gaps.append("the page (web/static/js)")
    if not maia_cached():
        gaps.append("the Maia-3 23M weights")
    return gaps


class BadHost(Exception):
    """The host cannot be listened on. The message is meant for the player."""


_ADDRESS_NOT_LOCAL = {errno.EADDRNOTAVAIL, getattr(errno, "WSAEADDRNOTAVAIL", errno.EADDRNOTAVAIL)}


def claim_port(host: str, port: int) -> socket.socket | None:
    """Bind the app's port now, or return None when something else holds it.

    A host that does not resolve, or is not an address of this computer, raises BadHost.

    The command holds the port from this check until the server listens on it, so a second
    server started while this one prepares or loads Maia stops at its own check.
    """
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    windows = sys.platform == "win32"
    if windows:
        # Without this, a later bind with SO_REUSEADDR could share the port on Windows.
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
    else:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    try:
        sock.bind((host, port))
        if not windows:
            # Linux lets a second socket with SO_REUSEADDR bind a port until one of them
            # listens, so the claim listens at once. A browser that connects before the server
            # is ready waits for it. uvicorn listens on the same socket again when it starts.
            sock.listen()
    except OSError as exc:
        sock.close()
        if isinstance(exc, socket.gaierror):
            raise BadHost(f"Host {host} does not resolve to an address.") from exc
        if exc.errno in _ADDRESS_NOT_LOCAL:
            raise BadHost(f"Host {host} is not an address of this computer.") from exc
        return None
    return sock


class ReadyServer(uvicorn.Server):
    """A uvicorn server that prints "Ready at" once its socket takes connections.

    uvicorn does not document `startup` as a hook. uv.lock pins uvicorn 0.54.0, whose `startup`
    runs the app's lifespan, listens on the socket, and exits the process when it cannot serve.
    """

    async def startup(self, sockets: list[socket.socket] | None = None) -> None:
        await super().startup(sockets)
        if self.started:
            self.on_ready()

    def on_ready(self) -> None:
        print(f"Ready at http://{self.config.host}:{self.config.port}", flush=True)

    def handle_exit(self, sig: int, frame: FrameType | None) -> None:
        """Ctrl+C also cancels every review. uvicorn waits for open responses before the app's
        shutdown runs, and a review stream stays open until its review ends."""
        super().handle_exit(sig, frame)
        stop_reviews()


def run_server(sock: socket.socket, reload: bool) -> None:
    """Serve the app on the claimed socket, restarting on Python changes when `reload` is set.
    Ctrl+C stops it without a traceback."""
    host, port = sock.getsockname()[:2]
    config = uvicorn.Config(
        "chess_opening_plans.app:create_app",
        factory=True,
        host=host,
        port=port,
        reload=reload,
        log_level="warning",
        # The app takes the visitor's address from X-Forwarded-For only from the proxies
        # POS_CHESS_TRUSTED_PROXIES names. uvicorn would otherwise trust the header from
        # 127.0.0.1 itself and hand the app whatever address a request names.
        proxy_headers=False,
    )
    server = ReadyServer(config)
    try:
        if reload:
            from uvicorn.supervisors import ChangeReload

            ChangeReload(config, target=server.run, sockets=[sock]).run()
        else:
            server.run(sockets=[sock])
    except KeyboardInterrupt:
        # uvicorn raises Ctrl+C again once it has shut down. uvicorn.run drops it the same way.
        pass


def _server_args(config: Config | None) -> argparse.ArgumentParser:
    """--host, --port, and --reload. Without a config they have no defaults, so a subcommand's
    copy keeps what was given before the subcommand."""
    d = argparse.SUPPRESS
    p = argparse.ArgumentParser(add_help=False)
    p.add_argument("--host", default=config.host if config else d)
    p.add_argument("--port", type=int, default=config.port if config else d)
    p.add_argument(
        "--reload",
        action="store_true",
        default=False if config else d,
        help="Restart on Python changes.",
    )
    return p


def parse_args(argv: list[str] | None, config: Config) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="chess-opening-plans",
        description="Play out positions against Maia. With no subcommand: prepare, then serve.",
        parents=[_server_args(config)],
    )
    sub = parser.add_subparsers(dest="command")
    sub.add_parser("prepare", help="Build the page and download the Maia weights.")
    sub.add_parser("serve", help="Start the app.", parents=[_server_args(None)])
    return parser.parse_args(argv)


def _prepared(config: Config) -> bool:
    """Run `prepare`. On failure, print what failed and what to do, and return False."""
    try:
        prepare(config)
    except PrepareError as exc:
        print(exc, file=sys.stderr)
        return False
    return True


def main(argv: list[str] | None = None) -> int:
    try:
        config = load_config()
    except ConfigError as exc:
        print(exc, file=sys.stderr)
        return 1
    args = parse_args(argv, config)

    if args.command == "prepare":
        if not _prepared(config):
            return 1
        print("Prepared.")
        return 0

    # Serving, alone or after prepare. The port is checked first and held from then on.
    try:
        sock = claim_port(args.host, args.port)
    except BadHost as exc:
        print(f"{exc} Set a different host with `--host`.", file=sys.stderr)
        return 1
    if sock is None:
        print(f"Port {args.port} is in use. Set a different port with `--port`.", file=sys.stderr)
        return 1
    with sock:
        if args.command is None and not _prepared(config):
            return 1
        gaps = missing(config)
        if gaps:
            print(
                f"Not ready to start: {', '.join(gaps)} missing. Run `prepare` first.",
                file=sys.stderr,
            )
            return 1
        run_server(sock, args.reload)
    return 0


if __name__ == "__main__":
    sys.exit(main())
