"""Vehicles read on English Wikipedia: the well-known models Wikidata's queries miss (config/garage_models.yaml), and for
every car, motorbike and scooter the figures its page's infobox gives (power, weight, top speed, engine, generations).

The MediaWiki API answers for many pages at once and rarely times out, unlike the SPARQL endpoint. Figures are facts taken
from pages under CC BY-SA; an item that uses them says so in `specs_from`."""
from __future__ import annotations

import logging
import re
from collections.abc import Iterable
from importlib import resources

import yaml

from .base import Http, Item

log = logging.getLogger(__name__)
WIKI, WIKIDATA = "https://en.wikipedia.org/w/api.php", "https://www.wikidata.org/w/api.php"
NOT_WIKIPEDIA = {"commonswiki", "specieswiki", "metawiki", "wikidatawiki"}
READ = {"car", "moto", "scooter"}  # families whose infobox has figures worth reading
BOX = re.compile(r"\{\{\s*Infobox\s+(automobile|electric vehicle|motorcycle)\b", re.I)

HP, KG, KMH = "hp", "kg", "vmax"
# power in metric horsepower, the "ch" of a French registration and the figure European makers print
UNITS = {"hp": (HP, 1.01387), "bhp": (HP, 1.01387), "ps": (HP, 1.0), "cv": (HP, 1.0), "metric hp": (HP, 1.0), "kw": (HP, 1.35962),
         "kg": (KG, 1.0), "lb": (KG, 0.453592), "lbs": (KG, 0.453592), "km/h": (KMH, 1.0), "kph": (KMH, 1.0), "mph": (KMH, 1.609344)}
# what a figure can be, per family: anything else is a typo or another quantity (torque, a trailer's load)
SANE = {"car": {HP: (4, 2500), KG: (300, 5000), KMH: (20, 600)}, "moto": {HP: (1, 330), KG: (40, 500), KMH: (30, 450)},
        "scooter": {HP: (0.2, 80), KG: (8, 350), KMH: (15, 200)}}
_NUM = r"\d[\d,]*(?:\.\d+)?"


def clean(s: str) -> str:
    """Wikitext without its references, comments and markup."""
    s = re.sub(r"<!--.*?-->", "", s, flags=re.S)
    s = re.sub(r"<ref[^>/]*/>|<ref.*?</ref>", "", s, flags=re.S | re.I)
    s = re.sub(r"\{\{\s*(?:nbsp|thinsp|spaces)\s*\}\}|&nbsp;|&thinsp;", " ", s, flags=re.I)
    s = re.sub(r"\{\{\s*(?:citation needed|cn|when|clarify|efn|sfn)\b[^{}]*\}\}", "", s, flags=re.I)
    s = re.sub(r"\[\[(?:[^\]|]*\|)?([^\]]*)\]\]", r"\1", s)
    s = re.sub(r"<br\s*/?>|<[^>]+>", " ", s)
    return s.replace("'''", "").replace("''", "").replace("−", "-")


def _inside(text: str, start: int) -> str:
    """The template that opens at `start`, braces balanced."""
    depth, i = 0, start
    while i < len(text) - 1:
        two = text[i:i + 2]
        if two == "{{":
            depth, i = depth + 1, i + 2
        elif two == "}}":
            depth, i = depth - 1, i + 2
            if not depth:
                return text[start + 2:i - 2]
        else:
            i += 1
    return text[start + 2:]


def _split(body: str) -> list[str]:
    """Cut on the pipes that separate this template's own fields."""
    out, depth, last, i = [], 0, 0, 0
    while i < len(body):
        two = body[i:i + 2]
        if two in ("{{", "[["):
            depth, i = depth + 1, i + 2
            continue
        if two in ("}}", "]]"):
            depth, i = depth - 1, i + 2
            continue
        if body[i] == "|" and depth == 0:
            out.append(body[last:i])
            last = i + 1
        i += 1
    return [*out, body[last:]]


def infoboxes(text: str) -> list[dict[str, str]]:
    """Every vehicle infobox of a page, top to bottom: the model's first, then its generations'."""
    text = re.sub(r"<!--.*?-->", "", text, flags=re.S)
    text = re.sub(r"<ref[^>/]*/>|<ref.*?</ref>", "", text, flags=re.S | re.I)
    out = []
    for m in BOX.finditer(text):
        fields = {}
        for part in _split(_inside(text, m.start()))[1:]:
            k, eq, v = part.partition("=")
            if eq and v.strip():
                fields[k.strip().lower().replace(" ", "_")] = v.strip()
        out.append(fields)
    return out


def _numbers(s: str) -> list[float]:
    return [float(x.replace(",", "")) for x in re.findall(_NUM, s)]


def quantities(value: str, what: str) -> list[float]:
    """Every `what` ("hp", "kg", "vmax") a field gives, from {{convert|706|kW|PS hp}} or "300 kW (402 hp)"."""
    s = clean(value)
    out: list[float] = []

    def convert(m: re.Match) -> str:
        args = [a.strip() for a in m.group(1).split("|") if "=" not in a]
        nums: list[float] = []
        for a in args:
            unit = UNITS.get(a.lower())
            if unit:
                if unit[0] == what:
                    out.extend(n * unit[1] for n in nums)
                break
            nums += _numbers(a)
        return " "

    s = re.sub(r"\{\{\s*(?:convert|cvt)\s*\|([^{}]*)\}\}", convert, s, flags=re.I)
    if out:
        return out
    units = "|".join(sorted((re.escape(u) for u, (w, _) in UNITS.items() if w == what), key=len, reverse=True))
    for m in re.finditer(rf"({_NUM})(?:\s*[-–]\s*({_NUM}))?\s*({units})\b", s, flags=re.I):
        out += [float(x.replace(",", "")) * UNITS[m.group(3).lower()][1] for x in m.groups()[:2] if x]
    return out


ENGINES = [("Electric", r"\belectric\b(?! hybrid)"), ("Hybrid", r"hybrid|PHEV|HEV"), ("V16", r"\bV16\b"), ("W16", r"\bW16\b"), ("V12", r"\bV-?12\b|\bflat-12\b"),
           ("W12", r"\bW12\b"), ("V10", r"\bV-?10\b"), ("V8", r"\bV-?8\b"), ("V6", r"\bV-?6\b|\bVR6\b"), ("Flat-6", r"\bflat-(?:6|six)\b|\b[FHB]6\b|\bboxer-6\b"),
           ("Inline-6", r"\b(?:inline|straight)-(?:6|six)\b|\b[IL]6\b"), ("Inline-5", r"\b(?:inline|straight)-(?:5|five)\b|\b[IL]5\b"),
           ("Inline-4", r"\b(?:inline|straight)-(?:4|four)\b|\b[IL]4\b"), ("Flat-4", r"\bflat-(?:4|four)\b|\b[FHB]4\b"), ("V4", r"\bV-?4\b"),
           ("Inline-3", r"\b(?:inline|straight)-(?:3|three)\b|\b[IL]3\b|\btriple\b"), ("Rotary", r"wankel|rotary|twin-rotor"),
           ("Flat-twin", r"\bflat-(?:2|twin)\b"), ("V-twin", r"\b[VL]-(?:2|twin)\b"), ("Parallel twin", r"\bparallel[- ]twin\b|\b(?:inline|straight)-twin\b"),
           ("Single-cylinder", r"\bsingle(?:[- ]cylinder)?\b")]
DRIVES = [("RWD", r"rear-wheel[- ]drive|\bRWD\b|\bRR\b|\bMR\b"), ("AWD", r"(?:four|all)-wheel[- ]drive|\bAWD\b|\b4WD\b|\bRMR4\b"), ("FWD", r"front-wheel[- ]drive|\bFWD\b")]


def _named(rules: list[tuple[str, str]], text: str) -> list[str]:
    return [name for name, pat in rules if re.search(pat, text, re.I)]


def read_box(box: dict[str, str], family: str) -> dict:
    """The figures of one infobox. Several versions give a range: `hp` is the strongest and `hp_min` the mildest,
    `kg` the lightest and `kg_max` the heaviest."""
    out: dict = {}
    sane = SANE.get(family, SANE["car"])

    def values(what: str, *names: str) -> list[float]:
        lo, hi = sane[what]
        for n in names:
            if box.get(n) and (v := [x for x in quantities(box[n], what) if lo <= x <= hi]):
                return v
        return []

    engine = clean(box.get("engine", ""))
    electric = not engine and bool(box.get("electric_motor") or box.get("motor"))
    if hp := values(HP, "power_output", "powerout", "power", "engine", *(["electric_motor", "motor"] if electric else [])):
        out["hp"] = round(max(hp)) or round(max(hp), 1)
        if min(hp) < 0.95 * max(hp):
            out["hp_min"] = round(min(hp)) or round(min(hp), 1)
    if kg := values(KG, "weight", "curb_weight", "wet_weight", "dry_weight"):
        out["kg"] = round(min(kg))
        if max(kg) > 1.05 * min(kg):
            out["kg_max"] = round(max(kg))
    if vmax := values(KMH, "top_speed", "topspeed"):
        out["vmax"] = round(max(vmax))
    kinds = ["Electric"] if electric else [k for k in _named(ENGINES, engine) if k != "Electric"]
    if not electric and box.get("electric_motor") and "Hybrid" not in kinds:
        kinds.append("Hybrid")
    if kinds:
        out["engine"] = " / ".join(kinds[:4])
    if drive := _named(DRIVES, clean(box.get("layout", ""))):
        out["drive"] = " / ".join(drive)
    return out


def years(box: dict[str, str]) -> tuple[int, int | None] | None:
    """(first year, last year or None while it is still made)."""
    text = clean(box.get("production") or box.get("model_years") or "")
    found = [int(y) for y in re.findall(r"\b(1[89]\d\d|20\d\d)\b", text)]
    if not found:
        return None
    return min(found), None if re.search(r"present|current", text, re.I) else max(found)


def _name(box: dict[str, str]) -> str:
    return re.sub(r"\s+", " ", re.sub(r"\{\{[^{}]*\}\}", "", clean(box.get("name", "")))).strip()


def power_in_tables(text: str, family: str) -> list[float]:
    """The powers of a page's engine tables, one row per version: what the infobox leaves out for most family cars."""
    lo, hi = SANE.get(family, SANE["car"])[HP]
    out: list[float] = []
    for line in text.split("\n"):
        line = line.strip()
        # a row of a table; not a lap time, a race car or a concept
        if not line.startswith(("|", "!")) or re.match(r"\|\s*[a-z_ ]+=", line) or re.search(r"\b(?:rac(?:e|ing)|concept|prototype|group [abc4]|gt[34]|rally|tuned?)\b", line, re.I):
            continue
        out += [x for x in quantities(line, HP) if lo <= x <= hi]
    out = [x for x in out if x >= 30]
    return [x for x in out if x > 0.25 * max(out)]  # the 15 hp of a mild hybrid's starter are no version of the car


def page_specs(text: str, family: str) -> dict:
    """What a page says of its vehicle. When the model's own box has no power (a car made for forty years), the figures are
    those of its latest generation, so that power and weight belong to the same car."""
    boxes = infoboxes(text)
    if not boxes:
        return {}
    out = read_box(boxes[0], family)
    generations = []
    for b in boxes[1:]:
        y, name = years(b), _name(b)
        if name and y:
            generations.append((y, {"name": name, "years": f"{y[0]}–{y[1] or ''}" if y[1] != y[0] else str(y[0]), **{k: v for k, v in read_box(b, family).items() if k in ("hp", "kg")}}, b))
    generations.sort(key=lambda g: g[0][0])
    if "hp" not in out:
        strong = [g for g in generations if "hp" in g[1]]
        if strong:
            latest = read_box(strong[-1][2], family)
            out = {**{k: v for k, v in out.items() if k not in ("kg", "kg_max")}, **latest, "specs_of": strong[-1][1]["name"]}
    if "hp" not in out and (table := power_in_tables(text, family)):
        out["hp"] = round(max(table))
        if min(table) < 0.95 * max(table):
            out["hp_min"] = round(min(table))
    if len(generations) > 1:
        out["generations"] = [g[1] for g in generations[-12:]]
    if y := years(boxes[0]):
        out["start"] = y[0]
        if y[1] is None:
            out["made_now"] = True
    return out


# ------------------------------------------------------------------ the two APIs
def _chunks(xs: list, n: int) -> Iterable[list]:
    return (xs[i:i + n] for i in range(0, len(xs), n))


def pages(titles: list[str], http: Http | None = None, batch: int = 20) -> dict[str, dict]:
    """asked title -> {title, qid, description, image, text}. Redirects are followed; a page that doesn't exist is left out."""
    http = http or Http(min_interval=0.5)
    out: dict[str, dict] = {}
    for part in _chunks(list(dict.fromkeys(titles)), batch):
        ask = {"action": "query", "format": "json", "formatversion": 2, "redirects": 1, "titles": "|".join(part), "prop": "revisions|pageprops|description|pageimages",
               "rvprop": "content", "rvslots": "main", "ppprop": "wikibase_item", "piprop": "name", "pilimit": 50, "maxlag": 5}
        found: dict[str, dict] = {}
        to = {t: t for t in part}
        more: dict = {}
        try:
            for _ in range(12):  # long pages come in several answers
                j = http.get(WIKI, **ask, **more).json()
                for kind in ("normalized", "redirects"):
                    for r in j.get("query", {}).get(kind, []):
                        to = {k: (r["to"] if v == r["from"] else v) for k, v in to.items()}
                for p in j.get("query", {}).get("pages", []):
                    if p.get("missing"):
                        continue
                    d = found.setdefault(p["title"], {"title": p["title"]})
                    d.update({k: v for k, v in (("qid", (p.get("pageprops") or {}).get("wikibase_item")), ("description", p.get("description")), ("image", p.get("pageimage"))) if v})
                    if p.get("revisions"):
                        d["text"] = p["revisions"][0]["slots"]["main"]["content"]
                if "continue" not in j:
                    break
                more = j["continue"]
        except Exception as e:  # noqa: BLE001 - these pages wait for next week
            log.warning("wikipedia pages %s...: %s", part[0], e)
        out.update({t: found[to[t]] for t in part if to[t] in found})
    return out


def entities(qids: list[str], http: Http | None = None) -> dict[str, dict]:
    """qid -> {page: its English Wikipedia title, links: how many Wikipedias have it, fr: its French name, aliases}. Names that are the same everywhere sit under "mul"."""
    http = http or Http(min_interval=0.5)
    out: dict[str, dict] = {}
    for part in _chunks(list(dict.fromkeys(qids)), 50):
        try:
            j = http.get(WIKIDATA, action="wbgetentities", format="json", ids="|".join(part), props="sitelinks|labels|aliases", languages="en|mul|fr", maxlag=5).json()
        except Exception as e:  # noqa: BLE001
            log.warning("wikidata entities %s...: %s", part[0], e)
            continue
        for q, e in j.get("entities", {}).items():
            links = e.get("sitelinks") or {}
            out[q] = {"page": (links.get("enwiki") or {}).get("title"), "links": sum(1 for k in links if k.endswith("wiki") and k not in NOT_WIKIPEDIA),
                      "fr": ((e.get("labels") or {}).get("fr") or {}).get("value"), "aliases": [a["value"] for lang in ("en", "mul", "fr") for a in (e.get("aliases") or {}).get(lang, [])][:8]}
    return out


def models_config() -> dict[str, list[str]]:
    return yaml.safe_load(resources.files("cinegraph").joinpath("config/garage_models.yaml").read_text("utf-8"))


def _maker(boxes: list[dict[str, str]]) -> str:
    raw = (boxes or [{}])[0].get("manufacturer", "")
    first = re.split(r"<br|\n|\*|,|\(|\||/", re.sub(r"\{\{\s*(?:ubl|unbulleted list|plainlist|flatlist)\s*\|?", "", re.sub(r"\[\[(?:[^\]|]*\|)?([^\]]*)\]\]", r"\1", raw), flags=re.I).strip("* \n|"))[0]
    return re.sub(r"\{\{.*", "", clean(first)).strip(" {}")  # "Peugeot{{efn|...": a footnote, cut in half above


def wanted(have: set[str], families: list[str] | None = None, http: Http | None = None) -> list[tuple[str, dict, str]]:
    """The vehicles of the list Wikidata's queries didn't bring: [(qid, what _vehicle_item needs, family)]."""
    cfg = {f: t for f, t in models_config().items() if not families or f in families}
    found = {f: pages(t, http) for f, t in cfg.items()}
    for f, t in cfg.items():
        if lost := [x for x in t if x not in found[f]]:
            log.warning("garage: no Wikipedia page for %s: %s", f, ", ".join(lost))
    new = {p["qid"]: (p, f) for f, ps in found.items() for p in ps.values() if p.get("qid") and p["qid"] not in have}
    facts = entities(list(new))
    out = []
    for q, (p, f) in new.items():
        e, boxes = facts.get(q, {}), infoboxes(p.get("text", ""))
        y = years(boxes[0]) if boxes else None
        out.append((q, {"qid": q, "itemLabel": p["title"], "itemDescription": p.get("description"), "makerLabel": [m] if (m := _maker(boxes)) else [],
                        "img": p.get("image"), "links": e.get("links") or 1, "fr": e.get("fr"), "aliases": "|".join(e.get("aliases", [])),
                        **({"start": str(y[0])} if y else {})}, f))
    log.info("garage: %d models added from the list", len(out))
    return out


FILL = ("hp", "hp_min", "kg", "kg_max", "vmax", "engine", "drive")


def add_specs(items: list[Item], http: Http | None = None) -> int:
    """Fills what is missing on cars, motorbikes and scooters from their Wikipedia infobox. What is there already (our own
    sheet, Wikidata) stays: a range is only added with the figure it belongs to."""
    todo = {it.id.split(":", 1)[1]: it for it in items if it.meta.get("family", "car") in READ and it.meta.get("kind", "model") == "model" and re.fullmatch(r"cars:Q\d+", it.id)}
    page_of = {q: e["page"] for q, e in entities(list(todo), http).items() if e.get("page")}
    texts = pages(list(page_of.values()), http)
    n = 0
    for q, title in page_of.items():
        it, p = todo[q], texts.get(title)
        if not p:
            continue
        it.url = f"https://en.wikipedia.org/wiki/{p['title'].replace(' ', '_')}"
        specs = page_specs(p.get("text", ""), it.meta.get("family", "car"))
        if not specs:
            continue
        own = {k for k in FILL if k in it.meta}
        if "hp" in own and it.meta.get("specs_of"):
            own |= {"kg", "vmax"}  # our sheet describes one version: another one's weight doesn't belong next to it
        new = {k: specs[k] for k in FILL if k in specs and k not in own and not (k == "hp_min" and "hp" in own) and not (k == "kg_max" and "kg" in own)}
        it.meta.update(new)
        if new:
            it.meta["specs_from"] = "Wikipedia"
            n += 1
            if specs.get("specs_of") and "hp" in new:
                it.meta["specs_of"] = specs["specs_of"]
        if specs.get("generations"):
            it.meta["generations"] = specs["generations"]
        if specs.get("made_now"):
            it.meta["made_now"] = True
        if not it.date and specs.get("start"):
            it.date = f"{specs['start']}-01-01"
    log.info("garage: %d of %d vehicles completed from Wikipedia", n, len(todo))
    return n
