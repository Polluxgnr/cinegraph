"""Destinations extras: holiday day costs and events (no network: SPARQL rows are built by hand)."""
from cinegraph.domains.base import Item
from cinegraph.domains.places import apply_costs, apply_editions, dated_rows, day_cost, fill_country_codes, series_rows

E = "http://www.wikidata.org/entity/"


def b(**kw) -> dict:
    return {k: {"value": v} for k, v in kw.items()}


def test_day_cost_scales_from_france():
    assert day_cost(0.8, 0.8) == {"budget": 60, "mid": 130, "comfort": 280}
    cheap = day_cost(0.3, 0.8)
    dear = day_cost(1.2, 0.8)
    assert cheap["mid"] < 130 < dear["mid"]
    # a quarter of the budget doesn't follow local prices, so even a very cheap country isn't nearly free
    assert day_cost(0.01, 1)["mid"] >= 30


def test_country_codes_and_costs_reach_every_place():
    fr = Item(id="places:Q142", title="France", tags=["country"], meta={"cc": "FR", "fr": "France"})
    th = Item(id="places:Q869", title="Thailand", tags=["country"], meta={"cc": "TH", "fr": "Thaïlande"})
    island = Item(id="places:Q1", title="Ko Phi Phi", tags=["island"], meta={"country": "Thailand"})
    city = Item(id="places:Q90", title="Paris", tags=["city"], meta={"country": "France", "cc": "FR"})
    nowhere = Item(id="places:Q2", title="Atlantis", meta={"country": "Atlantis"})
    items = [fr, th, island, city, nowhere]
    assert fill_country_codes(items) == 1 and island.meta["cc"] == "TH"
    assert apply_costs(items, {"FR": 0.8, "TH": 0.3}) == 4
    assert city.meta["day"] == [60, 130, 280] and city.meta["plr"] == 1.0
    assert island.meta["day"][1] < 130 and "day" not in nowhere.meta


def test_series_rows_months_places_and_skips():
    rows = [
        b(item=E + "Q102400", itemLabel="Oktoberfest", links="84", iso="DE", locCoord="Point(11.55 48.13)", locLabel="Munich",
          sp="1810-10-12T00:00:00Z|11"),
        b(item=E + "Q1143768", itemLabel="Falles", links="40", iso="ES", coord="Point(-0.37 39.47)", month=E + "Q110"),
        b(item=E + "Q1143768", itemLabel="Falles", links="40", iso="ES", coord="Point(-0.37 39.47)", month=E + "Q110"),
        b(item=E + "Q19809", itemLabel="Christmas", links="200"),  # nowhere in particular
        b(item=E + "Q5", itemLabel="Old fair", links="20", iso="FR", sp="1500-01-01T00:00:00Z|9"),  # year only
    ]
    evs = {e["id"]: e for e in series_rows(rows, "festival")}
    assert set(evs) == {"Q102400", "Q1143768", "Q5"}
    assert evs["Q102400"]["months"] == [9] and evs["Q102400"]["where"] == "Munich" and evs["Q102400"]["lat"] == 48.13
    assert evs["Q1143768"]["months"] == [2] and evs["Q1143768"]["cc"] == ["ES"]
    assert "months" not in evs["Q5"]


def test_editions_give_next_date_past_and_usual_month():
    evs = [{"id": "Q606649", "name": "Tomorrowland"}]
    rows = [b(series=E + "Q606649", start=f"{y}-07-{d}T00:00:00Z", prec="11", end=f"{y}-07-{d + 9}T00:00:00Z")
            for y, d in ((2023, 21), (2024, 19), (2025, 18), (2026, 17))]
    apply_editions(evs, rows, "2026-07-20")
    e = evs[0]
    assert e["next"] == "2026-07-17" and e["nextEnd"] == "2026-07-26"  # still on today
    assert e["past"] == ["2023-07-21", "2024-07-19", "2025-07-18"] and e["months"] == [6]


def test_dated_events():
    rows = [b(item=E + "Q995653", itemLabel="2024 Summer Olympics", links="118", start="2024-07-26T00:00:00Z",
              end="2024-08-11T00:00:00Z", iso="FR", locCoord="Point(2.35 48.85)", locLabel="Paris", kind="sport")]
    (e,) = dated_rows(rows)
    assert e["date"] == "2024-07-26" and e["end"] == "2024-08-11" and e["months"] == [6] and e["kind"] == "sport"
    assert e["cc"] == ["FR"] and e["where"] == "Paris"


def test_a_kind_of_place_that_timed_out_comes_back_from_last_week():
    from cinegraph.domains.base import Item
    from cinegraph.domains.places import merge_kept_places

    now = [Item(id=f"places:c{i}", title=f"City {i}", tags=["city", "Spain"]) for i in range(100)]
    old = [{"id": f"places:c{i}", "title": f"City {i}", "tags": ["city", "Spain"]} for i in range(98)]
    old += [{"id": f"places:b{i}", "title": f"Beach {i}", "tags": ["beach", "Spain"], "meta": {"coord": "Point(0 0)"}} for i in range(20)]
    out = merge_kept_places(now, old)
    assert len(out) == 120  # every city once, and last week's 20 beaches back
    assert sum(1 for it in out if it.tags[0] == "beach") == 20
    assert next(it for it in out if it.id == "places:b3").meta["coord"] == "Point(0 0)"
    assert len(merge_kept_places(now, old[:98])) == 100  # nothing lost: nothing added
