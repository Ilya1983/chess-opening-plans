"""The chess-opening-plans command, which prepares and runs the public server."""

import signal
import socket
import threading
import urllib.request

import pytest
import uvicorn

from chess_opening_plans import app as app_module
from chess_opening_plans import cli
from chess_opening_plans.config import Config
from chess_opening_plans.prepare import PrepareError


@pytest.fixture
def config(tmp_path, monkeypatch):
    c = Config(web_dir=tmp_path / "web" / "static")
    monkeypatch.setattr(cli, "load_config", lambda: c)
    return c


def test_serve_refuses_to_start_and_names_what_is_missing(config, monkeypatch, capsys):
    monkeypatch.setattr(cli, "maia_cached", lambda: False)
    monkeypatch.setattr(cli, "run_server", lambda *a: pytest.fail("server started"))
    assert cli.main(["serve", "--port", "0"]) == 1
    err = capsys.readouterr().err
    assert "the page" in err
    assert "Maia" in err
    assert "Run `prepare` first." in err


def test_serve_stops_when_the_port_is_taken(config, monkeypatch, capsys):
    monkeypatch.setattr(cli, "missing", lambda c: [])
    monkeypatch.setattr(cli, "run_server", lambda *a: pytest.fail("server started"))
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        s.listen()
        port = s.getsockname()[1]
        assert cli.main(["serve", "--port", str(port)]) == 1
    assert f"Port {port} is in use. Set a different port with `--port`." in capsys.readouterr().err


@pytest.mark.parametrize(
    ("host", "reason"),
    [
        ("no-such-host.invalid", "Host no-such-host.invalid does not resolve to an address."),
        ("192.0.2.1", "Host 192.0.2.1 is not an address of this computer."),  # TEST-NET-1
    ],
)
def test_a_bad_host_is_named_instead_of_a_busy_port(config, monkeypatch, capsys, host, reason):
    monkeypatch.setattr(cli, "missing", lambda c: [])
    monkeypatch.setattr(cli, "run_server", lambda *a: pytest.fail("server started"))
    assert cli.main(["serve", "--host", host, "--port", "0"]) == 1
    err = capsys.readouterr().err
    assert f"{reason} Set a different host with `--host`." in err
    assert "in use" not in err


def test_no_subcommand_prepares_then_serves(config, monkeypatch):
    calls = []
    monkeypatch.setattr(cli, "prepare", lambda c: calls.append("prepare"))
    monkeypatch.setattr(cli, "missing", lambda c: [])
    monkeypatch.setattr(cli, "run_server", lambda sock, reload: calls.append("serve"))
    assert cli.main(["--port", "0"]) == 0
    assert calls == ["prepare", "serve"]


def test_a_failed_prepare_stops_before_serving(config, monkeypatch, capsys):
    def fail(c):
        raise PrepareError("Maia weights download failed: no connection.")

    monkeypatch.setattr(cli, "prepare", fail)
    monkeypatch.setattr(cli, "run_server", lambda *a: pytest.fail("server started"))
    assert cli.main(["--port", "0"]) == 1
    assert "Maia weights download failed: no connection." in capsys.readouterr().err


def test_the_port_is_checked_before_preparing(config, monkeypatch):
    monkeypatch.setattr(cli, "prepare", lambda c: pytest.fail("prepared"))
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        s.listen()
        assert cli.main(["--port", str(s.getsockname()[1])]) == 1


def test_the_port_stays_taken_from_the_check_until_the_server_runs(config, monkeypatch):
    # A second server started while the first still prepares or loads Maia must fail the
    # port check, not pass it and fail later on the server's own bind.
    seen = {}

    def second_start(c):
        seen["during prepare"] = cli.claim_port("127.0.0.1", seen["port"])

    def serve(sock, reload):
        seen["served on"] = sock.getsockname()[1]
        seen["during serve"] = cli.claim_port("127.0.0.1", seen["port"])

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        seen["port"] = s.getsockname()[1]
    monkeypatch.setattr(cli, "prepare", second_start)
    monkeypatch.setattr(cli, "missing", lambda c: [])
    monkeypatch.setattr(cli, "run_server", serve)
    assert cli.main(["--port", str(seen["port"])]) == 0
    assert seen["during prepare"] is None
    assert seen["during serve"] is None
    assert seen["served on"] == seen["port"]


@pytest.mark.parametrize(
    "argv",
    [
        ["--port", "8002", "--reload", "serve"],
        ["serve", "--port", "8002", "--reload"],
        ["--port", "8002", "--reload"],
    ],
)
def test_port_and_reload_count_before_or_after_the_subcommand(argv):
    args = cli.parse_args(argv, Config())
    assert (args.port, args.reload) == (8002, True)


def test_the_defaults_come_from_the_config():
    args = cli.parse_args(["serve"], Config(host="127.0.0.2", port=8123))
    assert (args.host, args.port, args.reload) == ("127.0.0.2", 8123, False)


def test_ctrl_c_stops_the_server_quietly(monkeypatch):
    # uvicorn raises the Ctrl+C again once it has shut down; the command ends without a traceback.
    def interrupted(self, sockets=None):
        raise KeyboardInterrupt

    monkeypatch.setattr(cli.ReadyServer, "run", interrupted)
    sock = cli.claim_port("127.0.0.1", 0)
    assert sock is not None
    with sock:
        cli.run_server(sock, reload=False)


def test_ctrl_c_cancels_the_reviews_before_the_server_waits_for_streams(monkeypatch):
    # An open review stream ends only with its review, and uvicorn waits for open streams
    # before it runs the app's shutdown.
    stopped = []
    monkeypatch.setattr(cli, "stop_reviews", lambda: stopped.append(True))
    config = uvicorn.Config(lambda scope, receive, send: None, log_level="warning")
    server = cli.ReadyServer(config)

    server.handle_exit(signal.SIGINT, None)

    assert stopped == [True]
    assert server.should_exit


def test_ready_prints_once_the_port_takes_connections(capsys):
    async def app(scope, receive, send):
        pass

    sock = cli.claim_port("127.0.0.1", 0)
    assert sock is not None
    port = sock.getsockname()[1]
    connected = []

    class Probe(cli.ReadyServer):
        def on_ready(self) -> None:
            with socket.create_connection(("127.0.0.1", port), timeout=2):
                connected.append(True)
            super().on_ready()
            self.should_exit = True

    config = uvicorn.Config(app, host="127.0.0.1", port=port, lifespan="off", log_level="warning")
    Probe(config).run(sockets=[sock])
    assert connected == [True]
    assert f"Ready at http://127.0.0.1:{port}" in capsys.readouterr().out


def test_the_server_leaves_the_address_header_to_the_app(monkeypatch):
    # uvicorn trusts X-Forwarded-For from 127.0.0.1 unless told not to, and would hand the app a
    # forged address. The app alone decides which proxy to trust, from POS_CHESS_TRUSTED_PROXIES.
    seen = []

    async def probe(scope, receive, send):
        if scope["type"] == "lifespan":
            while (await receive())["type"] != "lifespan.shutdown":
                await send({"type": "lifespan.startup.complete"})
            await send({"type": "lifespan.shutdown.complete"})
            return
        headers = dict(scope["headers"])
        seen.append((scope["client"][0], headers.get(b"x-forwarded-for")))
        await send({"type": "http.response.start", "status": 204, "headers": []})
        await send({"type": "http.response.body", "body": b""})

    monkeypatch.setattr(app_module, "create_app", lambda: probe)
    sock = cli.claim_port("127.0.0.1", 0)
    assert sock is not None
    port = sock.getsockname()[1]

    def ask(server):
        forged = urllib.request.Request(
            f"http://127.0.0.1:{port}/", headers={"X-Forwarded-For": "198.51.100.9"}
        )
        try:
            urllib.request.urlopen(forged, timeout=5).close()
        finally:
            server.should_exit = True

    monkeypatch.setattr(
        cli.ReadyServer, "on_ready", lambda self: threading.Thread(target=ask, args=[self]).start()
    )
    with sock:
        cli.run_server(sock, reload=False)
    assert seen == [("127.0.0.1", b"198.51.100.9")]


def test_a_bad_setting_stops_the_command_with_its_message_before_anything_else(monkeypatch, capsys):
    # A typo in the site's settings gets the message, not a traceback, and the command stops
    # before it claims the port or prepares.
    monkeypatch.setenv("POS_CHESS_LIMITS", "yes")
    monkeypatch.setenv("POS_CHESS_TRUSTED_PROXIES", "caddy")
    monkeypatch.setattr(cli, "claim_port", lambda *a: pytest.fail("port claimed"))
    monkeypatch.setattr(cli, "prepare", lambda c: pytest.fail("prepared"))
    assert cli.main(["--port", "0"]) == 1
    err = capsys.readouterr().err
    assert "Traceback" not in err
    assert err.splitlines() == [
        "POS_CHESS_LIMITS is 'yes', where it takes on or off.",
        "POS_CHESS_TRUSTED_PROXIES names 'caddy', which is no address or network.",
    ]
