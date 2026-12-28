"""The guards around the weekly build: ids that never move, no export published with part of its data gone."""
import gzip
import json
import shutil
import threading

import httpx
import pytest
from test_pipeline_db import _seed_catalogue, testdb  # noqa: F401 - the fixture

from cinegraph import export_static, release
from cinegraph.ingest.tmdb_client import TMDBClient, TMDBError


def _export(root, n=100, dim=4, first=1, wide=20, recipes=50):
    films = root / "films"
    (films / "wide").mkdir(parents=True)
    ids = list(range(first, first + n))
    cols = {"id": ids, "k": ["tv" if i % 2 else "movie" for i in range(n)], "t": [f"Title {i}" for i in range(n)]}
    (films / "catalog.core.json").write_text(json.dumps({"n": n, "cols": cols}))
    (films / "catalog.extra.json").write_text(json.dumps({"n": n, "cols": {"x": [{"tm": 1000 + i} for i in range(n)]}}))
    for name in release.REQUIRED[2:]:
        (films / name).write_text("[1]")
    (films / "emb.i8").write_bytes(b"\1" * (n * dim))
    rest = {str(5000 + i): {"id": 5000 + i, "k": "movie", "t": f"Wide {i}", "x": {"tm": 9000 + i}} for i in range(wide)}
    (films / "wide" / "0.json.gz").write_bytes(gzip.compress(json.dumps(rest).encode()))
    (root / "manifest.json").write_text(json.dumps({"domains": {"films": {"count": n, "images": n, "collections": 5, "cf_items": n, "wide": wide, "dim": dim},
                                                                "recipes": {"count": recipes}}}))
    return root


def test_same_or_bigger_catalogue_may_be_published(tmp_path):
    old = _export(tmp_path / "old")
    assert release.problems(old, None) == []
    assert release.problems(_export(tmp_path / "same"), old) == []
    assert release.problems(_export(tmp_path / "more", n=120, wide=30, recipes=60), old) == []


def test_lost_data_or_moved_ids_stop_the_release(tmp_path):
    old = _export(tmp_path / "old")
    assert any("films count: 80, was 100" in p for p in release.problems(_export(tmp_path / "small", n=80), old))
    assert any("films wide" in p for p in release.problems(_export(tmp_path / "no-wide", wide=0), old))
    assert any("recipes" in p for p in release.problems(_export(tmp_path / "no-food", recipes=10), old))
    assert any("100 films changed id" in p for p in release.problems(_export(tmp_path / "renumbered", first=2), old))
    cut = _export(tmp_path / "cut")
    (cut / "films" / "emb.i8").write_bytes(b"\1" * 10)
    assert any("emb.i8 holds 10 bytes" in p for p in release.problems(cut, old))
    (cut / "films" / "taste.i8").unlink()
    assert release.problems(cut, old) == ["films/taste.i8 is missing or empty"]


def test_domains_are_read_side_by_side_and_one_failure_stays_alone(monkeypatch):
    met = threading.Barrier(2, timeout=10)  # passes only if two lanes run at the same time

    class Sources:
        @staticmethod
        def music():
            met.wait()
            return ["song"]

        @staticmethod
        def recipes():
            met.wait()
            return ["dish"]

        @staticmethod
        def places():
            raise TimeoutError("down")

    monkeypatch.setattr(export_static, "DOMAINS", {n: (n, "fake", n) for n in ("music", "recipes", "places")})
    monkeypatch.setattr("importlib.import_module", lambda _: Sources)
    got = export_static.collect_side_by_side(["music", "recipes", "places"])
    assert got["music"]() == ["song"] and got["recipes"]() == ["dish"]
    with pytest.raises(TimeoutError):
        got["places"]()


def test_an_empty_database_takes_the_published_ids_back(testdb, tmp_path):  # noqa: F811
    db = testdb
    old = _export(tmp_path / "old", first=300)
    db.execute("TRUNCATE titles, wide_titles RESTART IDENTITY CASCADE")
    assert release.adopt_ids(old) == {"adopted": 120}
    assert db.fetchone("SELECT id FROM titles WHERE kind = 'movie' AND tmdb_id = 1000")["id"] == 300
    assert db.fetchone("SELECT id FROM wide_titles WHERE tmdb_id = 9003")["id"] == 5003
    db.execute("INSERT INTO titles (kind, tmdb_id, title) VALUES ('movie', 1, 'New')")
    assert db.fetchone("SELECT id FROM titles WHERE tmdb_id = 1")["id"] == 5020  # after every id already given
    assert release.adopt_ids(old) == {"checked": 120, "moved": 0}

    db.execute("UPDATE titles SET id = id + 100000")
    with pytest.raises(ValueError, match="another id"):
        release.adopt_ids(old)
    db.execute("DELETE FROM titles WHERE tmdb_id > 1050")
    with pytest.raises(ValueError, match="incomplete"):
        release.adopt_ids(old)
    db.execute("TRUNCATE titles, wide_titles RESTART IDENTITY CASCADE")
    shutil.rmtree(old)


def _client(answer):
    return TMDBClient("k", rate=1000, max_retries=0, transport=httpx.MockTransport(answer))


def test_an_outage_never_uses_up_a_titles_attempts(testdb):  # noqa: F811
    from cinegraph.ingest import tmdb_ingest, wide

    db = testdb
    _seed_catalogue(db)
    db.execute("UPDATE titles SET details_fetched_at = NULL, tmdb_attempts = 0")
    down = _client(lambda _: httpx.Response(503))
    assert tmdb_ingest.crawl(client=down) == {"fetched": 0, "failed": 40}  # each asked once, not in a loop
    assert db.fetchone("SELECT max(tmdb_attempts) AS n FROM titles")["n"] == 0
    gone = _client(lambda _: httpx.Response(404))
    assert tmdb_ingest.crawl(client=gone)["failed"] == 40
    assert db.fetchone("SELECT min(tmdb_attempts) AS n FROM titles")["n"] == 1

    db.execute("UPDATE titles SET tmdb_attempts = 3, tmdb_error = 'HTTP 503' WHERE id = 1")
    db.execute("UPDATE titles SET tmdb_attempts = 3 WHERE id = 2")
    assert tmdb_ingest.refresh() == 1  # what an earlier version gave up on, except the ones TMDB no longer has

    db.execute("INSERT INTO wide_titles (id, kind, tmdb_id, data) SELECT 10000 + n, 'movie', 7000 + n, '{\"tf\": \"x\"}' FROM generate_series(1, 120) n")
    with pytest.raises(TMDBError):
        wide.details(minutes=1, client=down)
    assert db.fetchone("SELECT max(attempts) AS n FROM wide_titles")["n"] == 0


def test_offers_that_ended_leave_the_wide_catalogue(testdb):  # noqa: F811
    from cinegraph.ingest import wide

    db = testdb
    db.execute("DELETE FROM wide_titles")
    db.execute("""INSERT INTO wide_titles (id, kind, tmdb_id, data) VALUES (20000, 'movie', 7001, '{"tf": "Film", "prov": ["Netflix"], "ovf": "Un film."}')""")
    wide.details(minutes=1, client=_client(lambda _: httpx.Response(200, json={"id": 7001, "title": "Film", "original_title": "Film"})))
    data = db.fetchone("SELECT data FROM wide_titles WHERE tmdb_id = 7001")["data"]
    assert "prov" not in data and data["ovf"] == "Un film."


def test_one_list_that_fails_does_not_cost_the_others(testdb):  # noqa: F811
    import datetime as dt

    from cinegraph.ingest import wide

    def answer(request):
        path = request.url.path.removeprefix("/3")
        if path.startswith("/genre"):
            return httpx.Response(200, json={"genres": []})
        if path == "/discover/tv":
            return httpx.Response(503)
        return httpx.Response(200, json={"total_pages": 1, "results": [{"id": 7100, "title": "Seul", "vote_count": 9}]})

    import asyncio

    found = asyncio.run(wide._discover_async(_client(answer), dt.date.today()))
    assert list(found) == [("movie", 7100)]
    with pytest.raises(TMDBError):
        asyncio.run(wide._discover_async(_client(lambda r: httpx.Response(200, json={"genres": []}) if "genre" in r.url.path else httpx.Response(503)), dt.date.today()))
