"""The bikes and e-scooters list: every line usable, sourced, and in the catalogue once."""
from collections import Counter

import pytest

from cinegraph.domains.base import Item
from cinegraph.domains.garage_picks import SPECS, add_picks, picks_config

CFG = picks_config()
KEYS = {"title", "maker", "type", "price", "price_kind", "price_from", "image", "url", *SPECS}


@pytest.mark.parametrize("family", ["bike", "escooter"])
def test_every_line_has_a_source_and_plausible_figures(family):
    rows = CFG[family]
    assert len(rows) >= 30
    assert [t for t, n in Counter(p["title"] for p in rows).items() if n > 1] == []
    for p in rows:
        assert set(p) <= KEYS, p["title"]
        assert p["title"].split()[0] == p["maker"].split("-")[0] and p["type"], p["title"]
        assert all(p[k].startswith("https://") for k in ("url", "image", "price_from") if k in p), p["title"]
        assert 200 <= p.get("price", 500) <= 15000 and p.get("price_kind", "new") in ("new", "from"), p["title"]
        assert 5 < p.get("kg", 10) < 60, p["title"]
        if family == "escooter":
            assert "kg" in p and "vmax" in p and ("watts" in p or "peak" in p), p["title"]
            assert p.get("watts", 0) <= p.get("peak", 1e9), p["title"]


def test_picks_join_the_catalogue_once():
    items = [Item(id="cars:Q1", title="VanMoof S5", meta={"family": "bike"})]
    n = add_picks(items, ["bike"])
    assert n == len(CFG["bike"]) - 1 == len(items) - 1
    assert len({i.id for i in items}) == len(items)
    grizl = next(i for i in items if i.title == "Canyon Grizl AL")
    assert grizl.id == "cars:pick-canyon-grizl-al" and grizl.subtitle == "Canyon" and grizl.meta["type"] == "Gravel bike"
    assert grizl.meta["price"] == 1299 and grizl.meta["price_kind"] == "from" and "price_approx" not in grizl.meta


def test_a_tracked_price_is_marked_approximate():
    items: list[Item] = []
    add_picks(items, ["escooter"])
    f3 = next(i for i in items if i.title == "Segway F3 E")
    assert f3.meta["price_approx"] and f3.meta["price_from"].startswith("https://prixtrottinette.com/") and f3.meta["range"] == 70
    assert add_picks([], ["car"]) == 0
