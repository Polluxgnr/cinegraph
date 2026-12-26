"""The wide catalogue through Postgres: discover -> promote -> details -> vectors -> files, on a made-up TMDB."""
import datetime as dt
import gzip
import json

import httpx
import numpy as np
from test_pipeline_db import _seed_catalogue, testdb  # noqa: F401 - the fixture

from cinegraph.ingest.tmdb_client import TMDBClient

TODAY = dt.date.today()
SOON = (TODAY + dt.timedelta(days=90)).isoformat()


def _line(i, title, date, votes, lang="en", **more):
    return {"id": i, "title": title, "original_title": title, "release_date": date, "vote_count": votes, "vote_average": 6.5, "popularity": votes / 10,
            "original_language": lang, "overview": f"Résumé de {title}", "genre_ids": [18], "poster_path": f"/{i}.jpg", **more}


FILMS = [
    _line(1001, "Title 1", "2001-05-05", 4321),  # in the main catalogue already
    _line(50, "Obscure", "1975-01-01", 12),
    _line(51, "Petit Film Français", "2015-01-01", 150, "fr"),
    _line(52, "Big Hit", "2019-01-01", 5000),
    _line(53, "Bientôt", SOON, 0),
]
SHORT = _line(60, "Premier Court", "1999-01-01", 0) | {"media_type": "movie", "job": "Director"}


def _tmdb():
    def handler(request: httpx.Request) -> httpx.Response:
        path, q = request.url.path.removeprefix("/3"), request.url.params
        if path.startswith("/genre"):
            return httpx.Response(200, json={"genres": [{"id": 18, "name": "Drama"}]})
        if path == "/discover/movie":
            low = int(q.get("vote_count.gte", 0))
            rows = [f for f in FILMS if f["vote_count"] >= low and (q.get("with_original_language") in (None, f["original_language"]))]
            return httpx.Response(200, json={"total_pages": 1, "results": rows})
        if path == "/discover/tv":
            return httpx.Response(200, json={"total_pages": 0, "results": []})
        if path.startswith("/person/"):
            return httpx.Response(200, json={"id": 1, "name": "Quentin Tarantino", "combined_credits": {"crew": [SHORT, {**SHORT, "id": 61, "job": "Thanks"}]}})
        film = next((f for f in [*FILMS, SHORT] if path == f"/movie/{f['id']}"), None)
        if film is None:
            return httpx.Response(404)
        return httpx.Response(200, json={**film, "genres": [{"name": "Drama"}], "overview": f"About {film['title']}", "credits": {
            "cast": [{"id": 2, "name": "Someone Else", "character": "Lead", "order": 0}],
            "crew": [{"id": 1, "name": "Quentin Tarantino", "job": "Director"}, {"id": 70, "name": "New Face", "job": "Writer"}]}})

    return TMDBClient("k", rate=1000, transport=httpx.MockTransport(handler))


def test_from_tmdb_lists_to_files(testdb, tmp_path):  # noqa: F811
    from cinegraph import export_wide as ew
    from cinegraph.ingest import tmdb_ingest, wide
    from cinegraph.recsys import embeddings

    db = testdb
    _seed_catalogue(db)
    db.execute("UPDATE titles SET details_fetched_at = now() - interval '200 days'")
    db.execute("UPDATE credits SET role = 'director' WHERE person_id = 1")
    assert tmdb_ingest.refresh(rotation=5) == 5
    db.execute("UPDATE titles SET details_fetched_at = now()")

    report = wide.discover(client=_tmdb(), today=TODAY)
    assert report["lists"] == {"new": 4, "known": 0, "main catalogue": 1}
    assert report["filmographies"] == {"people": 1, "new": 1, "known": 0, "main catalogue": 0}
    assert db.fetchone("SELECT vote_count, release_date FROM titles WHERE id = 1") == {"vote_count": 4321, "release_date": dt.date(2001, 5, 5)}
    assert wide.makers_to_read(10) == []  # read once this month

    # the French film, the hit and the coming one join the main catalogue under the id they already had
    assert report["promoted"] == 3
    ids = {r["tmdb_id"]: r["id"] for r in db.fetchall("SELECT id, tmdb_id FROM wide_titles")}
    main = {r["tmdb_id"]: r["id"] for r in db.fetchall("SELECT id, tmdb_id FROM titles WHERE tmdb_id < 1000")}
    assert main == {k: ids[k] for k in (51, 52, 53)}

    assert wide.discover(client=_tmdb(), today=TODAY)["lists"] == {"new": 0, "known": 4, "main catalogue": 1}  # a second week adds nothing

    done = wide.details(minutes=1, client=_tmdb())
    assert done == {"read": 2, "failed": 0, "left": 0}  # Obscure and the short; the promoted ones go through the main crawl
    assert wide.details(minutes=1, client=_tmdb())["read"] == 0
    row = db.fetchone("SELECT data FROM wide_titles WHERE tmdb_id = 60")["data"]
    assert row["ov"] == "About Premier Court" and row["tf"] == "Premier Court"
    assert [c[1] for c in row["crew"]] == ["Quentin Tarantino", "New Face"]

    embeddings.build()
    assert wide.embed(minutes=1)["computed"] == 2
    assert wide.embed(minutes=1)["computed"] == 0
    seen = {}

    def project(m):
        seen["shape"] = m.shape
        return m[:, :8] / np.maximum(np.linalg.norm(m[:, :8], axis=1, keepdims=True), 1e-9)

    def write(path, obj):
        path.write_text(json.dumps(obj, default=str), encoding="utf-8")
        return 0

    core = db.fetchall("SELECT * FROM titles")
    info = ew.export_wide(tmp_path, core, {1: 0, 2: 1}, write, project)
    assert info["wide"] == 2 and seen["shape"][1] == 384
    hits = json.loads(gzip.decompress((tmp_path / "search" / "s_obs.json.gz").read_bytes()))
    assert hits == [[ids[50], 0, "Obscure", 0, 1975, 12, "/50.jpg", 0]]
    made = json.loads(gzip.decompress((tmp_path / "filmo" / "1.json.gz").read_bytes()))["1"]
    assert [(r[2], r[8]) for r in made] == [("Premier Court", "Director"), ("Obscure", "Director")]
