"""The local server answers only to its own name: a rebound domain pointing at 127.0.0.1 is refused.
Other websites can't make it work either, nor have it open addresses of the home network."""
import pytest

fastapi = pytest.importorskip("fastapi")
from fastapi.testclient import TestClient  # noqa: E402

from agora import transcribe as tx  # noqa: E402
from agora.server import app  # noqa: E402


def test_own_host_is_served():
    r = TestClient(app, base_url="http://127.0.0.1:8765").get("/")
    assert r.status_code == 200


def test_rebound_domain_is_refused():
    r = TestClient(app, base_url="http://evil.example").get("/api/meta")
    assert r.status_code == 400


def test_only_whole_names_can_be_added(monkeypatch):
    from agora import config

    monkeypatch.setattr(config, "load_config", lambda: {"server": {"hosts": ["My-PC.net.ts.net", "*", "*.ts.net", "", 3]}})
    assert config.extra_hosts() == ["my-pc.net.ts.net"]
    monkeypatch.setattr(config, "load_config", lambda: {})
    assert config.extra_hosts() == []


@pytest.mark.parametrize("origin, status", [
    ("https://evil.example", 403), ("null", 403),
    ("https://polluxgnr.github.io", 400), ("http://127.0.0.1:8765", 400), (None, 400),  # 400: allowed in, but nothing to transcribe
])
def test_only_known_pages_may_start_work(origin, status):
    r = TestClient(app, base_url="http://127.0.0.1:8765").post("/api/transcribe", data={}, headers={"Origin": origin} if origin else {})
    assert r.status_code == status


@pytest.mark.parametrize("url", ["http://127.0.0.1:8765/api/meta", "http://localhost/x", "http://192.168.1.1/", "http://169.254.169.254/latest", "http://[::1]/"])
def test_private_addresses_are_never_opened(url, monkeypatch):
    monkeypatch.setattr(tx, "video_info", lambda _: pytest.fail("opened a private address"))
    r = TestClient(app, base_url="http://127.0.0.1:8765").post("/api/transcribe", data={"url": url})
    assert "private address" in r.text


def test_public_addresses_pass():
    tx.check_public("https://93.184.215.14/video")
