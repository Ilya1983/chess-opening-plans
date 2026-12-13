"""The public server's configuration from its environment: the limits per visitor and the proxy
whose address header it trusts."""

import ipaddress

import pytest

from chess_opening_plans.config import ConfigError, load_config


@pytest.fixture(autouse=True)
def clean(monkeypatch):
    monkeypatch.delenv("POS_CHESS_LIMITS", raising=False)
    monkeypatch.delenv("POS_CHESS_TRUSTED_PROXIES", raising=False)


def test_the_limits_are_off_and_no_proxy_is_trusted_by_default():
    config = load_config()
    assert config.limits is False
    assert config.trusted_proxies == ()


def test_the_site_turns_the_limits_on(monkeypatch):
    monkeypatch.setenv("POS_CHESS_LIMITS", "on")
    assert load_config().limits is True
    monkeypatch.setenv("POS_CHESS_LIMITS", "off")
    assert load_config().limits is False


def test_a_value_other_than_on_or_off_is_refused(monkeypatch):
    monkeypatch.setenv("POS_CHESS_LIMITS", "yes")
    with pytest.raises(ValueError, match="POS_CHESS_LIMITS"):
        load_config()


def test_the_trusted_proxies_are_addresses_or_networks(monkeypatch):
    monkeypatch.setenv("POS_CHESS_TRUSTED_PROXIES", "172.18.0.1, 10.0.0.0/8,::1")
    assert load_config().trusted_proxies == (
        ipaddress.ip_network("172.18.0.1/32"),
        ipaddress.ip_network("10.0.0.0/8"),
        ipaddress.ip_network("::1/128"),
    )


def test_a_trusted_proxy_that_is_no_address_is_refused(monkeypatch):
    monkeypatch.setenv("POS_CHESS_TRUSTED_PROXIES", "caddy")
    with pytest.raises(ValueError, match="POS_CHESS_TRUSTED_PROXIES"):
        load_config()


def test_every_bad_value_is_named_in_one_message(monkeypatch):
    monkeypatch.setenv("POS_CHESS_LIMITS", "yes")
    monkeypatch.setenv("POS_CHESS_TRUSTED_PROXIES", "caddy, 10.0.0.0/8, cloudflare")
    with pytest.raises(ConfigError) as refused:
        load_config()
    assert str(refused.value).splitlines() == [
        "POS_CHESS_LIMITS is 'yes', where it takes on or off.",
        "POS_CHESS_TRUSTED_PROXIES names 'caddy', which is no address or network.",
        "POS_CHESS_TRUSTED_PROXIES names 'cloudflare', which is no address or network.",
    ]
