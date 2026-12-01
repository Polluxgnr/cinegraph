"""Destinations: the places catalogue (wikidata_domains.places) plus what helps plan a holiday there.

* the cost of a holiday day per country (budget / mid / comfort), scaled from a base day in France by the World
  Bank's price level ratio (PPP conversion factor / market exchange rate, CC BY 4.0), stored on every place;
* events and festivals, recurring (Las Fallas, Oktoberfest, carnivals, national and religious celebrations...) and
  dated (Olympic Games, world's fairs, Eurovision), from Wikidata (CC0), published as places/events.json.
"""
from __future__ import annotations

import datetime as dt
import json
import logging
import time
from collections import Counter

from ..ingest.wikidata import _qid, _val
from .base import Item, commons_image
from .wikidata_domains import _group, _rows, french_labels
from .wikidata_domains import places as _places

log = logging.getLogger(__name__)


def collect() -> list[Item]:
    items = _places()
    fill_country_codes(items)
    try:
        apply_costs(items, price_levels())
    except Exception as e:  # noqa: BLE001 - costs are a bonus
        log.warning("holiday costs failed: %s", e)
    return items


def _kind(tags: list[str] | None) -> str:
    return (tags or ["?"])[0]


def merge_kept_places(items: list[Item], old: list[dict], keep_below: float = 0.6) -> list[Item]:
    """A kind of place (beaches, islands, national parks...) that came back much smaller than last week, because its
    Wikidata query timed out, gets last week's places back. The whole-domain guard can't see it: losing every beach
    and island costs only ~12% of the destinations (cities are most of them)."""
    from collections import Counter

    from dataclasses import fields

    new = Counter(_kind(it.tags) for it in items)
    have = {it.id for it in items}
    names = {f.name for f in fields(Item)}
    out = list(items)
    for kind, n_old in Counter(_kind(o.get("tags")) for o in old).items():
        if new.get(kind, 0) < keep_below * n_old:
            back = [o for o in old if _kind(o.get("tags")) == kind and o["id"] not in have]
            out += [Item(**{k: v for k, v in o.items() if k in names}) for o in back]
            log.warning("places %s: %d vs %d last week, %d kept from last week", kind, new.get(kind, 0), n_old, len(back))
    return out


def extras(items: list[Item]) -> dict[str, list[dict]]:
    return {"events": events()}


# ------------------------------------------------------------------ country codes
def fill_country_codes(items: list[Item]) -> int:
    """Cities from GeoNames and countries carry their ISO code; other places get it from their country's name."""
    by_name = {}
    for it in items:
        cc = it.meta.get("cc")
        if cc and "country" in it.tags:
            by_name[it.title.lower()] = cc
            if it.meta.get("fr"):
                by_name[str(it.meta["fr"]).lower()] = cc
    n = 0
    for it in items:
        if it.meta.get("cc"):
            continue
        first = str(it.meta.get("country") or "").split(",")[0].strip().lower()
        if first in by_name:
            it.meta["cc"] = by_name[first]
            n += 1
    return n


# ------------------------------------------------------------------ cost of a holiday day
WB = "https://api.worldbank.org/v2/country/all/indicator/{ind}"
# What a day costs one person in France, in euros: a bed (hostel / 3-star / 4-star hotel, half a double room),
# three meals, local transport and one paid visit. Flights excluded. Rough, but the same basket everywhere.
BASE_DAY_FR = {"budget": 60, "mid": 130, "comfort": 280}
# Part of a holiday budget priced the same everywhere (hotel chains, museums and tours for foreigners, imported goods):
# it doesn't follow local price levels, so a day in a cheap country is never as cheap as its price ratio alone says.
GLOBAL_SHARE = 0.25


def _wb(ind: str) -> dict[str, float]:
    import httpx

    r = httpx.get(WB.format(ind=ind), params={"format": "json", "per_page": 400, "mrnev": 1}, timeout=60)
    r.raise_for_status()
    body = r.json()
    if len(body) < 2:
        raise ValueError(f"World Bank {ind}: {body[0]}")
    return {row["country"]["id"]: float(row["value"]) for row in body[1] if row.get("value")}


def price_levels(max_age_days: int = 30) -> dict[str, float]:
    """Price level ratio per ISO country code: PPP conversion factor (PA.NUS.PPP) / exchange rate (PA.NUS.FCRF).
    It's what PA.NUS.PPPC.RF used to publish before the World Bank archived it. Kept in the data folder for a month,
    and an old copy beats none when the API is down."""
    from ..config import get_settings

    p = get_settings().data_dir / "worldbank" / "price_levels.json"
    if p.exists() and time.time() - p.stat().st_mtime < max_age_days * 86400:
        return json.loads(p.read_text("utf-8"))
    try:
        ppp, fx = _wb("PA.NUS.PPP"), _wb("PA.NUS.FCRF")
        out = {cc: round(ppp[cc] / fx[cc], 4) for cc in ppp if fx.get(cc)}
    except Exception:
        if p.exists():
            return json.loads(p.read_text("utf-8"))
        raise
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(out), "utf-8")
    return out


def day_cost(ratio: float, ratio_fr: float) -> dict[str, int]:
    rel = (1 - GLOBAL_SHARE) * ratio / ratio_fr + GLOBAL_SHARE
    return {k: int(round(v * rel / 5) * 5) for k, v in BASE_DAY_FR.items()}


def apply_costs(items: list[Item], levels: dict[str, float]) -> int:
    fr = levels.get("FR")
    if not fr:
        return 0
    n = 0
    for it in items:
        r = levels.get(str(it.meta.get("cc") or ""))
        if r:
            c = day_cost(r, fr)
            it.meta["day"] = [c["budget"], c["mid"], c["comfort"]]
            it.meta["plr"] = round(r / fr, 2)
            n += 1
    log.info("holiday costs on %d places", n)
    return n


# ------------------------------------------------------------------ events and festivals
EVENT_CLASSES = {
    "Q132241": ("festival", 15), "Q868557": ("music", 10), "Q13930359": ("festival", 6), "Q4618": ("carnival", 5),
    "Q2390665": ("carnival", 3), "Q220505": ("film", 10), "Q4801521": ("arts", 6), "Q1197685": ("celebration", 15),
    "Q1445650": ("celebration", 15), "Q375011": ("celebration", 10), "Q11483816": ("festival", 10),
    "Q15275719": ("festival", 10), "Q18608583": ("sport", 25),
}
MONTH_QIDS = {f"Q{q}": m for m, q in enumerate([108, 109, 110, 118, 119, 120, 121, 122, 123, 124, 125, 126])}

SERIES_Q = """
SELECT ?item ?itemLabel ?itemDescription ?img ?links ?country ?iso ?coord ?locCoord ?locLabel ?sp ?month WHERE {{
  {{ SELECT ?item ?links WHERE {{
      ?item wdt:P31 wd:{qid} ; wikibase:sitelinks ?links . FILTER(?links >= {min_links})
  }} ORDER BY DESC(?links) LIMIT {limit} }}
  OPTIONAL {{ ?item wdt:P18 ?img }}
  OPTIONAL {{ ?item wdt:P17 ?country . OPTIONAL {{ ?country wdt:P297 ?iso }} }}
  OPTIONAL {{ ?item wdt:P625 ?coord }}
  OPTIONAL {{ ?item wdt:P276|wdt:P131 ?loc . ?loc wdt:P625 ?locCoord }}
  OPTIONAL {{ ?item p:P580/psv:P580 [ wikibase:timeValue ?s0 ; wikibase:timePrecision ?p0 ] BIND(CONCAT(STR(?s0), "|", STR(?p0)) AS ?sp) }}
  OPTIONAL {{ ?item wdt:P837/wdt:P361 ?month }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en". }}
}}"""

# dated editions of the recurring events above (Tomorrowland 2026, Falles 2026...) give the usual month and the next date
EDITIONS_Q = """
SELECT ?series ?ed ?edLabel ?start ?end ?prec WHERE {{
  VALUES ?series {{ {ids} }}
  ?ed wdt:P179 ?series ; p:P580/psv:P580 [ wikibase:timeValue ?start ; wikibase:timePrecision ?prec ] .
  OPTIONAL {{ ?ed wdt:P582 ?end }}
  FILTER(?start > "{since}"^^xsd:dateTime)
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en". }}
}}"""

# one-off big events, past and upcoming: Olympic Games, world's fairs, Eurovision, FIFA World Cup
DATED_Q = """
SELECT ?item ?itemLabel ?img ?links ?country ?iso ?coord ?locCoord ?locLabel ?start ?end ?kind WHERE {{
  VALUES (?cls ?kind) {{ (wd:Q135976384 "sport") (wd:Q137592217 "sport") (wd:Q172754 "expo") (wd:Q276 "music") (wd:Q19317 "sport") }}
  ?item wdt:P31|wdt:P179 ?cls ; wdt:P580 ?start ; wikibase:sitelinks ?links .
  FILTER(?start > "{since}"^^xsd:dateTime && ?start < "{until}"^^xsd:dateTime)
  OPTIONAL {{ ?item wdt:P582 ?end }}
  OPTIONAL {{ ?item wdt:P18 ?img }}
  OPTIONAL {{ ?item wdt:P17 ?country . OPTIONAL {{ ?country wdt:P297 ?iso }} }}
  OPTIONAL {{ ?item wdt:P625 ?coord }}
  OPTIONAL {{ ?item wdt:P276 ?loc . ?loc wdt:P625 ?locCoord }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en". }}
}}"""


def _point(wkt: str | None) -> tuple[float, float] | None:
    if not wkt or not wkt.startswith("Point("):
        return None
    try:
        lon, lat = (float(x) for x in wkt[6:-1].split())
        return round(lat, 4), round(lon, 4)
    except ValueError:
        return None


def _date(v: str | None) -> str | None:
    return v[:10] if v and v[0].isdigit() else None


def _where(d: dict) -> dict:
    """Country codes and a position: the event's own coordinates, else its venue's or town's."""
    out: dict = {}
    ccs = [c for c in d.get("iso", []) if c]
    if ccs:
        out["cc"] = ccs[:8]
    pt = _point(d.get("coord")) or _point((d.get("locCoord") or [None])[0])
    if pt:
        out["lat"], out["lon"] = pt
    if d.get("locLabel") and not str(d["locLabel"]).startswith("Q"):
        out["where"] = d["locLabel"]
    return out


def series_rows(rows: list[dict], kind: str) -> list[dict]:
    """SPARQL rows of one class -> one event per item, with its usual months (from P837 or a day-precise start)."""
    out = []
    for q, d in _group(rows, ("iso", "locCoord", "month", "sp")).items():
        name = d.get("itemLabel", q)
        if name == q:
            continue
        ev = {"id": q, "name": name, "kind": kind, "pop": int(float(d.get("links", 0)))}
        ev.update(_where(d))
        if "cc" not in ev and "lat" not in ev:
            continue  # Christmas, New Year: everywhere, so nowhere in particular
        months = sorted({MONTH_QIDS[_qid(m)] for m in d.get("month", []) if _qid(m) in MONTH_QIDS})
        if not months:
            for sp in d.get("sp", []):
                s, _, p = sp.partition("|")
                if p.isdigit() and int(p) >= 10 and _date(s):  # month or day precision (a year alone reads as January)
                    months.append(int(s[5:7]) - 1)
                    break
        if months:
            ev["months"] = months
        if d.get("img"):
            ev["img"] = commons_image(d["img"], 400)
        if d.get("itemDescription"):
            ev["desc"] = d["itemDescription"]
        out.append(ev)
    return out


def apply_editions(evs: list[dict], rows: list[dict], today: str) -> None:
    """Editions -> past dates, the next date and the usual month (most frequent start month of the editions)."""
    by = {e["id"]: e for e in evs}
    eds: dict[str, list[tuple[str, str | None]]] = {}
    for b in rows:
        s, start = _qid(_val(b, "series")), _date(_val(b, "start"))
        if s in by and start and int(_val(b, "prec") or 0) >= 11:
            eds.setdefault(s, []).append((start, _date(_val(b, "end"))))
    for s, dates in eds.items():
        ev = by[s]
        dates = sorted(set(dates))
        nxt = [x for x in dates if (x[1] or x[0]) >= today]
        if nxt:
            ev["next"] = nxt[0][0]
            if nxt[0][1]:
                ev["nextEnd"] = nxt[0][1]
        past = [x[0] for x in dates if (x[1] or x[0]) < today]
        if past:
            ev["past"] = past[-3:]
        if "months" not in ev:
            ev["months"] = [Counter(int(x[0][5:7]) - 1 for x in dates).most_common(1)[0][0]]


def dated_rows(rows: list[dict]) -> list[dict]:
    out = []
    for q, d in _group(rows, ("iso", "locCoord")).items():
        name, start = d.get("itemLabel", q), _date(d.get("start"))
        if name == q or not start:
            continue
        ev = {"id": q, "name": name, "kind": d.get("kind", "festival"), "pop": int(float(d.get("links", 0))),
              "date": start, "months": [int(start[5:7]) - 1]}
        if _date(d.get("end")):
            ev["end"] = _date(d.get("end"))
        ev.update(_where(d))
        if d.get("img"):
            ev["img"] = commons_image(d["img"], 400)
        out.append(ev)
    return out


def events(limit_per_class: int = 250, today: dt.date | None = None) -> list[dict]:
    today = today or dt.date.today()
    iso = today.isoformat()
    evs: dict[str, dict] = {}
    for qid, (kind, min_links) in EVENT_CLASSES.items():
        try:
            rows = _rows(SERIES_Q.format(qid=qid, min_links=min_links, limit=limit_per_class))
        except Exception as e:  # noqa: BLE001 - one class failing keeps the others
            log.warning("events %s failed: %s", qid, e)
            continue
        for ev in series_rows(rows, kind):
            evs.setdefault(ev["id"], ev)  # the first (more specific) class wins
    ids = list(evs)
    since = f"{today.year - 6}-01-01T00:00:00Z"
    for i in range(0, len(ids), 80):
        try:
            rows = _rows(EDITIONS_Q.format(ids=" ".join(f"wd:{q}" for q in ids[i:i + 80]), since=since))
        except Exception as e:  # noqa: BLE001
            log.warning("event editions %d failed: %s", i, e)
            continue
        apply_editions(list(evs.values()), rows, iso)
    try:
        until = f"{today.year + 12}-01-01T00:00:00Z"
        for ev in dated_rows(_rows(DATED_Q.format(since=f"{today.year - 8}-01-01T00:00:00Z", until=until))):
            evs.setdefault(ev["id"], ev)
    except Exception as e:  # noqa: BLE001
        log.warning("dated events failed: %s", e)
    out = list(evs.values())
    fr = french_labels([e["id"] for e in out])
    for e in out:
        d = fr.get(e["id"], {})
        if d.get("frLabel") and d["frLabel"] != e["name"]:
            e["fr"] = d["frLabel"]
        if d.get("frDesc"):
            e["desc_fr"] = d["frDesc"]
    out.sort(key=lambda e: -e["pop"])
    log.info("events: %d (%d with a month, %d with a next date)", len(out), sum("months" in e for e in out),
             sum("next" in e for e in out))
    return out
