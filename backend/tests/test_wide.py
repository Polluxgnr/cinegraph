"""The wide catalogue: parsing, paging past TMDB's limit, search files, release feed (no network, no database)."""
import asyncio
import datetime as dt
import gzip
import json

import httpx
import numpy as np
import pytest

from cinegraph import export_wide as ew
from cinegraph.ingest import wide
from cinegraph.ingest.tmdb_client import TMDBClient
from cinegraph.ingest.tmdb_ingest import french_date

GENRES = {18: "Drama", 878: "Science Fiction"}
LINE = {"id": 7, "title": "Rendez-vous avec Rama", "original_title": "Rendezvous with Rama", "release_date": "", "original_language": "en",
        "overview": "Un vaisseau.", "poster_path": "/p.jpg", "genre_ids": [878, 1], "vote_count": 0, "vote_average": 0, "popularity": 4.2}


def test_stub_from_a_list_line():
    s = wide.parse_stub("movie", LINE, GENRES)
    assert s["release_date"] is None and s["votes"] == 0
    assert s["data"] == {"tf": "Rendez-vous avec Rama", "ot": "Rendezvous with Rama", "lang": "en", "ovf": "Un vaisseau.", "img": "/p.jpg",
                         "vc": 0, "pop": 4.2, "g": ["Science Fiction"]}
    assert wide.parse_stub("movie", {**LINE, "adult": True}, GENRES) is None
    assert wide.parse_stub("tv", {"id": 1, "name": ""}, GENRES) is None


def test_details_keep_both_languages_the_crew_that_counts_and_french_offers():
    d = {"id": 7, "title": "Rendezvous with Rama", "original_title": "Rendezvous with Rama", "release_date": "2028-01-05", "status": "Planned",
         "genres": [{"name": "Science Fiction"}], "vote_average": 0.0, "vote_count": 0, "popularity": 4.234, "keywords": {"keywords": [{"name": "space"}]},
         "translations": {"translations": [{"iso_639_1": "fr", "iso_3166_1": "CA", "data": {"title": "Non"}},
                                           {"iso_639_1": "fr", "iso_3166_1": "FR", "data": {"title": "Rendez-vous avec Rama", "overview": "Un vaisseau."}}]},
         "credits": {"cast": [{"id": 3, "name": "Actor", "character": "Norton", "order": 0}],
                     "crew": [{"id": 1, "name": "Denis Villeneuve", "job": "Director"}, {"id": 2, "name": "Someone", "job": "Casting"}]},
         "videos": {"results": [{"site": "YouTube", "key": "k", "type": "Trailer"}]}, "belongs_to_collection": {"id": 55, "name": "Rama"},
         "watch/providers": {"results": {"FR": {"flatrate": [{"provider_id": 1, "provider_name": "Netflix"}], "buy": [{"provider_id": 2, "provider_name": "Apple TV"}]}}}}
    w = wide.parse_wide("movie", d)
    assert (w["t"], w["tf"], w["ovf"], w["d"], w["tr"], w["coll"]) == ("Rendezvous with Rama", "Rendez-vous avec Rama", "Un vaisseau.", "2028-01-05", "k", 55)
    assert [c[1:3] for c in w["crew"]] == [["Denis Villeneuve", "Director"]]
    assert w["prov"] == ["Netflix"] and w["rent"] == ["Apple TV"]
    assert "va" not in w and "ot" not in w


def test_french_date_prefers_cinemas_and_ignores_other_countries():
    def day(t, d):
        return {"type": t, "release_date": d + "T00:00:00.000Z"}

    d = {"release_dates": {"results": [{"iso_3166_1": "US", "release_dates": [day(3, "2026-01-01")]},
                                       {"iso_3166_1": "FR", "release_dates": [day(4, "2026-01-02"), day(3, "2026-02-04"), day(1, "2025-12-01")]}]}}
    assert french_date(d) == "2026-02-04"
    assert french_date({}) is None


def test_long_lists_are_cut_by_date_until_they_fit(monkeypatch):
    """TMDB gives 500 pages at most: every film of a longer list still comes out, once."""
    monkeypatch.setattr(wide, "MAX_PAGES", 3)
    monkeypatch.setattr("cinegraph.ingest.tmdb_client.API", "https://api.test")
    start = dt.date(2000, 1, 1)
    films = [{"id": i, "release_date": (start + dt.timedelta(days=i)).isoformat()} for i in range(25)]

    def handler(request: httpx.Request) -> httpx.Response:
        q = request.url.params
        rows = [f for f in films if q["primary_release_date.gte"] <= f["release_date"] <= q["primary_release_date.lte"]]
        n = int(q["page"])
        return httpx.Response(200, json={"total_pages": -(-len(rows) // 2), "results": rows[2 * n - 2:2 * n]})

    async def go():
        async with TMDBClient("k", rate=1000, transport=httpx.MockTransport(handler)) as c:
            return await wide._pages(c, "movie", start, start + dt.timedelta(days=40), {})

    assert sorted(r["id"] for r in asyncio.run(go())) == list(range(25))


def test_vectors_survive_the_trip():
    v = np.random.default_rng(0).normal(size=(2, 384)).astype(np.float32)
    v /= np.linalg.norm(v, axis=1, keepdims=True)
    back = wide.unpack([wide.pack(x) for x in v])
    assert (back * v).sum(axis=1) == pytest.approx([1, 1], abs=0.001)


def test_search_words():
    assert ew.words("L'Étranger", "Le cœur des hommes") == {"etranger", "coeur", "hommes"}
    assert ew.words("The A") == {"the", "a"}  # nothing but small words: they count
    assert ew.words("今際の国のアリス") == set()
    assert ew.prefixes("Up", "Là-haut") == {"up", "hau"}


def test_an_old_film_back_in_cinemas_is_not_a_release():
    assert ew.release_day("1987-03-13", "2026-11-04") == "1987-03-13"
    assert ew.release_day("2026-10-01", "2027-01-06") == "2027-01-06"
    assert ew.release_day(None, "2027-01-06") == "2027-01-06"
    assert ew.release_day("2026-10-01", None) == "2026-10-01"


def _wide(i, tmdb, votes=10, pop=1.0, **data):
    return {"id": i, "kind": data.pop("kind", "movie"), "tmdb_id": tmdb, "votes": votes, "popularity": pop, "release_date": None, "emb": data.pop("emb", None), "data": data}


def test_export_writes_titles_search_filmographies_and_feed(tmp_path, monkeypatch):
    vec = np.ones(4, np.float32) / 2
    rows = [
        _wide(4096, 1, votes=50, tf="Le Petit Fugitif", t="Little Fugitive", y=1953, d="1953-10-02", crew=[[900, "Ray Ashley", "Director", None]], emb=wide.pack(vec)),
        _wide(1, 2, tf="Rama", y=2027, d="2027-06-01", frd="2027-06-09", crew=[[900, "Ray Ashley", "Director, Writer", None]], coll=55),
        _wide(2, 3, tf="Personne", d="2027-06-01", cast=[[999, "Nobody", "Self", None]]),
        _wide(3, 4, pop=30.0, tf="Attendu", d="2027-06-01"),
        _wide(4, 5, tf="Projet", st="Planned", crew=[[900, "Ray Ashley", "Director", None]]),
        _wide(5, 6, tf="Vieux", y=1960, d="1960-01-01", cast=[[900, "Ray Ashley", "Self", None]]),
    ]
    monkeypatch.setattr(ew, "_titles", lambda: iter(sorted(rows, key=lambda r: r["id"] % ew.WIDE_SHARDS)))
    core = [
        {"id": 10, "extra": {"collection": {"id": 55, "name": "Rama"}, "fr_date": "2027-02-03"}, "release_date": dt.date(2027, 1, 1), "status": "Post Production"},
        {"id": 11, "extra": {"seasons": [{"n": 1, "d": "2020-01-01"}, {"n": 2, "d": "2027-03-01"}, {"n": 3, "d": None}]}, "release_date": dt.date(2020, 1, 1), "status": "Returning Series"},
    ]

    def write(path, obj):
        path.write_text(json.dumps(obj), encoding="utf-8")
        return 0

    info = ew.export_wide(tmp_path, core, {900: 7}, write, lambda m: m, today=dt.date(2027, 1, 15))
    assert info == {"wide": 6, "wide_shards": 4096, "filmo_shards": 2048}

    def read(p):
        data = (tmp_path / p).read_bytes()
        return json.loads(gzip.decompress(data) if p.endswith(".gz") else data)

    first = read("wide/0.json.gz")["4096"]
    assert (first["t"], first["tf"], first["x"], first["pi"]) == ("Little Fugitive", "Le Petit Fugitif", {"tm": 1}, {"900": 7})
    assert first["e"] and len(list((tmp_path / "wide").iterdir())) == 4096
    assert read("search/s_fug.json.gz") == [[4096, 0, "Little Fugitive", "Le Petit Fugitif", 1953, 50, 0, 0]]
    assert read("search/s_pet.json.gz") == read("search/s_lit.json.gz") == read("search/s_fug.json.gz")
    assert [(r[0], r[8]) for r in read(f"filmo/{900 % 2048}.json.gz")["900"]] == [(4, "Director"), (1, "Director, Writer"), (5, ""), (4096, "Director")]
    feed = read("upcoming.json")
    assert feed["titles"] == [{"id": 10, "d": "2027-02-03", "fr": 1}]
    assert feed["seasons"] == [{"id": 11, "s": 2, "d": "2027-03-01"}]
    assert {r["id"] for r in feed["wide"]} == {1, 4}  # known people or a saga
    rama = next(r for r in feed["wide"] if r["id"] == 1)
    assert (rama["d"], rama["fr"], rama["saga"], rama["p"]) == ("2027-06-09", 1, [10], [[7, "Director, Writer"]])


def test_nothing_crawled_yet_leaves_the_app_as_it_was(tmp_path, monkeypatch):
    monkeypatch.setattr(ew, "_titles", lambda: iter([]))
    assert ew.export_wide(tmp_path, [], {}, lambda p, o: 0, lambda m: m) == {}
