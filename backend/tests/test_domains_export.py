"""Domain collectors and the static exporter (no network: fixtures only)."""
import numpy as np

from cinegraph.domains.base import commons_image
from cinegraph.domains.recipes import to_item
from cinegraph.domains.youtube import iso_minutes, parse_feed
from cinegraph.export_static import quantize, reaction_chips

FEED = b"""<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
 <entry><yt:videoId>abc123</yt:videoId><title>Les abeilles | ARTE Reportage</title>
  <published>2026-11-01T10:00:00+00:00</published>
  <media:group><media:description>Un documentaire.</media:description>
   <media:community><media:starRating count="678" average="5.00" min="1" max="5"/><media:statistics views="12345"/></media:community></media:group></entry>
 <entry><yt:videoId>short1</yt:videoId><title>Quick one #shorts</title><published>2026-11-02T10:00:00+00:00</published></entry>
 <entry><yt:videoId>short2</yt:videoId><title>Untagged short</title><link rel="alternate" href="https://www.youtube.com/shorts/short2"/></entry>
</feed>"""


def test_youtube_feed_parsing_skips_shorts():
    items = parse_feed(FEED, {"id": "UCx", "name": "ARTE", "lang": "fr", "tags": ["documentary"]})
    assert [i.id for i in items] == ["youtube:abc123"]
    v = items[0]
    assert v.image == "https://i.ytimg.com/vi/abc123/hqdefault.jpg"
    assert v.date == "2026-11-01" and v.pop == 12345 and v.meta["embed"] == "abc123"
    assert "documentary" in v.tags
    assert v.meta["views"] == 12345 and v.meta["likes"] == 678


def test_iso_duration_to_minutes():
    assert iso_minutes("PT1H2M3S") == 62 and iso_minutes("PT12M") == 12 and iso_minutes("PT45S") == 1
    assert iso_minutes("nonsense") is None


def test_recipe_item_has_marmiton_search_link_and_ingredients():
    it = to_item({"idMeal": "1", "strMeal": "Boeuf Bourguignon", "strCategory": "Beef", "strArea": "French",
                  "strMealThumb": "https://x/y.jpg", "strTags": "Stew,Wine", "strIngredient1": "Beef",
                  "strMeasure1": "1kg", "strIngredient2": "", "strInstructions": "Cook slowly."})
    assert it.id == "recipes:1" and it.subtitle == "French · Beef"
    assert it.links["marmiton"].endswith("aqt=Boeuf%20Bourguignon")
    assert it.meta["ingredients"] == ["1kg Beef"]
    assert {"stew", "wine", "beef", "french"} <= set(it.tags)


def test_commons_image_url():
    assert commons_image("http://commons.wikimedia.org/wiki/Special:FilePath/Eiffel%20Tower.jpg") == \
        "https://commons.wikimedia.org/wiki/Special:FilePath/Eiffel%20Tower.jpg?width=600"
    assert commons_image(None) is None


def test_int8_quantisation_keeps_cosines():
    rng = np.random.default_rng(0)
    m = rng.normal(size=(50, 384)).astype(np.float32)
    q, s = quantize(m)
    back = q.astype(np.float32) * s[:, None]
    cos = lambda a, b: (a @ b) / np.linalg.norm(a) / np.linalg.norm(b)  # noqa: E731
    errs = [abs(cos(m[i], m[j]) - cos(back[i], back[j])) for i in range(10) for j in range(10)]
    assert max(errs) < 0.01 and q.dtype == np.int8


def test_reaction_chips_follow_the_title():
    long_film = {"kind": "movie", "runtime": 175, "keywords": ["plot twist"], "genres": ["Thriller"], "extra": {}}
    assert reaction_chips(long_film)[:2] == ["Too long", "Saw the twist coming"]
    sitcom = {"kind": "tv", "number_of_seasons": 9, "keywords": [], "genres": ["Comedy"], "extra": {}}
    assert "Dropped it midway" in reaction_chips(sitcom) and "Not funny" in reaction_chips(sitcom)
    reviewed = {"kind": "movie", "extra": {"review": {"chips": ["Gorgeous but empty"]}}}
    assert reaction_chips(reviewed) == ["Gorgeous but empty"]


def test_movielens_stats_mean_and_count(tmp_path, monkeypatch):
    import numpy as np

    from cinegraph import config
    from cinegraph.export_static import movielens_stats

    d = tmp_path / "movielens" / "ml-test"
    d.mkdir(parents=True)
    np.savez_compressed(d / "ratings.npz", user=np.arange(25), title_id=np.array([7] * 21 + [9] * 4),
                        rating=np.array([4.0] * 20 + [5.0] + [1.0] * 4, dtype=np.float32))
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setenv("MOVIELENS_VARIANT", "ml-test")
    config.get_settings.cache_clear()
    try:
        stats = movielens_stats(min_count=20)
    finally:
        config.get_settings.cache_clear()
    assert stats == {7: (round(85 / 21, 2), 21)}  # title 9 has too few ratings


def test_reduce_dims_keeps_neighbours():
    import numpy as np

    from cinegraph.export_static import reduce_dims

    rng = np.random.default_rng(0)
    base = rng.normal(size=(400, 24))
    m = base @ rng.normal(size=(24, 384))  # 384-d vectors living in a 24-d subspace
    m /= np.linalg.norm(m, axis=1, keepdims=True)
    z, kept = reduce_dims(m, 64)
    assert z.shape == (400, 64) and kept > 0.99
    near = lambda x: np.argsort(-(x @ x[0]))[1:6]  # noqa: E731
    assert set(near(m)) == set(near(z))


def test_car_specs_enrich_and_add(monkeypatch):
    from cinegraph.domains import wikidata_domains as wd
    from cinegraph.domains.base import Item

    monkeypatch.setattr(wd, "_wiki_image", lambda page: f"https://img/{page}.jpg")
    items = [Item(id="cars:Q1", title="Ferrari F40", meta={"maker": "Ferrari"})]
    n = wd.apply_car_specs(items)
    f40 = items[0]
    assert f40.meta["hp"] == 478 and f40.meta["cyl"] == 8 and f40.meta["seats"] == 2
    supra = next(i for i in items if i.title == "Toyota Supra (A80) TRD")
    assert supra.id.startswith("cars:spec-") and supra.image == "https://img/Toyota_Supra.jpg"
    assert supra.meta["engine"].startswith("Inline-6") and supra.meta["price"] == 120000
    assert n == len(items)  # every spec'd car is in the catalogue once


def test_shop_pieces_categories_and_items(monkeypatch):
    from cinegraph.domains import style
    from cinegraph.domains.base import Item

    assert style._category("Hoodies", "Logo hoodie") == "tops"
    assert style._category("", "Cargo pant") == "pants"
    assert style._category("Footwear", "Runner") == "sneakers"
    monkeypatch.setattr(style.time if hasattr(style, "time") else __import__("time"), "sleep", lambda s: None)
    monkeypatch.setattr(style, "shop_products", lambda url, limit=40: [
        {"handle": "zip-hoodie", "title": "Zip Hoodie Black", "type": "Hoodies", "tags": ["fw26"], "price": 89.0,
         "currency": "EUR", "image": "https://cdn/x.jpg", "url": "https://scuffers.com/products/zip-hoodie", "date": "2026-11-01"}])
    brand = Item(id="brands:scuffers", title="Scuffers")
    out = style.shop_pieces([{"name": "Scuffers", "url": "https://scuffers.com", "tags": ["streetwear"]}], {"Scuffers": brand})
    assert out[0].title == "Scuffers Zip Hoodie Black" and out[0].meta["category"] == "tops" and out[0].meta["price"] == 89.0
    assert out[0].related == ["brands:scuffers"]


def test_kept_car_export_still_gets_curated_specs():
    from cinegraph.domains import wikidata_domains as wd

    kept = [{"id": "cars:Q463627", "title": "Ferrari F40", "meta": {"maker": "Ferrari"}}, {"id": "cars:Q9", "title": "Some car"}]
    assert wd.refresh_kept_cars(kept) == 1
    assert kept[0]["meta"]["hp"] == 478 and kept[0]["meta"]["kg"] == 1100
    assert "meta" not in kept[1]


def test_commons_photo_only_when_the_file_is_of_the_piece(monkeypatch):
    from cinegraph.domains import style
    from cinegraph.domains.base import Item

    class R:
        def __init__(self, titles):
            self.titles = titles

        def json(self):
            return {"query": {"pages": {str(i): {"index": i, "title": t, "imageinfo": [{"thumburl": f"https://up/{i}.jpg"}]} for i, t in enumerate(self.titles)}}}

    answers = {"Dr. Martens": ["File:Dr. Martens 1460 02.jpg"], "Our Legacy": ["File:Our Legacy, Bridgwater - geograph.jpg"]}
    monkeypatch.setattr(style.httpx, "get", lambda url, params, **k: R(answers[params["gsrsearch"].split(" 1460")[0].split(" Box")[0]]))
    monkeypatch.setattr(__import__("time"), "sleep", lambda s: None)
    boots = Item(id="brands:piece:dr-martens-1460", title="Dr. Martens 1460 boots", meta={"brand": "Dr. Martens", "kind": "piece"})
    shirt = Item(id="brands:piece:our-legacy-box-shirt", title="Our Legacy Box shirt", meta={"brand": "Our Legacy", "kind": "piece"})
    assert style.commons_piece_photos([boots, shirt]) == 1
    assert boots.image == "https://up/0.jpg" and boots.meta["photo"] is True
    assert shirt.image is None  # a building that shares the brand's name is not the shirt


def _binding(**kw):
    return {k: {"value": str(v)} for k, v in kw.items()}


def test_garage_families_specs_and_search_fields(monkeypatch):
    from cinegraph.domains import wikidata_domains as wd

    def rows(query, retries=2):
        if "wd:Q23866334" in query:  # motorcycle models
            return [_binding(item="http://www.wikidata.org/entity/Q1263388", itemLabel="Ducati Monster", itemDescription="motorcycle",
                             makerLabel="Ducati", classLabel="naked bike", img="Monster.jpg", links=30, start="1993-01-01T00:00:00Z",
                             fr="Ducati Monster", aliases="Il Mostro|Monster", w="73549.1", kg="185", ms="58.33", cc="0.000904"),
                    _binding(item="http://www.wikidata.org/entity/Q1263388", itemLabel="Ducati Monster", makerLabel="Ducati",
                             classLabel="standard motorcycle", img="Monster.jpg", links=30)]
        if "wdt:P1056 wd:Q11442" in query:  # bicycle makers, with a logo
            return [_binding(item="http://www.wikidata.org/entity/Q318730", itemLabel="Canyon Bicycles", img="Canyon logo.svg", links=12)]
        if "wd:Q15056995 ." in query:  # aircraft models (the Ducati can't be an aircraft: first family wins)
            return [_binding(item="http://www.wikidata.org/entity/Q6505", itemLabel="Concorde", makerLabel="Aérospatiale",
                             classLabel="supersonic airliner", img="Concorde.jpg", links=90, span="25.6", cap="128", ms="604")]
        if "wd:Q23039057" in query:
            raise TimeoutError("504")
        return []

    monkeypatch.setattr(wd, "_rows", rows)
    monkeypatch.setattr(wd, "_wiki_image", lambda page: None)
    items = wd.cars()
    by = {i.title: i for i in items}
    monster = by["Ducati Monster"]
    assert monster.id == "cars:Q1263388" and monster.meta["family"] == "moto" and monster.meta["kind"] == "model"
    assert monster.meta["hp"] == 99 and monster.meta["kg"] == 185 and monster.meta["vmax"] == 210 and monster.meta["litres"] == 0.9
    assert monster.meta["aliases"] == ["Il Mostro", "Monster"] and "fr" not in monster.meta  # same as the label
    assert set(monster.tags) == {"naked bike", "standard motorcycle", "Ducati"} and monster.date == "1993-01-01"
    assert "Il Mostro" in monster.text
    canyon = by["Canyon Bicycles"]
    assert canyon.meta["family"] == "bike" and canyon.meta["kind"] == "maker" and canyon.image.startswith("https://commons")
    concorde = by["Concorde"]
    assert concorde.meta["family"] == "air" and concorde.meta["span"] == 25.6 and concorde.meta["seats"] == 128
    # curated sheets of other families keep their family; the buses timing out cost only the buses
    assert by["Kawasaki Ninja H2R"].meta["family"] == "moto" and by["Robinson R44"].meta["family"] == "air"
    counts = wd.family_counts(items)
    assert counts["moto"] >= 2 and counts["bike"] == 1 and list(counts)[:2] == ["car", "moto"]


def test_garage_queries_stay_small():
    from cinegraph.domains import wikidata_domains as wd

    fams = {s[0] for s in wd.VEHICLE_SELECTORS}
    assert fams == set(wd.FAMILIES)
    for fam, name, *_ in wd.VEHICLE_SELECTORS:
        q = wd.vehicle_query(fam, name)
        assert "UNION" not in q and "LIMIT" in q and "{{" not in q and "{selector}" not in q
        assert q.count("{") == q.count("}")
    assert [n for n, *_ in wd.CAR_SELECTORS] == ["makes", "models", "classes"]


def test_garage_keeps_last_weeks_family_when_its_query_failed(tmp_path):
    import json

    from cinegraph.domains import wikidata_domains as wd
    from cinegraph.domains.base import Item
    from cinegraph.export_static import merge_kept

    old = [{"id": f"cars:Q{i}", "title": f"Car {i}", "meta": {"maker": "X"}} for i in range(10)]  # before families: cars
    old += [{"id": f"cars:M{i}", "title": f"Moto {i}", "meta": {"family": "moto"}} for i in range(10)]
    new = [Item(id=f"cars:Q{i}", title=f"Car {i}", meta={"family": "car"}) for i in range(9)]  # cars fine, motos timed out
    new += [Item(id="cars:M0", title="Moto 0", meta={"family": "moto"})]
    (tmp_path / "cars").mkdir()
    (tmp_path / "cars" / "items.json").write_text(json.dumps(old), "utf-8")
    merged = merge_kept(tmp_path, "cars", wd, new)
    counts = wd.family_counts(merged)
    assert counts["car"] == 9 and counts["moto"] == 10  # the car that left stays gone, the motorbikes are back
    assert len({i.id for i in merged}) == len(merged)
    # a domain without the hook, or no export last week: untouched
    assert merge_kept(tmp_path / "nowhere", "cars", wd, new) is new


def test_shops_that_did_not_answer_keep_last_weeks_pieces():
    from cinegraph.domains import style
    from cinegraph.domains.base import Item

    now = [Item(id="brands:lemaire", title="Lemaire", meta={"kind": "brand"}),
           Item(id="brands:shop:bode-shirt", title="Bode shirt", meta={"kind": "piece", "brand": "Bode", "from_shop": True})]
    old = [{"id": "brands:shop:lemaire-croissant", "title": "Lemaire Croissant bag", "meta": {"kind": "piece", "brand": "Lemaire", "from_shop": True}},
           {"id": "brands:shop:bode-old", "title": "Bode old", "meta": {"kind": "piece", "brand": "Bode", "from_shop": True}},
           {"id": "brands:old-curated", "title": "Curated", "meta": {"kind": "piece"}}]
    out = style.merge_kept_brands(now, old)
    ids = {it.id for it in out}
    assert "brands:shop:lemaire-croissant" in ids  # Lemaire's shop was silent this week: its pieces stay
    assert "brands:shop:bode-old" not in ids  # Bode answered: this week's list is the truth
    assert "brands:old-curated" not in ids


def test_catalogue_core_and_extra_rebuild_every_field():
    from cinegraph.export_static import split_catalog

    cat = [{"id": 1, "t": "Heat", "kw": ["heist", "la"], "bd": "/b.jpg", "tr": "abc", "x": {"im": "tt1"}},
           {"id": 2, "t": "Amélie", "kw": ["love"], "g": ["Romance"]},
           {"id": 3, "t": "Solaris", "ne": 0}]
    keys = sorted({k for t in cat for k in t})
    core, extra = split_catalog(cat, keys)
    assert set(extra["cols"]) == {"bd", "tr", "x", "ne"} and "bd" not in core["cols"]
    kw = core["cols"]["kw"]
    assert kw["d"] == ["heist", "la", "love"] and kw["i"] == [[0, 1], [2], None]
    rows = [{} for _ in cat]
    for k, col in core["cols"].items():
        vals = [[col["d"][j] for j in ix] if ix else None for ix in col["i"]] if isinstance(col, dict) else col
        for r, v in zip(rows, vals):
            if v is not None:
                r[k] = v
    for k, col in extra["cols"].items():
        for r, v in zip(rows, col):
            if v is not None:
                r[k] = v
    assert rows == cat
