"""The wide catalogue: nearly every film and series on TMDB, next to the main one the recommender ranks.

1. `discover`: TMDB's lists by date and number of votes give title, date, synopsis, poster and genres, twenty titles a
   call. Everything is findable from the first run. The same lists keep the main catalogue's votes and dates fresh.
2. `filmographies`: what the main catalogue's directors and creators made, however few people voted for it.
3. `promote`: titles that became well known (sooner for French ones) join the main catalogue, under the same id.
4. `details`: cast, crew, keywords, streaming and trailer, title by title within a time budget. It resumes at the next run.
"""
from __future__ import annotations

import asyncio
import base64
import datetime as dt
import json
import logging
import time
from typing import Any, Iterable

import httpx
import numpy as np

from .. import db
from ..config import get_settings
from .tmdb_client import TMDBClient, TMDBError
from .tmdb_ingest import OUTAGE, parse_credits, parse_details, pick_trailer

log = logging.getLogger(__name__)

MAX_PAGES = 500  # TMDB never goes further into a list: longer ones are cut by date
FIRST_YEAR = dt.date(1874, 1, 1)
MIN_VOTES = {"movie": 5, "tv": 3}
MIN_VOTES_FR = {"movie": 2, "tv": 1}
PROMOTE_VOTES, PROMOTE_VOTES_FR, PROMOTE_UPCOMING = 1500, 100, 300
DETAILS_APPEND = "keywords,external_ids,watch/providers,videos,translations,"
CREW = ("Director", "Creator", "Writer", "Story", "Original work", "Music", "Cinematography")
WIDE_CAST, WIDE_CREW, WIDE_KEYWORDS = 10, 8, 15

Stub = dict[str, Any]


# ----------------------------------------------------------------- parsing
def parse_stub(kind: str, r: dict, genres: dict[int, str]) -> Stub | None:
    """One line of a TMDB list (asked in French) -> a row of `wide_titles`."""
    title = r.get("title") or r.get("name")
    if not title or r.get("adult"):
        return None
    date = r.get("release_date") or r.get("first_air_date") or None
    original = r.get("original_title") or r.get("original_name")
    data = {"tf": title, "ot": original if original != title else None, "y": int(date[:4]) if date else None, "d": date,
            "lang": r.get("original_language"), "ovf": r.get("overview") or None, "img": r.get("poster_path"), "bd": r.get("backdrop_path"),
            "va": round(r.get("vote_average") or 0, 1) or None, "vc": r.get("vote_count") or 0, "pop": round(r.get("popularity") or 0, 2),
            "g": [genres[g] for g in r.get("genre_ids") or [] if g in genres]}
    return {"kind": kind, "tmdb_id": r["id"], "lang": data["lang"], "release_date": date, "votes": data["vc"], "popularity": data["pop"],
            "data": {k: v for k, v in data.items() if v not in (None, [])}}


def parse_wide(kind: str, d: dict, region: str = "FR") -> dict[str, Any]:
    """A details payload (in English, French translation included) -> the title as the app shows it."""
    p = parse_details(kind, d, region)
    t, extra = p["title"], p["title"]["extra"]
    cast, crew = parse_credits(kind, d.get("aggregate_credits" if kind == "tv" else "credits") or {}, d.get("created_by"))
    fr = next((x["data"] for x in (d.get("translations") or {}).get("translations", [])
               if x.get("iso_639_1") == "fr" and x.get("iso_3166_1") == region), {})
    offers = {"prov": ("flatrate", "free", "ads"), "rent": ("rent", "buy")}
    out = {
        "t": t["title"], "ot": t["original_title"] if t["original_title"] != t["title"] else None, "tf": fr.get("title") or fr.get("name"),
        "y": t["year"], "d": t["release_date"], "frd": extra["fr_date"], "st": t["status"], "rt": t["runtime"], "lang": t["original_language"],
        "ov": t["overview"], "ovf": fr.get("overview"), "g": t["genres"], "kw": t["keywords"][:WIDE_KEYWORDS], "c": t["countries"][:3],
        "va": round(t["vote_average"] or 0, 1) or None, "vc": t["vote_count"], "pop": round(t["popularity"] or 0, 2),
        "img": t["poster_path"], "bd": t["backdrop_path"], "tr": pick_trailer((d.get("videos") or {}).get("results", [])),
        "ns": t["number_of_seasons"], "ne": extra["episodes"],
        "cast": cast[:WIDE_CAST], "crew": [c for c in crew if c[2].split(", ")[0] in CREW][:WIDE_CREW],
        **{k: sorted({x["provider_name"] for x in p["providers"] if x["offer_type"] in kinds}) for k, kinds in offers.items()},
        "im": t["imdb_id"], "wd": t["wikidata_id"], "coll": (extra["collection"] or {}).get("id"),
    }
    return {k: v for k, v in out.items() if v not in (None, [], "")}


# ----------------------------------------------------------------- lists
async def _pages(client: TMDBClient, kind: str, lo: dt.date, hi: dt.date, params: dict) -> list[dict]:
    # by country of release, only `release_date` counts that country's own dates
    field = "first_air_date" if kind == "tv" else "release_date" if "region" in params else "primary_release_date"

    async def page(n: int) -> dict:
        return await client.get(f"/discover/{kind}", language="fr-FR", include_adult="false", sort_by="first_air_date.asc" if kind == "tv" else "primary_release_date.asc", page=n,
                                **{f"{field}.gte": lo.isoformat(), f"{field}.lte": hi.isoformat()}, **params) or {}

    first = await page(1)
    total = first.get("total_pages") or 0
    if total > MAX_PAGES and lo < hi:
        mid = lo + (hi - lo) / 2
        halves = await asyncio.gather(_pages(client, kind, lo, mid, params), _pages(client, kind, mid + dt.timedelta(days=1), hi, params))
        return halves[0] + halves[1]
    rest = await asyncio.gather(*(page(n) for n in range(2, min(total, MAX_PAGES) + 1)))
    return [r for p in (first, *rest) for r in p.get("results", [])]


async def _genres(client: TMDBClient) -> dict[int, str]:
    lists = await asyncio.gather(*(client.get(f"/genre/{k}/list", language="en-US") for k in ("movie", "tv")))
    return {g["id"]: g["name"] for x in lists for g in (x or {}).get("genres", [])}


async def _discover_async(client: TMDBClient, today: dt.date) -> dict[tuple[str, int], Stub]:
    genres = await _genres(client)
    soon = today + dt.timedelta(days=730)
    recent = today - dt.timedelta(days=60)
    lists: list[tuple[str, dt.date, dt.date, dict]] = []
    for kind in ("movie", "tv"):
        lists += [(kind, FIRST_YEAR, soon, {"vote_count.gte": MIN_VOTES[kind]}),
                  (kind, FIRST_YEAR, soon, {"vote_count.gte": MIN_VOTES_FR[kind], "with_original_language": "fr"}),
                  (kind, today, soon, {})]  # nobody votes for what isn't out
    lists.append(("movie", recent, soon, {"region": "FR", "with_release_type": "2|3"}))
    out: dict[tuple[str, int], Stub] = {}
    failed = 0
    for kind, lo, hi, params in lists:
        try:
            rows = await _pages(client, kind, lo, hi, params)
        except (TMDBError, httpx.HTTPError) as e:  # the other lists still count
            failed += 1
            log.warning("discover %s %s: %s", kind, params, e)
            continue
        for r in rows:
            s = parse_stub(kind, r, genres)
            if s:
                out[kind, r["id"]] = s
        log.info("discover %s %s: %d rows, %d titles so far", kind, params, len(rows), len(out))
    if failed == len(lists):
        raise TMDBError("none of TMDB's lists answered")
    return out


async def _filmographies_async(client: TMDBClient, people: list[int]) -> tuple[dict[tuple[str, int], Stub], list[int]]:
    genres = await _genres(client)
    out: dict[tuple[str, int], Stub] = {}
    read: list[int] = []

    async def one(pid: int) -> None:
        try:
            d = await client.get(f"/person/{pid}", append_to_response="combined_credits", language="fr-FR")
        except Exception as e:  # noqa: BLE001 - one person never stops the others
            log.info("filmography %s: %s", pid, e)
            return
        read.append(pid)
        for r in ((d or {}).get("combined_credits") or {}).get("crew", []):
            kind = r.get("media_type")
            # a series credits the director of each episode
            if kind not in ("movie", "tv") or not (r.get("job") == "Creator" or (r.get("job") == "Director" and (kind == "movie" or (r.get("episode_count") or 0) >= 3))):
                continue
            s = out.get((kind, r["id"])) or parse_stub(kind, r, genres)
            if s:
                makers = s["data"].setdefault("crew", [])
                if all(m[0] != pid for m in makers):
                    makers.append([pid, d["name"], r["job"], d.get("profile_path")])
                out[kind, r["id"]] = s

    for i in range(0, len(people), 500):
        await asyncio.gather(*(one(p) for p in people[i:i + 500]))
    return out, read


# ----------------------------------------------------------------- writing
def store_stubs(stubs: Iterable[Stub]) -> dict[str, int]:
    """New titles in, known ones brought up to date; the main catalogue only takes the votes and dates."""
    with db.connect() as conn:
        conn.execute("""CREATE TEMP TABLE stub (kind text, tmdb_id integer, lang text, release_date date, votes integer, popularity real,
                        data jsonb) ON COMMIT DROP""")
        with conn.cursor().copy("COPY stub FROM STDIN") as cp:
            for s in stubs:
                cp.write_row((s["kind"], s["tmdb_id"], s["lang"], s["release_date"], s["votes"], s["popularity"], json.dumps(s["data"])))
        conn.execute("CREATE UNIQUE INDEX ON stub (kind, tmdb_id)")
        conn.execute("ANALYZE stub")
        core = conn.execute(
            """UPDATE titles t SET vote_count = s.votes, vote_average = COALESCE((s.data->>'va')::real, t.vote_average), popularity = s.popularity,
                 release_date = COALESCE(s.release_date, t.release_date), year = COALESCE(extract(year FROM s.release_date)::int, t.year),
                 poster_path = COALESCE(t.poster_path, s.data->>'img')
               FROM stub s WHERE s.kind = t.kind AND s.tmdb_id = t.tmdb_id AND t.details_fetched_at IS NOT NULL""").rowcount
        # a full crew, once read, is not replaced by the one name a filmography gives
        known = conn.execute(
            """UPDATE wide_titles w SET lang = s.lang, release_date = COALESCE(s.release_date, w.release_date), votes = s.votes, popularity = s.popularity,
                 data = w.data || CASE WHEN w.details_fetched_at IS NULL THEN s.data ELSE s.data - 'crew' END
               FROM stub s WHERE s.kind = w.kind AND s.tmdb_id = w.tmdb_id""").rowcount
        new = conn.execute(
            """INSERT INTO wide_titles (kind, tmdb_id, lang, release_date, votes, popularity, data)
               SELECT s.* FROM stub s
               WHERE NOT EXISTS (SELECT 1 FROM titles t WHERE t.kind = s.kind AND t.tmdb_id = s.tmdb_id)
                 AND NOT EXISTS (SELECT 1 FROM wide_titles w WHERE w.kind = s.kind AND w.tmdb_id = s.tmdb_id)""").rowcount
        conn.commit()
    return {"new": new, "known": known, "main catalogue": core}


def promote() -> int:
    """Well-known titles join the main catalogue: the usual crawl then reads their details."""
    with db.connect() as conn:
        n = conn.execute(
            """INSERT INTO titles (kind, tmdb_id, title, norm_title, popularity, release_date, source)
               SELECT w.kind, w.tmdb_id, COALESCE(w.data->>'t', w.data->>'tf'), '', w.popularity, w.release_date, 'tmdb' FROM wide_titles w
               WHERE NOT EXISTS (SELECT 1 FROM titles t WHERE t.kind = w.kind AND t.tmdb_id = w.tmdb_id)
                 AND (w.votes >= %s OR (w.lang = 'fr' AND w.votes >= %s) OR w.id IN (
                   SELECT id FROM wide_titles WHERE release_date BETWEEN current_date - 30 AND current_date + 365
                   ORDER BY popularity DESC LIMIT %s))
               ON CONFLICT (kind, tmdb_id) DO NOTHING""", (PROMOTE_VOTES, PROMOTE_VOTES_FR, PROMOTE_UPCOMING)).rowcount
        conn.commit()
    return n


def makers_to_read(limit: int) -> list[int]:
    """Directors and creators of the main catalogue whose filmography is unknown or a month old, the best known first."""
    rows = db.fetchall(
        """SELECT p.tmdb_person_id AS pid FROM people p JOIN credits c ON c.person_id = p.id JOIN titles t ON t.id = c.title_id
           LEFT JOIN filmographies f ON f.tmdb_person_id = p.tmdb_person_id
           WHERE c.role IN ('director', 'creator') AND p.tmdb_person_id IS NOT NULL
             AND (f.fetched_at IS NULL OR f.fetched_at < now() - interval '27 days')
           GROUP BY p.tmdb_person_id, f.fetched_at ORDER BY f.fetched_at NULLS FIRST, sum(COALESCE(t.vote_count, 0)) DESC LIMIT %s""", (limit,))
    return [r["pid"] for r in rows]


def discover(people: int = 12_000, client: TMDBClient | None = None, today: dt.date | None = None) -> dict:
    async def run() -> dict:
        s = get_settings()
        tmdb = client or TMDBClient(s.tmdb_api_key, rate=s.tmdb_rate_limit)
        try:
            report: dict[str, Any] = {"lists": store_stubs((await _discover_async(tmdb, today or dt.date.today())).values())}
            found, read = await _filmographies_async(tmdb, makers_to_read(people))
            report["filmographies"] = {"people": len(read), **store_stubs(found.values())}
        finally:
            if client is None:
                await tmdb.close()
        with db.connect() as conn:
            conn.cursor().executemany("INSERT INTO filmographies (tmdb_person_id) VALUES (%s) ON CONFLICT (tmdb_person_id) DO UPDATE SET fetched_at = now()",
                                      [(p,) for p in read])
            conn.commit()
        return report

    out = asyncio.run(run())
    out["promoted"] = promote()
    return out


# ----------------------------------------------------------------- details
QUEUE = """SELECT w.id, w.kind, w.tmdb_id FROM wide_titles w
  WHERE w.attempts < 3 AND NOT (w.id = ANY(%s)) AND NOT EXISTS (SELECT 1 FROM titles t WHERE t.id = w.id)
    AND (w.details_fetched_at IS NULL
      OR (w.details_fetched_at < now() - interval '6 days' AND w.release_date > w.details_fetched_at::date - 45)
      OR (w.details_fetched_at < now() - interval '30 days' AND w.release_date IS NULL))
  ORDER BY (w.release_date > current_date - 60 AND w.popularity > 1) DESC NULLS LAST,
           w.votes * CASE WHEN w.lang = 'fr' THEN 10 ELSE 1 END DESC, w.popularity DESC, w.id LIMIT %s"""


async def _details_async(minutes: float, batch: int, client: TMDBClient | None, limit: int | None) -> dict:
    s = get_settings()
    tmdb = client or TMDBClient(s.tmdb_api_key, rate=s.tmdb_rate_limit)
    end = time.monotonic() + minutes * 60
    done = failed = 0
    skip: list[int] = []  # no answer in this run: asked again in the next one
    try:
        while time.monotonic() < end and (limit is None or done + failed < limit):
            rows = db.fetchall(QUEUE, (skip, batch if limit is None else min(batch, limit - done - failed),))
            if not rows:
                break

            async def one(r: dict) -> tuple[dict, dict | None, bool]:
                append = DETAILS_APPEND + ("aggregate_credits" if r["kind"] == "tv" else "credits,release_dates")
                try:
                    d = await tmdb.get(f"/{r['kind']}/{r['tmdb_id']}", language="en-US", append_to_response=append, include_video_language="fr,en,null")
                    return r, parse_wide(r["kind"], d, s.tmdb_region) if d else None, True
                except Exception as e:  # noqa: BLE001 - counted, the crawl goes on
                    log.info("%s %s: %s", r["kind"], r["tmdb_id"], e)
                    return r, None, False

            results = await asyncio.gather(*(one(r) for r in rows))
            with db.connect() as conn:
                cur = conn.cursor()
                cur.executemany("UPDATE wide_titles SET attempts = attempts + 1 WHERE id = %s", [(r["id"],) for r, d, answered in results if d is None and answered])
                # offers and French dates come and go: what the new answer no longer has goes too
                cur.executemany(
                    """UPDATE wide_titles SET data = (data - '{prov,rent,frd}'::text[]) || %s::jsonb, release_date = COALESCE(%s::date, release_date), votes = COALESCE(%s, votes), lang = %s,
                       emb = NULL, details_fetched_at = now(), attempts = 0 WHERE id = %s""",
                    [(json.dumps(d), d.get("d"), d.get("vc"), d.get("lang"), r["id"]) for r, d, _ in results if d is not None])
                conn.commit()
            skip += [r["id"] for r, d, answered in results if not answered]
            bad = sum(d is None for _, d, _ in results)
            failed += bad
            done += len(results) - bad
            if not done and failed >= OUTAGE:
                raise TMDBError(f"no answer for {failed} titles")
            if done % 5000 < batch:
                log.info("wide details: %d read, %d failed", done, failed)
    finally:
        if client is None:
            await tmdb.close()
    left = db.fetchone("SELECT count(*) AS n FROM wide_titles w WHERE details_fetched_at IS NULL AND attempts < 3 AND NOT EXISTS (SELECT 1 FROM titles t WHERE t.id = w.id)")
    return {"read": done, "failed": failed, "left": left["n"] if left else 0}


def details(minutes: float = 60, batch: int = 400, client: TMDBClient | None = None, limit: int | None = None) -> dict:
    return asyncio.run(_details_async(minutes, batch, client, limit))


# ----------------------------------------------------------------- content vectors
def pack(v: np.ndarray) -> bytes:
    """Unit vector -> int8: its length is known, so no scale is kept."""
    return np.round(v / max(float(np.abs(v).max()), 1e-9) * 127).astype(np.int8).tobytes()


def unpack(rows: list[bytes]) -> np.ndarray:
    m = np.frombuffer(b"".join(rows), dtype=np.int8).reshape(len(rows), -1).astype(np.float32)
    return m / np.maximum(np.linalg.norm(m, axis=1, keepdims=True), 1e-9)


def b64(v: np.ndarray) -> str:
    return base64.b64encode(pack(v)).decode()


def wide_doc(kind: str, d: dict) -> dict:
    """The same text the main catalogue's titles are embedded from."""
    crew = d.get("crew") or []
    people = {role: [c[1] for c in crew if label in c[2]] for role, label in (("director", "Director"), ("creator", "Creator"), ("writer", "Writer"))}
    return {"kind": kind, "title": d.get("t") or d["tf"], "year": d.get("y"), "genres": d.get("g"), "keywords": d.get("kw"), "countries": d.get("c"),
            "overview": d.get("ov"), "people": {**people, "cast": [c[1] for c in d.get("cast") or []]}}


def embed(minutes: float = 60, batch: int = 512) -> dict:
    """Vectors of the titles whose details are known, the most voted first."""
    from ..recsys.embeddings import get_embedder, title_text

    model = get_embedder()
    end = time.monotonic() + minutes * 60
    done = 0
    while time.monotonic() < end:
        rows = db.fetchall("""SELECT id, kind, data FROM wide_titles WHERE details_fetched_at IS NOT NULL AND (emb IS NULL OR emb_model IS DISTINCT FROM %s)
                              ORDER BY votes DESC, id LIMIT %s""", (model.name, batch))
        if not rows:
            break
        vecs = model.embed([title_text(wide_doc(r["kind"], r["data"])) for r in rows])
        with db.connect() as conn:
            conn.cursor().executemany("UPDATE wide_titles SET emb = %s, emb_model = %s WHERE id = %s",
                                      [(pack(v), model.name, r["id"]) for r, v in zip(rows, vecs)])
            conn.commit()
        done += len(rows)
        if done % 5120 < batch:
            log.info("wide embeddings: %d", done)
    return {"model": model.name, "computed": done}
