"""The local server answers only to its own name: a rebound domain pointing at 127.0.0.1 is refused."""
import pytest

fastapi = pytest.importorskip("fastapi")
from fastapi.testclient import TestClient  # noqa: E402

from agora.server import app  # noqa: E402


def test_own_host_is_served():
    r = TestClient(app, base_url="http://127.0.0.1:8765").get("/")
    assert r.status_code == 200


def test_rebound_domain_is_refused():
    r = TestClient(app, base_url="http://evil.example").get("/api/meta")
    assert r.status_code == 400
