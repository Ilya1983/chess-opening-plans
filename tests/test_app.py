from fastapi.testclient import TestClient

from chess_opening_plans.app import create_app


def test_root_serves_the_page_with_the_board():
    client = TestClient(create_app())
    response = client.get("/")
    assert response.status_code == 200
    assert "text/html" in response.headers["content-type"]
    assert "data-board" in response.text


def test_the_page_and_the_api_carry_the_sites_name():
    client = TestClient(create_app())
    assert "<title>Chess Opening Plans</title>" in client.get("/").text
    assert client.get("/openapi.json").json()["info"]["title"] == "Chess Opening Plans"


def test_health_names_the_app():
    client = TestClient(create_app())
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"app": "pos-chess", "status": "ok"}


def test_static_files_are_served_next_to_the_page():
    client = TestClient(create_app())
    response = client.get("/app.css")
    assert response.status_code == 200
    assert "--brass" in response.text


def test_robots_txt_allows_the_pages_and_disallows_the_api():
    client = TestClient(create_app())
    response = client.get("/robots.txt")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/plain")
    lines = response.text.splitlines()
    assert lines[:3] == ["User-agent: *", "Allow: /", "Disallow: /api/"]
