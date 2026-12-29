"""Places, cars and fashion brands from Wikidata (CC0) with Wikimedia Commons photos.
Popularity = number of Wikipedia language editions (sitelinks), a good open proxy for "well known"."""
from __future__ import annotations

import logging

from ..ingest.wikidata import Sparql, _qid, _val
from .base import Item, commons_image
from .ademe import new_prices
from .garage_names import fold as _fold
from .garage_names import tidy
from .garage_picks import add_picks
from .garage_wiki import add_specs, wanted

log = logging.getLogger(__name__)


def _rows(query: str, retries: int = 2) -> list[dict]:
    return Sparql(min_interval=1.0).query(query, retries=retries)


def _named(names: list[str]) -> str:
    """Names as SPARQL values. A name that is the same in every language (BMW M3) is labelled "mul" and no longer "en"."""
    return " ".join(f'"{n}"@{lang}' for n in (x.replace('"', "") for x in names) for lang in ("en", "mul"))


def _group(res: list[dict], multi: tuple[str, ...]) -> dict[str, dict]:
    """SPARQL returns one row per value combination: fold multi-valued vars into lists."""
    out: dict[str, dict] = {}
    for b in res:
        q = _qid(_val(b, "item"))
        d = out.setdefault(q, {"qid": q})
        for k, v in b.items():
            val = v["value"]
            if k in multi:
                d.setdefault(k, [])
                if val not in d[k]:
                    d[k].append(val)
            elif k not in d:
                d[k] = val
    return out


# ------------------------------------------------------------------ places
PLACE_TYPES = {
    "Q515": ("city", 70), "Q1200957": ("tourist destination", 25), "Q46169": ("national park", 25),
    "Q23442": ("island", 40), "Q8502": ("mountain", 40), "Q40080": ("beach", 8), "Q9259": ("World Heritage Site", 30),
    "Q570116": ("tourist attraction", 30), "Q35509": ("cave", 15), "Q34038": ("waterfall", 15),
}

# one query per place type keeps each under the endpoint's 60 s limit
PLACES_Q = """
SELECT ?item ?itemLabel ?itemDescription ?countryLabel ?img ?links ?voy ?coord WHERE {{
  {{ SELECT ?item ?links WHERE {{
      ?item wdt:P31 wd:{qid} ; wikibase:sitelinks ?links . FILTER(?links > {min_links})
  }} ORDER BY DESC(?links) LIMIT {limit} }}
  ?item wdt:P18 ?img .
  OPTIONAL {{ ?voy schema:about ?item ; schema:isPartOf <https://en.wikivoyage.org/> }}
  OPTIONAL {{ ?item wdt:P17 ?country }}
  OPTIONAL {{ ?item wdt:P625 ?coord }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en,mul,fr". }}
}}"""


# French names, asked separately by id so the heavy per-type queries stay as light as before (a failure here only
# leaves the English names)
FR_Q = """
SELECT ?item ?frLabel ?frDesc WHERE {{
  VALUES ?item {{ {ids} }}
  OPTIONAL {{ ?item rdfs:label ?frLabel FILTER(LANG(?frLabel) = "fr") }}
  OPTIONAL {{ ?item schema:description ?frDesc FILTER(LANG(?frDesc) = "fr") }}
}}"""


def french_labels(qids: list[str], batch: int = 200) -> dict[str, dict]:
    out: dict[str, dict] = {}
    for i in range(0, len(qids), batch):
        try:
            rows = _rows(FR_Q.format(ids=" ".join(f"wd:{q}" for q in qids[i:i + batch])))
        except Exception as e:  # noqa: BLE001
            log.warning("french labels %d-%d failed: %s", i, i + batch, e)
            continue
        for q, d in _group(rows, ()).items():
            out[q] = d
    return out


def places(limit_per_type: int = 150) -> list[Item]:
    items, seen = [], set()
    for qid, (type_label, min_links) in PLACE_TYPES.items():
        try:
            g = _group(_rows(PLACES_Q.format(qid=qid, min_links=min_links, limit=limit_per_type)), ("countryLabel",))
        except Exception as e:  # noqa: BLE001
            log.warning("places %s failed: %s", type_label, e)
            continue
        for q, d in g.items():
            label = d.get("itemLabel", q)
            if label == q or q in seen:
                continue
            seen.add(q)
            country = ", ".join(d.get("countryLabel", [])[:2])
            voy = d.get("voy")
            items.append(Item(
                id=f"places:{q}", title=label, subtitle=" · ".join(x for x in (country, type_label) if x),
                image=commons_image(d.get("img")),
                url=voy or f"https://en.wikivoyage.org/wiki/Special:Search?search={label.replace(' ', '%20')}",
                tags=[type_label] + d.get("countryLabel", [])[:2],
                text=f"{label}. {d.get('itemDescription', '')}. {type_label}. {country}.",
                pop=float(d.get("links", 0)),
                links={"wikidata": f"https://www.wikidata.org/wiki/{q}",
                       "maps": f"https://www.openstreetmap.org/search?query={label.replace(' ', '%20')}",
                       "pinterest": f"https://www.pinterest.com/search/pins/?q={label.replace(' ', '%20')}"},
                meta={"coord": d.get("coord"), "country": country, "description": d.get("itemDescription"),
                      },
            ))
    # every country, and every city of 100,000 people or more (Wikidata's "city" class misses Paris, Madrid...)
    for extra, what in ((countries, "countries"), (big_cities, "cities")):
        try:
            for it in extra():
                q = it.id.split(":", 1)[1]
                if q not in seen:
                    seen.add(q)
                    items.append(it)
        except Exception as e:  # noqa: BLE001 - keep what the per-type queries found
            log.warning("places %s failed: %s", what, e)
    # French name and description, shown when the interface is in French (London -> Londres)
    fr = french_labels([it.id.split(":", 1)[1] for it in items if not it.id.startswith("places:gn")])
    for it in items:
        d = fr.get(it.id.split(":", 1)[1], {})
        if d.get("frLabel") and d["frLabel"] != it.title:
            it.meta["fr"] = d["frLabel"]
        if d.get("frDesc"):
            it.meta["description_fr"] = d["frDesc"]
    log.info("places: %d (%d with a French name)", len(items), sum("fr" in it.meta for it in items))
    return items


def _place_item(q: str, label: str, kind: str, country: str, d: dict, pop: float, coord: str | None) -> Item:
    voy = d.get("voy")
    return Item(
        id=f"places:{q}", title=label, subtitle=" · ".join(x for x in (country, kind) if x),
        image=commons_image(d.get("img")),
        url=voy or f"https://en.wikivoyage.org/wiki/Special:Search?search={label.replace(' ', '%20')}",
        tags=[kind] + ([country] if country else []),
        text=f"{label}. {d.get('itemDescription') or d.get('desc') or ''}. {kind}. {country}.",
        pop=pop,
        links={"wikidata": f"https://www.wikidata.org/wiki/{q}" if not q.startswith("gn") else "",
               "maps": f"https://www.openstreetmap.org/search?query={label.replace(' ', '%20')}",
               "pinterest": f"https://www.pinterest.com/search/pins/?q={label.replace(' ', '%20')}"},
        meta={"coord": coord, "country": country, "description": d.get("itemDescription") or d.get("desc")},
    )


COUNTRIES_Q = """
SELECT ?item ?itemLabel ?itemDescription ?img ?links ?voy ?coord ?capitalLabel ?population ?iso WHERE {
  VALUES ?t { wd:Q6256 wd:Q3624078 }
  ?item wdt:P31 ?t ; wikibase:sitelinks ?links .
  FILTER NOT EXISTS { ?item wdt:P576 ?end }
  OPTIONAL { ?item wdt:P18 ?img }
  OPTIONAL { ?voy schema:about ?item ; schema:isPartOf <https://en.wikivoyage.org/> }
  OPTIONAL { ?item wdt:P625 ?coord }
  OPTIONAL { ?item wdt:P36 ?capital }
  OPTIONAL { ?item wdt:P1082 ?population }
  OPTIONAL { ?item wdt:P297 ?iso }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". }
}"""


def countries() -> list[Item]:
    out = []
    for q, d in _group(_rows(COUNTRIES_Q), ()).items():
        label = d.get("itemLabel", q)
        if label == q:
            continue
        it = _place_item(q, label, "country", "", d, float(d.get("links", 0)), d.get("coord"))
        it.tags = ["country"]
        it.meta.update(capital=d.get("capitalLabel"), population=int(float(d["population"])) if d.get("population") else None,
                       cc=d.get("iso"))
        out.append(it)
    log.info("countries: %d", len(out))
    return out


GEONAMES = "https://download.geonames.org/export/dump/"
# GeoNames id (P1566) -> the Wikidata item, for its photo, Wikivoyage page and fame (sitelinks)
GN_Q = """
SELECT ?item ?gn ?img ?links ?voy ?desc WHERE {{
  VALUES ?gn {{ {ids} }}
  ?item wdt:P1566 ?gn ; wikibase:sitelinks ?links .
  OPTIONAL {{ ?item wdt:P18 ?img }}
  OPTIONAL {{ ?voy schema:about ?item ; schema:isPartOf <https://en.wikivoyage.org/> }}
  OPTIONAL {{ ?item schema:description ?desc FILTER(LANG(?desc) = "en") }}
}}"""


NAME_Q = """
SELECT ?item ?l ?countryLabel ?img ?links ?voy ?desc WHERE {{
  VALUES ?l {{ {names} }}
  ?item rdfs:label ?l ; wdt:P17 ?country ; wdt:P1082 ?pop ; wikibase:sitelinks ?links .
  FILTER(?pop > 100000)
  OPTIONAL {{ ?item wdt:P18 ?img }}
  OPTIONAL {{ ?voy schema:about ?item ; schema:isPartOf <https://en.wikivoyage.org/> }}
  OPTIONAL {{ ?item schema:description ?desc FILTER(LANG(?desc) = "en") }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en,mul". }}
}}"""


def _geonames(name: str, max_age_days: int = 60) -> bytes:
    """GeoNames dump file, kept in the data folder: the server sends ~10 KB/s, so it's fetched every two months."""
    import time

    import httpx

    from ..config import get_settings

    p = get_settings().data_dir / "geonames" / name
    if p.exists() and time.time() - p.stat().st_mtime < max_age_days * 86400:
        return p.read_bytes()
    try:
        raw = httpx.get(GEONAMES + name, timeout=httpx.Timeout(30, read=300), follow_redirects=True).raise_for_status().content
    except Exception:
        if p.exists():  # an old copy beats no cities
            return p.read_bytes()
        raise
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(raw)
    return raw


def big_cities(min_pop: int = 100_000, batch: int = 250) -> list[Item]:
    """GeoNames (CC BY 4.0): every city of `min_pop` people or more and every capital, enriched from Wikidata."""
    import io
    import math
    import zipfile

    names = {}
    for line in _geonames("countryInfo.txt").decode("utf-8").splitlines():
        if line and not line.startswith("#"):
            c = line.split("\t")
            names[c[0]] = c[4]
    raw = _geonames("cities15000.zip")
    rows = []
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        for line in z.read("cities15000.txt").decode("utf-8").splitlines():
            c = line.split("\t")
            pop = int(c[14] or 0)
            if pop >= min_pop or c[7] == "PPLC":
                rows.append((c[0], c[1], c[4], c[5], names.get(c[8], c[8]), pop, c[7] == "PPLC", c[8]))
    wd: dict[str, dict] = {}
    for i in range(0, len(rows), batch):
        try:
            res = _rows(GN_Q.format(ids=" ".join(f'"{r[0]}"' for r in rows[i:i + batch])))
        except Exception as e:  # noqa: BLE001 - those cities keep no photo
            log.warning("cities wikidata %d-%d failed: %s", i, i + batch, e)
            continue
        for q, d in _group(res, ()).items():
            g = d.get("gn")
            if g and (g not in wd or float(d.get("links", 0)) > float(wd[g].get("links", 0))):
                wd[g] = d
    # a big city whose GeoNames id points to a minor item (Madrid -> a district): look it up by its name instead
    weak = [r for r in rows if (r[5] >= 300_000 or r[6]) and float(wd.get(r[0], {}).get("links", 0)) < 80]
    for i in range(0, len(weak), 120):
        part = weak[i:i + 120]
        try:
            res = _rows(NAME_Q.format(names=_named([r[1] for r in part])))
        except Exception as e:  # noqa: BLE001
            log.warning("cities by name %d failed: %s", i, e)
            continue
        best: dict[tuple[str, str], dict] = {}
        for q, d in _group(res, ()).items():
            k = (d.get("l", ""), d.get("countryLabel", ""))
            if k not in best or float(d.get("links", 0)) > float(best[k].get("links", 0)):
                best[k] = d
        for r in part:
            d = best.get((r[1], r[4]))
            if d and float(d.get("links", 0)) > float(wd.get(r[0], {}).get("links", 0)):
                wd[r[0]] = d
    out, used = [], set()
    for gid, name, lat, lon, country, pop, capital, cc in rows:
        d = wd.get(gid, {})
        q = d.get("qid") or f"gn{gid}"
        if q in used:  # two GeoNames entries for one city
            continue
        used.add(q)
        fame = float(d.get("links", 0)) or 10 * math.log10(max(pop, 10))
        it = _place_item(q, name, "city", country, d, fame, f"Point({lon} {lat})")
        it.meta.update(population=pop, capital=capital or None, geonames=gid, cc=cc)
        if capital:
            it.tags.append("capital")
        out.append(it)
    log.info("cities: %d from GeoNames (%d matched on Wikidata, %d with a photo)", len(out), len(wd), sum(1 for i in out if i.image))
    return out


# ------------------------------------------------------------------ dream garage: every vehicle family
DREAM_MAKES = [
    "Porsche", "Ferrari", "Lamborghini", "McLaren", "Aston Martin", "Bugatti", "Pagani", "Koenigsegg", "Lotus Cars",
    "Alpine", "Maserati", "Bentley", "Rolls-Royce Motor Cars", "Rimac Automobili", "Lancia", "Alfa Romeo", "Jaguar Cars",
    "Shelby American", "DeLorean Motor Company", "De Tomaso", "Spyker Cars", "Noble Automotive", "Ariel Motor Company",
    "Caterham Cars", "Morgan Motor Company", "Polestar", "Lucid Motors", "Singer Vehicle Design", "Hennessey Special Vehicles",
    "Brabus", "Mercedes-AMG", "BMW M", "Audi Sport", "Gordon Murray Automotive", "W Motors", "Zenvo", "Lexus", "Acura",
]
# iconic models from mainstream makers that still belong in a dream garage
DREAM_MODELS = [
    "Nissan GT-R", "Nissan Skyline GT-R", "Toyota Supra", "Toyota 2000GT", "Honda NSX", "Mazda RX-7", "Mazda MX-5",
    "Mitsubishi Lancer Evolution", "Subaru Impreza WRX STI", "Ford GT", "Ford Mustang", "Ford GT40", "Chevrolet Corvette",
    "Dodge Viper", "Dodge Challenger", "Mercedes-Benz 300 SL", "Mercedes-Benz G-Class", "Mercedes-Benz SLS AMG",
    "BMW M3", "BMW M1", "BMW i8", "BMW Z8", "Audi R8", "Audi Quattro", "Volkswagen Golf GTI", "Peugeot 205 GTi",
    "Renault 5 Turbo", "Renault Clio V6", "Land Rover Defender", "Toyota Land Cruiser", "Jeep Wrangler",
    "Tesla Roadster", "Tesla Model S", "Citroën DS", "Citroën SM", "Fiat 500", "Mini", "Volkswagen Beetle",
    "Jaguar E-Type", "Lancia Stratos", "Lancia Delta Integrale", "Ferrari F40", "Lamborghini Countach", "Porsche 911",
]
# sports car, supercar, grand tourer, muscle car, hypercar, roadster, luxury car, rally car
DREAM_CLASSES = "wd:Q274586 wd:Q815679 wd:Q1067089 wd:Q1414386 wd:Q3043012 wd:Q1132617 wd:Q1849137 wd:Q2302136"

# Families of the garage, in the order the app shows them (web/lib/garage.ts has the same ids).
FAMILIES = ["car", "moto", "bike", "escooter", "scooter", "skate", "surf", "snow", "air", "boat", "utility"]


def _vals(*qids: str) -> str:
    return " ".join(f"wd:{q}" for q in qids)


# (family, name, selector, limit, min sitelinks, kind). One small query each: the endpoint can't finish a UNION of
# them in 60 s. "model" = a product (Ducati Monster), "type" = a kind of vehicle (gravel bike), "maker" = a brand,
# "ship" = a class of warship or liner, kept apart from the boats one could sail.
VEHICLE_SELECTORS: list[tuple[str, str, str, int, int, str]] = [
    ("car", "makes", "VALUES ?mkl {{ {makes} }} ?mk rdfs:label ?mkl . ?item wdt:P176 ?mk ; wdt:P31 wd:Q3231690 .", 700, 5, "model"),
    ("car", "models", "VALUES ?il {{ {models} }} ?item rdfs:label ?il ; wdt:P31 wd:Q3231690 .", 200, 5, "model"),
    ("car", "classes", "VALUES ?cls {{ {classes} }} ?item wdt:P279 ?cls ; wdt:P31 wd:Q3231690 .", 400, 5, "model"),
    # motorcycle models; motorcycle makers
    ("moto", "models", "?item wdt:P31 wd:Q23866334 .", 1000, 3, "model"),
    ("moto", "makers", "?item wdt:P1056 wd:Q34493 .", 150, 4, "maker"),
    # bicycle and e-bike models; kinds of bicycle (road, gravel, MTB, BMX, e-bike...); bicycle makers
    ("bike", "models", f"VALUES ?c {{{{ {_vals('Q102234498', 'Q112972684')} }}}} ?item wdt:P31 ?c .", 150, 1, "model"),
    ("bike", "types", "?item wdt:P279 wd:Q11442 .", 150, 2, "type"),
    ("bike", "makers", "?item wdt:P1056 wd:Q11442 .", 200, 2, "maker"),
    # scooter and moped models, motor / electric scooters as such (Vespa), their kinds and makers
    ("scooter", "models", f"VALUES ?c {{{{ {_vals('Q23867828', 'Q23868001', 'Q193234', 'Q1327012')} }}}} ?item wdt:P31 ?c .", 200, 1, "model"),
    ("scooter", "types", f"VALUES ?c {{{{ {_vals('Q193234', 'Q502057', 'Q1327012', 'Q7448027')} }}}} ?item wdt:P279 ?c .", 80, 2, "type"),
    ("scooter", "makers", f"VALUES ?p {{{{ {_vals('Q193234', 'Q1327012', 'Q502057')} }}}} ?item wdt:P1056 ?p .", 80, 2, "maker"),
    # skateboards, longboards, roller and inline skates
    ("skate", "types", f"VALUES ?c {{{{ {_vals('Q15783', 'Q1332016', 'Q1031639', 'Q616765')} }}}} ?item wdt:P279 ?c .", 80, 1, "type"),
    ("skate", "makers", f"VALUES ?p {{{{ {_vals('Q15783', 'Q1332016', 'Q1031639', 'Q616765')} }}}} ?item wdt:P1056 ?p .", 100, 1, "maker"),
    # surfboards and their kinds (longboard, fish, shortboard...), surf brands
    ("surf", "types", "?item wdt:P279 wd:Q457689 .", 60, 1, "type"),
    ("surf", "makers", "?item wdt:P1056 wd:Q457689 .", 80, 1, "maker"),
    # snowboards, skis, snowmobiles
    ("snow", "types", f"VALUES ?c {{{{ {_vals('Q2000617', 'Q172226', 'Q17240')} }}}} ?item wdt:P279 ?c .", 80, 1, "type"),
    ("snow", "makers", f"VALUES ?p {{{{ {_vals('Q2000617', 'Q172226', 'Q17240')} }}}} ?item wdt:P1056 ?p .", 120, 1, "maker"),
    # aircraft models and families (747...), then helicopters and gliders apart so the famous jets don't crowd them out
    ("air", "models", "?item wdt:P31 wd:Q15056995 .", 1200, 6, "model"),
    ("air", "families", "?item wdt:P31 wd:Q15056993 .", 600, 6, "model"),
    ("air", "helicopters", "?item wdt:P31 wd:Q15056995 ; wdt:P279 wd:Q34486 .", 200, 2, "model"),
    ("air", "gliders", "?item wdt:P31 wd:Q15056995 ; wdt:P279 wd:Q2165278 .", 150, 1, "model"),
    # sailing classes (Laser, Optimist...), famous ship classes, kinds of boat, boat and jet ski makers
    ("boat", "classes", "?item wdt:P31 wd:Q1307792 .", 150, 1, "model"),
    ("boat", "ships", "?item wdt:P31 wd:Q559026 .", 250, 8, "ship"),
    ("boat", "types", f"VALUES ?c {{{{ {_vals('Q35872', 'Q1075310', 'Q622416', 'Q170173', 'Q171529', 'Q179246')} }}}} ?item wdt:P279 ?c .", 200, 3, "type"),
    ("boat", "makers", f"VALUES ?p {{{{ {_vals('Q35872', 'Q170173', 'Q1075310', 'Q622416')} }}}} ?item wdt:P1056 ?p .", 120, 1, "maker"),
    # trucks, tractors, buses, vans and pick-ups of note, all-terrain vehicles
    ("utility", "trucks", "?item wdt:P31 wd:Q21546143 .", 400, 3, "model"),
    ("utility", "tractors", "?item wdt:P31 wd:Q55725952 .", 250, 2, "model"),
    ("utility", "buses", "?item wdt:P31 wd:Q23039057 .", 250, 3, "model"),
    ("utility", "vans", f"VALUES ?c {{{{ {_vals('Q193468', 'Q215601', 'Q210988')} }}}} ?item wdt:P31 wd:Q3231690 ; wdt:P279 ?c .", 200, 3, "model"),
]
# the selectors of the original car garage, under their old name
CAR_SELECTORS = [(name, sel, limit) for fam, name, sel, limit, _, _ in VEHICLE_SELECTORS if fam == "car"]

# Specs are Wikidata quantities normalised to SI (psn:): kg, W, m/s, m, m³. Aggregated in the inner query so a model
# with three masses or ten aliases stays one row per maker/class pair.
VEHICLE_Q = """
SELECT ?item ?itemLabel ?itemDescription ?makerLabel ?classLabel ?img ?links ?start ?fr ?aliases ?kg ?w ?ms ?span ?len ?cap ?cc WHERE {{
  {{ SELECT ?item ?links (SAMPLE(?i) AS ?img) (MIN(?s) AS ?start) (SAMPLE(?f) AS ?fr) (GROUP_CONCAT(DISTINCT ?a; separator="|") AS ?aliases)
      (SAMPLE(?kg0) AS ?kg) (SAMPLE(?w0) AS ?w) (SAMPLE(?ms0) AS ?ms) (SAMPLE(?span0) AS ?span) (SAMPLE(?len0) AS ?len)
      (SAMPLE(?cap0) AS ?cap) (SAMPLE(?cc0) AS ?cc) WHERE {{
    {{ SELECT DISTINCT ?item ?links WHERE {{
        {selector}
        ?item wikibase:sitelinks ?links . FILTER(?links > {min_links})
    }} ORDER BY DESC(?links) LIMIT {limit} }}
    ?item {image} ?i .
    OPTIONAL {{ ?item wdt:P571|wdt:P606|wdt:P729 ?s }}
    OPTIONAL {{ ?item rdfs:label ?f FILTER(LANG(?f) = "fr") }}
    OPTIONAL {{ ?item skos:altLabel ?a FILTER(LANG(?a) IN ("en", "mul", "fr")) }}
    OPTIONAL {{ ?item p:P2067/psn:P2067/wikibase:quantityAmount ?kg0 }}
    OPTIONAL {{ ?item p:P2109/psn:P2109/wikibase:quantityAmount ?w0 }}
    OPTIONAL {{ ?item p:P2052/psn:P2052/wikibase:quantityAmount ?ms0 }}
    OPTIONAL {{ ?item p:P2050/psn:P2050/wikibase:quantityAmount ?span0 }}
    OPTIONAL {{ ?item p:P2043/psn:P2043/wikibase:quantityAmount ?len0 }}
    OPTIONAL {{ ?item wdt:P1083 ?cap0 }}
    OPTIONAL {{ ?item p:P8628/psn:P8628/wikibase:quantityAmount ?cc0 }}
  }} GROUP BY ?item ?links }}
  OPTIONAL {{ ?item wdt:P176 ?maker }}
  OPTIONAL {{ ?item wdt:P279 ?class }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en,mul,fr". }}
}}"""


def _num(v: str | None) -> float | None:
    try:
        x = float(v) if v not in (None, "") else None
    except ValueError:
        return None
    return x if x is not None and x > 0 else None


def wikidata_specs(d: dict) -> dict:
    """The figures Wikidata has, in the units the app shows: hp, kg, km/h, seats, wingspan and length in m, litres."""
    out: dict = {}
    if (w := _num(d.get("w"))) and w < 2e8:
        out["hp"] = round(w / 735.5)  # metric horsepower, like the sheet
    if (kg := _num(d.get("kg"))) and kg < 5e8:
        out["kg"] = round(kg)
    if (ms := _num(d.get("ms"))) and ms < 1500:
        out["vmax"] = round(ms * 3.6)
    if (cap := _num(d.get("cap"))) and cap < 10000:
        out["seats"] = int(cap)
    if (span := _num(d.get("span"))) and span < 200:
        out["span"] = round(span, 1)
    if (ln := _num(d.get("len"))) and ln < 500:
        out["length"] = round(ln, 2)
    if (cc := _num(d.get("cc"))) and cc < 0.1:
        out["litres"] = round(cc * 1000, 2)
    return {k: v for k, v in out.items() if v}


def _vehicle_item(q_: str, d: dict, family: str, kind: str) -> Item | None:
    label = d.get("itemLabel", q_)
    if label == q_:
        return None
    maker = ", ".join(m for m in d.get("makerLabel", [])[:2] if not m.startswith("Q"))
    classes = [c for c in d.get("classLabel", []) if not c.startswith("Q")][:3]
    year = (d.get("start") or "")[:4]
    aliases = [a for a in (d.get("aliases") or "").split("|") if a and a != label][:8]
    fr = d.get("fr") if d.get("fr") and d.get("fr") != label else None
    meta = {"family": family, "kind": kind, "maker": maker, "description": d.get("itemDescription"),
            **({"aliases": aliases} if aliases else {}), **({"fr": fr} if fr else {}), **wikidata_specs(d)}
    if family == "air" and meta.get("seats", 0) > 900:  # the largest airliner holds 853: a small one with 1,100 is a slip
        del meta["seats"]
    return Item(
        id=f"cars:{q_}", title=label, subtitle=" · ".join(x for x in (maker, year) if x),
        image=commons_image(d.get("img")), url=f"https://en.wikipedia.org/wiki/Special:Search?search={label.replace(' ', '%20')}",
        tags=classes + ([maker] if maker else []),
        text=f"{label}. {d.get('itemDescription', '')}. {maker}. {', '.join(classes)}. {', '.join(aliases)}.",
        date=f"{year}-01-01" if year.isdigit() else None, pop=float(d.get("links", 0)),
        links={"wikidata": f"https://www.wikidata.org/wiki/{q_}",
               "pinterest": f"https://www.pinterest.com/search/pins/?q={label.replace(' ', '%20')}"},
        meta=meta,
    )


def vehicle_query(fam: str, name: str) -> str:
    """The SPARQL of one selector (also handy to paste into query.wikidata.org)."""
    fill = {"makes": _named(DREAM_MAKES),
            "models": _named(DREAM_MODELS), "classes": DREAM_CLASSES}
    _, _, sel, limit, min_links, kind = next(s for s in VEHICLE_SELECTORS if s[0] == fam and s[1] == name)
    return VEHICLE_Q.format(selector=sel.format(**fill), limit=limit, min_links=min_links,
                            image="wdt:P18|wdt:P154" if kind == "maker" else "wdt:P18")


_missed: set[str] = set()  # families with a query that failed in this build


def cars(families: list[str] | None = None) -> list[Item]:
    """The whole garage: cars, motorbikes, bicycles, scooters, boards, aircraft, boats, trucks. Each Wikidata selector
    runs on its own; one that times out costs only its own slice (the exporter tops it up from last week's export)."""
    seen: dict[str, tuple[dict, str, str]] = {}
    _missed.clear()
    for fam, name, _, _, _, kind in VEHICLE_SELECTORS:
        if families and fam not in families:
            continue
        try:
            part = _group(_rows(vehicle_query(fam, name)), ("makerLabel", "classLabel"))
        except Exception as e:  # noqa: BLE001
            log.warning("garage selector %s/%s failed: %s", fam, name, e)
            _missed.add(fam)
            continue
        for k, v in part.items():
            seen.setdefault(k, (v, fam, kind))  # the first family to claim a model keeps it
    for q_, d, fam in wanted(set(seen), families):
        seen[q_] = (d, fam, "model")
    items = [it for q_, (d, fam, kind) in seen.items() if (it := _vehicle_item(q_, d, fam, kind))]
    apply_car_prices([i for i in items if i.meta.get("family") == "car"])
    items = tidy(items)  # names first, so that the 1957 sheet and price go to the 1957 car
    priced = apply_car_prices([i for i in items if i.meta.get("family") == "car"])
    specced = apply_car_specs(items)
    add_specs(items)
    new_prices(items)
    add_picks(items, families)
    items = tidy(items)
    log.info("dream garage: %d (%d with a price, %d with curated specs) %s", len(items), priced, specced,
             " ".join(f"{k}={v}" for k, v in family_counts(items).items()))
    return items


def family_counts(items: list) -> dict[str, int]:
    """Items per family, in FAMILIES order (items from before families existed are cars)."""
    out = dict.fromkeys(FAMILIES, 0)
    for it in items:
        meta = it.meta if isinstance(it, Item) else it.get("meta") or {}
        fam = meta.get("family") or "car"
        out[fam] = out.get(fam, 0) + 1
    return out


def merge_kept_cars(items: list[Item], old: list[dict], keep_below: float = 0.6) -> list[Item]:
    """A family with a query that failed this week, or that came back much smaller, gets last week's missing items back, so
    one slow selector doesn't take 600 aircraft away. Families that came back whole are left alone."""
    new = family_counts(items)
    have = {it.id for it in items}
    out = list(items)
    for fam, n_old in family_counts(old).items():
        if n_old and (fam in _missed or new.get(fam, 0) < keep_below * n_old):
            back = [o for o in old if ((o.get("meta") or {}).get("family") or "car") == fam and o["id"] not in have]
            out += [Item(**{**o, "meta": {**(o.get("meta") or {}), "family": fam}}) for o in back]
            log.warning("garage family %s: %d items vs %d last week, %d kept from last week", fam, new.get(fam, 0), n_old, len(back))
    return tidy(out)


def _wiki_image(page: str) -> str | None:
    """Lead image of an English Wikipedia page (REST summary; open data, one call per spec'd car)."""
    import json
    import urllib.parse
    import urllib.request

    try:
        req = urllib.request.Request(f"https://en.wikipedia.org/api/rest_v1/page/summary/{urllib.parse.quote(page)}",
                                     headers={"User-Agent": "CineGraph/1.0 (weekly catalogue build)"})
        with urllib.request.urlopen(req, timeout=20) as r:
            j = json.load(r)
        return (j.get("originalimage") or j.get("thumbnail") or {}).get("source")
    except Exception:  # noqa: BLE001 - a missing photo is fine
        return None


SPEC_KEYS = ("specs_of", "engine", "cyl", "litres", "hp", "nm", "seats", "drive", "gearbox", "zero100", "vmax", "kg", "body", "span")


def apply_car_specs(items: list[Item]) -> int:
    """config/car_specs.yaml: engine, power, seats... on the matching car, and the cars Wikidata lacks added."""
    from importlib import resources

    import yaml

    cfg = yaml.safe_load(resources.files("cinegraph").joinpath("config/car_specs.yaml").read_text("utf-8"))
    by_title = {_fold(it.title): it for it in items}
    n = 0
    for title, sp in (cfg.get("cars") or {}).items():
        it = by_title.get(_fold(title))
        if it is None:
            slug = _fold(title).replace(" ", "-").replace("(", "").replace(")", "").replace("/", "-")
            wiki = sp.get("wiki")
            it = Item(id=f"cars:spec-{slug}", title=title, subtitle=" · ".join(str(x) for x in (sp.get("maker"), sp.get("year")) if x),
                      image=_wiki_image(wiki) if wiki else None,
                      url=f"https://en.wikipedia.org/wiki/{wiki}" if wiki else None,
                      tags=[t for t in (sp.get("body"), sp.get("maker")) if t],
                      date=f"{sp['year']}-01-01" if sp.get("year") else None, pop=30.0,
                      links={"pinterest": f"https://www.pinterest.com/search/pins/?q={title.replace(' ', '%20')}"},
                      meta={"maker": sp.get("maker"), "description": sp.get("body"), "family": sp.get("family", "car"), "kind": "model"})
            items.append(it)
        specs = {k: sp[k] for k in SPEC_KEYS if sp.get(k) is not None}
        it.meta.update(specs)
        if also := [x for x in sp.get("also", []) if x not in it.meta.get("aliases", [])]:
            it.meta["aliases"] = also + it.meta.get("aliases", [])
        if sp.get("price"):
            it.meta.update(price=int(sp["price"][0]), price_approx=True, price_kind=sp["price"][1])
        it.text = f"{it.text} {sp.get('engine', '')} {sp.get('hp', '')} hp {sp.get('body', '')} {sp.get('drive', '')}".strip()
        n += 1
    return n


def refresh_kept_cars(items: list[dict]) -> int:
    """When last week's car export is kept (Wikidata timed out), still bring the curated specs up to date on it."""
    from importlib import resources

    import yaml

    cfg = yaml.safe_load(resources.files("cinegraph").joinpath("config/car_specs.yaml").read_text("utf-8"))
    by_title = {_fold(it["title"]): it for it in items}
    n = 0
    for title, sp in (cfg.get("cars") or {}).items():
        it = by_title.get(_fold(title))
        if it is None:
            continue
        meta = it.setdefault("meta", {})
        meta.update({k: sp[k] for k in SPEC_KEYS if sp.get(k) is not None})
        if sp.get("price"):
            meta.update(price=int(sp["price"][0]), price_approx=True, price_kind=sp["price"][1])
        n += 1
    return n


def car_price(title: str, maker: str, year: str | None) -> tuple[int, str] | None:
    """(euros, "new" | "market" | "from") from config/car_prices.yaml, or None."""
    from importlib import resources

    import yaml

    global _PRICES
    if "_PRICES" not in globals():
        cfg = yaml.safe_load(resources.files("cinegraph").joinpath("config/car_prices.yaml").read_text("utf-8"))
        _PRICES = ({_fold(k): (int(v[0]), v[1]) for k, v in cfg["models"].items()},
                   {_fold(k): int(v) for k, v in cfg["makes_from"].items()})
    models, makes = _PRICES
    t = _fold(title)
    if t in models:
        return models[t]
    if year and year.isdigit() and int(year) >= 2015:
        for mk, eur in makes.items():
            if _fold(maker).startswith(mk) or t.startswith(mk):
                return eur, "from"
    return None


def apply_car_prices(items: list[Item]) -> int:
    n = 0
    for it in items:
        year = (it.date or "")[:4] or None
        p = car_price(it.title, it.meta.get("maker", ""), year)
        if p:
            it.meta.update(price=p[0], price_approx=True, price_kind=p[1])
            n += 1
    return n


# ------------------------------------------------------------------ brands
BRANDS_Q = """
SELECT ?item ?itemLabel ?itemDescription ?countryLabel ?logo ?img ?links ?site ?indLabel WHERE {
  { SELECT DISTINCT ?item ?links WHERE {
      { ?item wdt:P31 wd:Q1618899 } UNION { ?item wdt:P31 wd:Q3661311 } UNION { ?item wdt:P31 wd:Q76213285 }
      UNION { ?item wdt:P452 wd:Q11828862 } UNION { ?item wdt:P452 wd:Q3231404 }
      ?item wikibase:sitelinks ?links . FILTER(?links > 6)
  } ORDER BY DESC(?links) LIMIT 700 }
  OPTIONAL { ?item wdt:P154 ?logo }
  OPTIONAL { ?item wdt:P18 ?img }
  OPTIONAL { ?item wdt:P17 ?country }
  OPTIONAL { ?item wdt:P856 ?site }
  OPTIONAL { ?item wdt:P452 ?ind }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul,fr". }
}"""


GENERIC_BRANDS = {"fashion", "clothing", "textile", "retail", "fashion house", "fast fashion"}


def brands() -> list[Item]:
    g = _group(_rows(BRANDS_Q), ("indLabel",))
    items = []
    for q, d in g.items():
        label = d.get("itemLabel", q)
        img = d.get("img") or d.get("logo")
        if label == q or not img or label.lower() in GENERIC_BRANDS:
            continue
        inds = [i for i in d.get("indLabel", []) if not i.startswith("Q")][:3]
        items.append(Item(
            id=f"brands:{q}", title=label, subtitle=d.get("countryLabel", ""),
            image=commons_image(img), url=d.get("site"),
            tags=inds + ([d["countryLabel"]] if d.get("countryLabel") else []),
            text=f"{label}. {d.get('itemDescription', '')}. {', '.join(inds)}.", pop=float(d.get("links", 0)),
            links={"wikidata": f"https://www.wikidata.org/wiki/{q}",
                   "pinterest": f"https://www.pinterest.com/search/pins/?q={label.replace(' ', '%20')}"},
            meta={"description": d.get("itemDescription"), "logo": commons_image(d.get("logo"), 200)},
        ))
    log.info("brands: %d", len(items))
    return items
