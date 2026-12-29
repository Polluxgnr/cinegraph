"""Vehicles read on Wikipedia and prices read in ADEME's file: pure parsing, no network."""
import re

import pytest

from cinegraph.domains import ademe, garage_wiki as gw
from cinegraph.domains.base import Item

GOLF = """{{Infobox automobile
| name = Volkswagen Golf
| manufacturer = [[Volkswagen]]
| production = 1974–present
| layout = [[Front-engine, front-wheel-drive layout|Front-engine, front-wheel-drive]]
}}
== First generation ==
{{Infobox automobile
| name = Golf Mk1{{efn|Typ 17}}
| production = 1974–1983
| engine = {{convert|1.6|L|cc|abbr=on}} [[Inline-four engine|I4]]
| weight = {{convert|790|-|970|kg|lb}}
}}
== Eighth generation ==
{{Infobox automobile
| name = Golf Mk8
| production = 2019–present
| powerout = {{convert|90|-|333|PS|kW bhp|0}}
| weight = {{cvt|1255|kg}}
}}"""


class Answer:
    def __init__(self, j):
        self.j = j

    def json(self):
        return self.j


class FakeWiki:
    """The two APIs: pages with their wikitext, and the entities they belong to."""

    def __init__(self, pages, redirects=None, entities=None):
        self.pages, self.redirects, self.ents = pages, redirects or {}, entities or {}

    def get(self, url, **q):
        if url == gw.WIKIDATA:
            return Answer({"entities": {i: self.ents[i] for i in q["ids"].split("|") if i in self.ents}})
        asked = [self.redirects.get(t, t) for t in q["titles"].split("|")]
        return Answer({"query": {"redirects": [{"from": a, "to": b} for a, b in self.redirects.items()],
                                 "pages": [self.pages.get(t, {"title": t, "missing": True}) for t in dict.fromkeys(asked)]}})


def page(title, qid, text):
    return {"title": title, "pageprops": {"wikibase_item": qid}, "description": "car", "pageimage": "x.jpg",
            "revisions": [{"slots": {"main": {"content": text}}}]}


@pytest.mark.parametrize(("value", "what", "expected"), [
    ("{{convert|300|kW|PS hp|0|abbr=on}}", "hp", [407.9]),
    ("300 kW (402 hp)", "hp", [407.9, 407.6]),
    ("{{convert|1,255|-|1,430|kg|lb}}", "kg", [1255, 1430]),
    ("155 mph", "vmax", [249.4]),
    ("{{convert|400|Nm|lbft}}", "hp", []),  # a torque is no power
    ("", "hp", []),
])
def test_quantities_in_every_notation(value, what, expected):
    assert [round(x, 1) for x in gw.quantities(value, what)] == expected


def test_a_box_gives_ranges_and_ignores_the_absurd():
    box = {"engine": "[[V8 engine|V8]] / [[V6 engine|V6]]", "power": "{{cvt|100|kW}} – {{cvt|300|kW}}", "weight": "12 kg", "layout": "[[rear-wheel-drive]]"}
    d = gw.read_box(box, "car")
    assert (d["hp_min"], d["hp"]) == (136, 408) and d["engine"] == "V8 / V6" and d["drive"] == "RWD"
    assert "kg" not in d  # nobody sells a 12 kg car
    assert gw.read_box({"electric_motor": "{{cvt|150|kW}}"}, "car") == {"hp": 204, "engine": "Electric"}
    assert gw.read_box({"power": "{{cvt|0.35|kW}}", "weight": "12.5 kg"}, "scooter") == {"hp": 0.5, "kg": 12}


def test_figures_come_from_the_latest_generation_together():
    d = gw.page_specs(GOLF, "car")
    assert d["specs_of"] == "Golf Mk8" and (d["hp_min"], d["hp"], d["kg"]) == (90, 333, 1255)
    assert [(g["name"], g["years"]) for g in d["generations"]] == [("Golf Mk1", "1974–1983"), ("Golf Mk8", "2019–")]
    assert d["made_now"] and d["start"] == 1974 and d["drive"] == "FWD"
    assert gw.page_specs("No box here", "car") == {}


def test_power_from_the_engine_tables_leaves_races_out():
    text = "{{Infobox automobile\n| name = X\n}}\n{|\n| 1.6 || {{cvt|110|PS}}\n|-\n| 2.0 || {{cvt|220|PS}}\n|-\n| Group B race car || {{cvt|600|PS}}\n|-\n| starter || {{cvt|40|PS}}\n|}"
    d = gw.page_specs(text, "car")
    assert (d["hp_min"], d["hp"]) == (110, 220)


def test_wanted_adds_only_what_is_missing_and_follows_redirects(monkeypatch, caplog):
    monkeypatch.setattr(gw, "models_config", lambda: {"car": ["VW Golf", "Ghost car", "Peugeot 208"], "moto": ["Never asked"]})
    peugeot = "{{Infobox automobile\n| name = 208\n| manufacturer = [[Peugeot]]{{efn|Also in Morocco}}\n}}"
    wiki = FakeWiki({"Volkswagen Golf": page("Volkswagen Golf", "Q1", GOLF), "Peugeot 208": page("Peugeot 208", "Q2", peugeot)}, {"VW Golf": "Volkswagen Golf"},
                    {"Q2": {"sitelinks": {"enwiki": {"title": "Peugeot 208"}, "frwiki": {}, "commonswiki": {}}, "labels": {"fr": {"value": "Peugeot 208"}}, "aliases": {"mul": [{"value": "208"}]}}})
    monkeypatch.setattr(gw, "entities", lambda qids, http=None, real=gw.entities: real(qids, wiki))
    out = gw.wanted({"Q1"}, ["car"], wiki)
    assert [(q, d["itemLabel"], d["makerLabel"], d["links"], d["aliases"], f) for q, d, f in out] == [("Q2", "Peugeot 208", ["Peugeot"], 2, "208", "car")]
    assert "Ghost car" in caplog.text


def test_add_specs_keeps_our_figures():
    wiki = FakeWiki({"Golf": page("Golf", "Q1", GOLF)}, entities={q: {"sitelinks": {"enwiki": {"title": "Golf"}}} for q in ("Q1", "Q2")})
    bare = Item(id="cars:Q1", title="Volkswagen Golf", meta={"family": "car"})
    ours = Item(id="cars:Q2", title="Volkswagen Golf R", meta={"family": "car", "hp": 320, "specs_of": "Golf R (Mk8)"})
    plane = Item(id="cars:Q3", title="Concorde", meta={"family": "air"})
    assert gw.add_specs([bare, ours, plane], wiki) == 2
    assert bare.meta["hp"] == 333 and bare.meta["hp_min"] == 90 and bare.meta["specs_from"] == "Wikipedia" and bare.date == "1974-01-01"
    assert ours.meta["hp"] == 320 and "hp_min" not in ours.meta and "kg" not in ours.meta and ours.meta["specs_of"] == "Golf R (Mk8)"
    assert plane.meta == {"family": "air"}


def test_a_failed_page_batch_costs_only_itself():
    class Down:
        def get(self, url, **q):
            raise TimeoutError

    assert gw.pages(["A"], Down()) == {} and gw.entities(["Q1"], Down()) == {}


def test_the_list_has_no_double_and_no_empty_family():
    cfg = gw.models_config()
    assert len(cfg["car"]) > 250 and all(cfg.values())
    every = [t for ts in cfg.values() for t in ts]
    assert len(every) == len(set(every)) and not [t for t in every if re.search(r"[|#\[\]]", t)]


@pytest.mark.parametrize(("make", "model", "name"), [
    ("B.M.W.", "318", "bmw 3 series"), ("MERCEDES", "E 200", "mercedes-benz e-class"), ("MERCEDES", "C 63 AMG", ""), ("RENAULT", "CLIO", "renault clio"),
])
def test_ademe_names(make, model, name):
    assert ademe.model_name(make, model) == name


def test_ademe_prices_are_the_cheapest_version_and_never_replace_ours():
    row = lambda **k: {"Marque": "RENAULT", "Modèle": "CLIO", "Energie": "ESSENCE", **k}  # noqa: E731
    rows = [row(Prix_véhicule=19_849, Puissance_maximale=67, Poids_à_vide=1040), row(Prix_véhicule=24_000, Puissance_maximale=105, Poids_à_vide=1238), row(Prix_véhicule=None)]

    class Http:
        def get(self, url, **q):
            return Answer({"results": rows})

    clio = Item(id="cars:Q1", title="Renault Clio", meta={"family": "car"})
    priced = Item(id="cars:Q2", title="Renault Clio", meta={"family": "car", "price": 5000, "price_kind": "market"})
    assert ademe.new_prices([clio, priced], Http()) == 1
    assert clio.meta == {"family": "car", "price": 19_800, "price_kind": "from", "price_from": "ADEME", "hp": 143, "hp_min": 91, "kg": 1040, "kg_max": 1238}
    assert priced.meta["price"] == 5000 and priced.meta["price_kind"] == "market"


def test_ademe_down_is_no_drama():
    class Down:
        def get(self, url, **q):
            raise OSError

    assert ademe.new_prices([Item(id="cars:Q1", title="X", meta={})], Down()) == 0
