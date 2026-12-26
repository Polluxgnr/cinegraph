"""The wide catalogue as static files, each fetched only when needed (see ingest/wide.py for where it comes from):

  films/wide/<id % WIDE_SHARDS>.json.gz   {id: title}: everything its page shows, with FILM_KEYS' short names, plus
                                          `cast` / `crew` as [tmdb id, name, character or jobs, photo], `pi` = tmdb id -> index
                                          in people.json for the names already there, `e` = int8 content vector (base64)
  films/search/s_<first letters>.json.gz  rows of every title with a word starting so: [id, 0 film | 1 series, title, French
                                          title or 0, year, votes, poster, original title or 0]
  films/filmo/<person % FILMO_SHARDS>.json.gz  {tmdb person id: rows + [jobs or "" for an actor, tmdb id]} for the people the app knows by name
  films/upcoming.json                     what is just out, dated or announced, and new seasons of the main catalogue's series
"""
from __future__ import annotations

import datetime as dt
import gzip
import json
import logging
import re
import shutil
from collections import defaultdict
from pathlib import Path
from typing import Callable, Iterator

import numpy as np

from . import db
from .ingest.wide import b64, unpack
from .recsys import filters, subgenres
from .textnorm import strip_accents

log = logging.getLogger(__name__)

WIDE_SHARDS = 4096   # about 50 titles a file
FILMO_SHARDS = 2048
PREFIX = 3           # letters of a word that name its search file
RECENT, UPCOMING_CAP = 60, 4000
SMALL_WORDS = frozenset("the a an of and in on to le la les l de du des d un une et en au aux el los las der die das il lo".split())
_WORD = re.compile(r"[a-z0-9]+")


def words(*names: str | None) -> set[str]:
    """Searchable words of a title. Small words only count when there is nothing else ("Her", but "It" and "Us" too)."""
    found = {w for n in names if n for w in _WORD.findall(strip_accents(n).lower().replace("œ", "oe").replace("æ", "ae"))}
    return (found - SMALL_WORDS) or found


def prefixes(*names: str | None) -> set[str]:
    return {w[:PREFIX] for w in words(*names)}


def _row(r: dict, d: dict) -> list:
    title = d.get("t") or d["tf"]
    original = d.get("ot") if words(d.get("ot")) else None  # nobody types a Japanese title here
    return [r["id"], int(r["kind"] == "tv"), title, d["tf"] if d.get("tf") and d["tf"] != title else 0, d.get("y") or 0, r["votes"],
            d.get("img") or 0, original if original and original not in (title, d.get("tf")) else 0]


def _roles(d: dict) -> dict[int, str]:
    """tmdb person id -> jobs, or "" for an actor."""
    out = {c[0]: "" for c in d.get("cast") or []}
    out.update({c[0]: c[2] for c in d.get("crew") or []})
    return out


def _titles() -> Iterator[dict]:
    """Every wide title not in the main catalogue, file by file, without holding them all in memory."""
    with db.connect() as conn, conn.cursor(name="wide") as cur:
        cur.itersize = 2000
        cur.execute("""SELECT id, kind, tmdb_id, votes, popularity, release_date, data, emb FROM wide_titles w
                       WHERE NOT EXISTS (SELECT 1 FROM titles t JOIN title_embeddings e ON e.title_id = t.id WHERE t.id = w.id)
                       ORDER BY id %% %s""", (WIDE_SHARDS,))
        yield from cur


def wide_title(r: dict, people: dict[int, int], vector: str | None) -> dict:
    d = {**r["data"]}
    d.setdefault("t", d["tf"])
    if d.get("tf") == d["t"]:
        d.pop("tf", None)
    ids = {"tm": r["tmdb_id"], "im": d.pop("im", None), "wd": d.pop("wd", None)}
    coll = d.pop("coll", None)
    facts = {"kind": r["kind"], "title": d["t"], "genres": d.get("g"), "keywords": d.get("kw"), "year": d.get("y"), "lang": d.get("lang"),
             "runtime": d.get("rt"), "rating": d.get("va"), "vote_count": d.get("vc"), "rated_by": d.get("vc") or 0, "seasons": d.get("ns"), "episodes": d.get("ne")}
    known = {p: people[p] for p in _roles(d) if p in people}
    d |= {"id": r["id"], "k": r["kind"], "x": {k: v for k, v in ids.items() if v}, "sg": subgenres.tag(facts), "blk": filters.blocked_reason(facts),
          "pi": known, "e": vector, "coll": f"tmdb:{coll}" if coll else None}
    return {k: v for k, v in d.items() if v not in (None, [], {}, "")}


def write_gz(path: Path, obj: object) -> int:
    """Compressed on disk: plain, a quarter of a million titles would fill the 1 GB GitHub Pages allows a site."""
    data = gzip.compress(json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode(), 9, mtime=0)
    path.write_bytes(data)
    return len(data)


def release_day(day: str | None, french: str | None) -> str | None:
    """The French date, unless it is an old film coming back to cinemas."""
    return french if french and (not day or int(french[:4]) - int(day[:4]) <= 1) else day


def upcoming(core: list[dict], today: dt.date) -> dict[str, list]:
    """Releases and new seasons of the main catalogue. The app already holds these titles: ids, dates and seasons are enough."""
    first = (today - dt.timedelta(days=RECENT)).isoformat()
    titles, seasons = [], []
    for r in core:
        extra = r["extra"] or {}
        day = r["release_date"].isoformat() if r["release_date"] else None
        date = release_day(day, extra.get("fr_date"))
        if (date and date >= first) or (not date and r["status"] in ("Planned", "In Production", "Post Production")):
            titles.append({"id": r["id"], **({"d": date} if date else {}), **({"fr": 1} if date and date == extra.get("fr_date") else {})})
        for s in extra.get("seasons") or []:
            if (s.get("n") or 0) > 1 and (s.get("d") or "") >= first:
                seasons.append({"id": r["id"], "s": s["n"], "d": s["d"]})
    return {"titles": titles, "seasons": seasons}


def _release(r: dict, d: dict, first: str, people: dict[int, int], sagas: dict[str, list[int]]) -> dict | None:
    """A wide title for the feed, when it may matter to someone: people the app knows, or a saga. (What everybody waits
    for is in the main catalogue already, see `promote`.)"""
    date = release_day(d.get("d"), d.get("frd"))
    if date and date < first:
        return None
    roles = _roles(d)
    makers = [[people[p], jobs] for p, jobs in roles.items() if p in people and re.search("Director|Creator|Writer", jobs)]
    cast = [[people[c[0]], ""] for c in (d.get("cast") or [])[:6] if c[0] in people and not roles[c[0]]]
    saga = sagas.get(f"tmdb:{d['coll']}") if d.get("coll") else None
    if not date and (d.get("st") in ("Released", "Canceled", "Ended") or not makers):
        return None
    if not (makers or cast or saga):
        return None
    out = {"id": r["id"], "k": r["kind"], "t": d["t"], "tf": d.get("tf"), "y": d.get("y"), "d": date, "fr": 1 if date and date == d.get("frd") else None, "img": d.get("img"),
           "g": d.get("g"), "blk": d.get("blk"), "p": makers + cast, "saga": saga}
    return {k: v for k, v in out.items() if v not in (None, [], "")}


def export_wide(fd: Path, core: list[dict], people: dict[int, int], write: Callable[[Path, object], int],
                project: Callable[[np.ndarray], np.ndarray], today: dt.date | None = None) -> dict:
    """`people`: tmdb person id -> index in people.json. Returns what the manifest says about these files."""
    today = today or dt.date.today()
    first = (today - dt.timedelta(days=RECENT)).isoformat()
    sagas: dict[str, list[int]] = defaultdict(list)
    for r in core:
        if (r["extra"] or {}).get("collection"):
            sagas[f"tmdb:{r['extra']['collection']['id']}"].append(r["id"])

    search: dict[str, list[list]] = defaultdict(list)
    filmo: list[dict[int, list]] = [defaultdict(list) for _ in range(FILMO_SHARDS)]
    feed = upcoming(core, today)
    releases: list[tuple[float, dict]] = []
    for sub in ("wide", "search", "filmo"):
        shutil.rmtree(fd / sub, ignore_errors=True)
        (fd / sub).mkdir(parents=True)

    def flush(shard: int, rows: list[dict]) -> None:
        with_vec = [r for r in rows if r["emb"]]
        vecs = {r["id"]: b64(v) for r, v in zip(with_vec, project(unpack([bytes(r["emb"]) for r in with_vec])))} if with_vec else {}
        out = {}
        for r in rows:
            d = out[r["id"]] = wide_title(r, people, vecs.get(r["id"]))
            row = _row(r, r["data"])
            for p in prefixes(d["t"], d.get("tf"), d.get("ot")):
                search[p].append(row)
            for pid, jobs in _roles(d).items():
                if pid in people:
                    filmo[pid % FILMO_SHARDS][pid].append([*row, jobs, r["tmdb_id"]])
            release = _release(r, r["data"] | d | {"coll": r["data"].get("coll")}, first, people, sagas)
            if release:
                releases.append((r["popularity"] + 20 * bool(release.get("saga")), release))
        write_gz(fd / "wide" / f"{shard}.json.gz", out)

    n, shard, rows = 0, 0, []
    for r in _titles():
        s = r["id"] % WIDE_SHARDS
        while s > shard:
            flush(shard, rows)
            shard, rows = shard + 1, []
        rows.append(r)
        n += 1
    for left in range(shard, WIDE_SHARDS):
        flush(left, rows)
        rows = []
    if not n:  # nothing crawled yet (no TMDB key): the app then doesn't look for these files
        return {}
    for p, hits in search.items():  # "s_": Windows can't hold a file named con.json or aux.json
        write_gz(fd / "search" / f"s_{p}.json.gz", sorted(hits, key=lambda h: -h[5]))
    for i, by_person in enumerate(filmo):
        write_gz(fd / "filmo" / f"{i}.json.gz", {p: sorted(hits, key=lambda h: -(h[4] or 9999)) for p, hits in by_person.items()})
    releases.sort(key=lambda x: -x[0])
    feed["wide"] = [x for _, x in releases[:UPCOMING_CAP]]
    size = write(fd / "upcoming.json", feed)
    log.info("wide catalogue: %d titles, %d search files, %d releases (%.1f MB)", n, len(search), len(feed["wide"]) + len(feed["titles"]), size / 1e6)
    return {"wide": n, "wide_shards": WIDE_SHARDS, "filmo_shards": FILMO_SHARDS}
