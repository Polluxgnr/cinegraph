"""Prices written in euros, and vehicles filed under the right maker with a name of their own."""
import pytest

from cinegraph.domains import style
from cinegraph.domains import wikidata_domains as wd
from cinegraph.domains.base import Item
from cinegraph.domains.fx import parse_rates, price_in_euros
from cinegraph.domains.garage_names import own_maker, tidy

ECB = "<Cube time='2026-12-29'><Cube currency='USD' rate='1.0662'/><Cube currency='JPY' rate='173.57'/></Cube>"


def test_a_price_becomes_euros_and_keeps_the_shops_own():
    rates = parse_rates(ECB)
    meta = {"price": 16000.0, "currency": "JPY"}
    price_in_euros(meta, rates)
    assert meta == {"price": 92.18, "currency": "EUR", "shop_price": 16000.0, "shop_currency": "JPY"}
    price_in_euros(meta, rates)  # next week, on the piece kept from this one
    assert meta["price"] == 92.18


@pytest.mark.parametrize("meta", [{"price": 90.0, "currency": "EUR"}, {"price": 90.0, "currency": "KRW"}, {"price": 90.0}, {"currency": "USD"}, {}])
def test_a_price_we_cannot_convert_is_left_alone(meta):
    before = dict(meta)
    price_in_euros(meta, parse_rates(ECB))
    assert meta == before


def test_kept_pieces_are_converted_too(monkeypatch):
    monkeypatch.setattr(style, "ecb_rates", lambda: parse_rates(ECB))
    old = [{"id": "brands:shop:a-tee", "title": "A tee", "meta": {"kind": "piece", "brand": "A", "from_shop": True, "price": 106.62, "currency": "USD"}}]
    [it] = style.merge_kept_brands([], old)
    assert it.meta["price"] == 100.0 and it.meta["shop_currency"] == "USD"


@pytest.mark.parametrize("title, listed, maker", [
    ("Maserati Shamal", "Fiat, Maserati", "Maserati"),
    ("Lancia Stratos", "Fiat, Lancia", "Lancia"),
    ("Citroën SM", "Peugeot, Citroën", "Citroën"),
    ("Volkswagen Beetle", "Volkswagen Group", "Volkswagen"),
    ("Dodge Viper", "Stellantis North America", "Dodge"),
    ("Jaguar XK", "Jaguar Cars", "Jaguar"),
    ("Abarth 695 Tributo Ferrari", "Abarth, Ferrari", "Abarth"),
    ("Seatbelt Special", "Someone", "Someone"),  # "Seat" is a word there, not the start of one
    ("XJ220", "Jaguar Cars", "Jaguar"),
    ("Batmobile", "George Barris, Ford", "George Barris, Ford"),
])
def test_the_maker_is_the_one_in_the_name(title, listed, maker):
    assert own_maker(title, listed) == maker


def _car(id_, title, pop=1.0, **meta):
    return Item(id=f"cars:{id_}", title=title, subtitle=meta.get("maker", ""), tags=[meta.get("maker", "")], pop=pop, meta={"family": "car", "kind": "model", **meta})


def test_namesakes_get_their_year_and_the_famous_one_keeps_the_price():
    price = {"price": 20000, "price_approx": True, "price_kind": "market"}
    items = tidy([_car("Q467767", "Fiat 500", 39, maker="Fiat", **price), _car("Q927839", "Fiat 500", 30, maker="Fiat", **price),
                  _car("Q1", "Tesla Roadster", 32, maker="Tesla", description="second generation of electric sports car from Tesla"),
                  _car("Q2", "Tesla Roadster", 43, maker="Tesla", description="first generation of cars produced 2008–2012"),
                  _car("Q3", "Lancia Delta", maker="Fiat, Lancia")])
    assert [i.title for i in items] == ["Fiat 500 (1957)", "Fiat 500 (2007)", "Tesla Roadster (gen 2)", "Tesla Roadster (2008)", "Lancia Delta"]
    assert items[0].meta["price"] == 20000 and "price" not in items[1].meta
    assert items[4].subtitle == "Lancia" and items[4].tags == ["Lancia"]
    assert [i.title for i in tidy(items)] == [i.title for i in items]


def test_a_stand_in_sheet_leaves_when_the_real_car_is_there():
    kept = [{"id": "cars:Q50379367", "title": "Rimac Nevera", "meta": {"maker": "Rimac Automobili", "family": "car"}},
            {"id": "cars:Q27148804", "title": "Alfa Romeo Giulietta", "meta": {"family": "car", "description": "the name of three different automobiles"}},
            {"id": "cars:Q719600", "title": "Alfa Romeo Giulietta", "meta": {"family": "car", "description": "car model"}}]
    items = wd.merge_kept_cars([_car("spec-rimac-nevera", "Rimac Nevera", maker="Rimac Automobili")], kept)
    assert sorted((i.id, i.title) for i in items) == [("cars:Q50379367", "Rimac Nevera"), ("cars:Q719600", "Alfa Romeo Giulietta")]


def test_a_dated_sheet_goes_to_the_car_of_that_year(monkeypatch):
    from cinegraph.domains import wikidata_domains as wd

    car = lambda q, links: (q, {"itemLabel": "Fiat 500", "makerLabel": ["Fiat"], "links": links}, "car")  # noqa: E731
    monkeypatch.setattr(wd, "_rows", lambda q: [])
    monkeypatch.setattr(wd, "_wiki_image", lambda page: None)
    monkeypatch.setattr(wd, "wanted", lambda have, families: [car("Q467767", 39), car("Q927839", 30)])
    monkeypatch.setattr(wd, "add_specs", lambda items: 0)
    monkeypatch.setattr(wd, "new_prices", lambda items: 0)
    got = [i for i in wd.cars(["car"]) if i.title.startswith("Fiat 500 (")]
    assert [(i.id, i.title) for i in got] == [("cars:Q467767", "Fiat 500 (1957)"), ("cars:Q927839", "Fiat 500 (2007)")]
    assert got[0].meta["hp"] == 18 and got[0].meta["price"] == 12000 and got[1].meta["price"] == 17000
