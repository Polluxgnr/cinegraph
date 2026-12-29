"""Two guards around the weekly build.

What people answer in the app is stored under our own ids ("films:123"). They come from a database sequence, so a database
lost between two builds would renumber every title and every rating would point at another film. The published catalogue
holds all the ids: `adopt_ids` gives them back to an empty database, or checks that a restored one still agrees with them.

`problems` compares a finished export with the one online: a build that lost part of its data is not published.
"""
from __future__ import annotations

import gzip
import json
import logging
from pathlib import Path
from typing import Iterator

from . import db

log = logging.getLogger(__name__)

Key = tuple[str, int]  # (movie | tv, tmdb id)
REQUIRED = ("catalog.core.json", "catalog.extra.json", "people.json", "collections.json", "subgenres.json", "emb.i8", "emb.scale.f32", "taste.json", "taste.i8")
KEEP_FILMS, KEEP_DOMAIN = 0.9, 0.5
MOVED = 0.001  # TMDB merges a few duplicates every week


def _json(path: Path) -> dict:
    return json.loads(path.read_text("utf-8"))


def main_ids(films: Path) -> dict[int, tuple[Key, str]]:
    """id -> ((kind, tmdb id), title) of an export's main catalogue."""
    core, extra = _json(films / "catalog.core.json")["cols"], _json(films / "catalog.extra.json")["cols"]
    return {i: ((k, x["tm"]), t) for i, k, t, x in zip(core["id"], core["k"], core["t"], extra["x"]) if x and x.get("tm")}


def wide_ids(films: Path) -> Iterator[tuple[int, Key, str]]:
    for path in sorted((films / "wide").glob("*.json.gz")):
        for t in json.loads(gzip.decompress(path.read_bytes())).values():
            yield t["id"], (t["k"], t["x"]["tm"]), t["t"]


def moved(known: dict[int, Key], now: dict[Key, int]) -> int:
    """Titles still there under another id."""
    return sum(1 for i, key in known.items() if now.get(key, i) != i)


def adopt_ids(previous: Path) -> dict[str, int]:
    """Raises when the database and the published catalogue number the titles differently."""
    main = main_ids(previous / "films")
    wide = list(wide_ids(previous / "films"))
    n = db.fetchone("SELECT (SELECT count(*) FROM titles) AS main, (SELECT count(*) FROM wide_titles) AS wide") or {"main": 0, "wide": 0}
    if not n["main"] and not n["wide"]:
        log.warning("empty database: taking back the ids of the published catalogue (%d + %d titles)", len(main), len(wide))
        with db.connect() as conn:
            cur = conn.cursor()
            cur.executemany("INSERT INTO titles (id, kind, tmdb_id, title) VALUES (%s, %s, %s, %s) ON CONFLICT DO NOTHING",
                            [(i, *key, title) for i, (key, title) in main.items()])
            cur.executemany("INSERT INTO wide_titles (id, kind, tmdb_id, data) VALUES (%s, %s, %s, %s::jsonb) ON CONFLICT DO NOTHING",
                            [(i, *key, json.dumps({"tf": title})) for i, key, title in wide])
            conn.execute("SELECT setval('titles_id_seq', GREATEST((SELECT max(id) FROM titles), (SELECT max(id) FROM wide_titles), 1))")
            conn.commit()
        return {"adopted": len(main) + len(wide)}
    if n["main"] < KEEP_FILMS * len(main) or n["wide"] < KEEP_FILMS * len(wide):
        raise ValueError(f"the restored database is incomplete: {n['main']} + {n['wide']} titles, {len(main)} + {len(wide)} published")
    now = {(r["kind"], r["tmdb_id"]): r["id"] for r in db.fetchall(
        "SELECT kind, tmdb_id, id FROM wide_titles UNION ALL SELECT kind, tmdb_id, id FROM titles")}  # titles last: it is the one published
    known = {i: key for i, (key, _) in main.items()} | {i: key for i, key, _ in wide}
    if (bad := moved(known, now)) > MOVED * len(known):
        raise ValueError(f"{bad} of {len(known)} titles have another id than in the published catalogue")
    return {"checked": len(known), "moved": bad}


def problems(new: Path, previous: Path | None) -> list[str]:
    """Why this export must not replace the one online (empty: it may)."""
    out = [f"films/{name} is missing or empty" for name in REQUIRED
           if not (new / "films" / name).exists() or not (new / "films" / name).stat().st_size]
    if out:
        return out
    man = _json(new / "manifest.json")["domains"]
    films = man["films"]
    ids = main_ids(new / "films")
    if len(ids) < 0.99 * films["count"]:
        out.append(f"only {len(ids)} of {films['count']} films have an id on TMDB")
    size = (new / "films" / "emb.i8").stat().st_size
    if size != films["count"] * films["dim"]:
        out.append(f"films/emb.i8 holds {size} bytes for {films['count']} titles of {films['dim']}")
    if previous is None:
        return out
    before = _json(previous / "manifest.json")["domains"]
    for key in ("count", "images", "collections", "cf_items", "wide"):
        a, b = before["films"].get(key) or 0, films.get(key) or 0
        if b < KEEP_FILMS * a:
            out.append(f"films {key}: {b}, was {a}")
    for name, d in before.items():
        a, b = d.get("count") or 0, (man.get(name) or {}).get("count") or 0
        if name != "films" and b < KEEP_DOMAIN * a:
            out.append(f"{name}: {b} items, was {a}")
    known = {i: key for i, (key, _) in main_ids(previous / "films").items()}
    if (bad := moved(known, {key: i for i, (key, _) in ids.items()})) > MOVED * len(known):
        out.append(f"{bad} films changed id: the answers given to them would point at others")
    return out
