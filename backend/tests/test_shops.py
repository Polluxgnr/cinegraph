"""The brands' shops: reading a product list page by page, stopping when a platform says no, and what a piece becomes."""
import httpx
import pytest

from cinegraph.domains import shops
from cinegraph.domains.base import Item


@pytest.fixture(autouse=True)
def no_pause(monkeypatch):
    monkeypatch.setattr(shops.time, "sleep", lambda s: None)


def serve(monkeypatch, answer):
    """answer(url, params) -> (status, json or text); every call is kept."""
    calls = []

    def get(url, params=None, **kw):
        calls.append((url, params or {}))
        status, body = answer(url, params or {})
        req = httpx.Request("GET", url)
        return httpx.Response(status, text=body, request=req) if isinstance(body, str) else httpx.Response(status, json=body, request=req)

    monkeypatch.setattr(shops.httpx, "get", get)
    return calls


def product(n, **more):
    return {"handle": f"tee-{n}", "title": f"Tee {n}", "product_type": "T-Shirts", "images": [{"src": "https://cdn/x.jpg"}],
            "variants": [{"price": "40.00", "available": False}, {"price": "42.00", "compare_at_price": "60.00", "available": True}],
            "published_at": "2026-11-01T10:00:00+01:00", **more}


@pytest.mark.parametrize("texts, expected", [
    (("Hoodies", "Logo hoodie"), "tops"), (("", "Cargo pant"), "pants"), (("Footwear", "Runner"), "shoes"), (("", "Écharpe laine"), "accessories"),
    (("", "Neighborhood"), "other"),  # a hood inside a word is no hoodie
    (("", ""), "other"),
])
def test_category_reads_whole_words(texts, expected):
    assert shops.category(*texts) == expected


def test_shopify_reads_every_page_and_the_price_of_what_is_left(monkeypatch):
    def answer(url, params):
        if url.endswith("robots.txt"):
            return 404, ""
        if url.endswith("meta.json"):
            return 200, {"currency": "EUR"}
        return 200, {"products": [product(i) for i in range(250)] if params["page"] == 1 else [product(999), product(1000, images=[])]}

    serve(monkeypatch, answer)
    rows = shops.shopify("https://a.test")
    assert len(rows) == 251  # 250 + 1; a product without a photo is left out
    assert (rows[0]["price"], rows[0]["before"], rows[0]["stock"], rows[0]["date"]) == (42.0, 60.0, True, "2026-11-01")


def test_robots_txt_is_respected(monkeypatch):
    calls = serve(monkeypatch, lambda url, p: (200, "User-agent: *\nDisallow: /products.json"))
    assert shops.shopify("https://a.test") == []
    assert len(calls) == 1


def test_a_platform_that_refuses_is_left_alone(monkeypatch):
    def answer(url, params):
        if "woo" not in url:
            return 429, ""
        return (404, "") if url.endswith("robots.txt") else (200, [])

    calls = serve(monkeypatch, answer)
    cfg = [{"name": f"S{i}", "url": f"https://s{i}.test"} for i in range(10)] + [{"name": "W", "url": "https://woo.test", "shop": "woocommerce"}]
    assert shops.read_shops(cfg) == {}
    assert len([u for u, _ in calls if "woo" not in u]) == shops.GIVE_UP_AFTER
    assert any("woo" in u for u, _ in calls)  # another platform is still asked


def test_woocommerce_prices_come_in_cents(monkeypatch):
    row = {"slug": "pull", "name": "Pull &amp; col", "images": [{"src": "https://cdn/p.jpg"}], "permalink": "https://w.test/pull", "is_in_stock": False,
           "categories": [{"name": "Pulls"}], "tags": [], "prices": {"price": "12900", "regular_price": "15900", "currency_minor_unit": 2, "currency_code": "EUR"}}
    serve(monkeypatch, lambda url, p: (404, "") if url.endswith("robots.txt") else (200, [row]))
    [x] = shops.woocommerce("https://w.test")
    assert (x["title"], x["price"], x["before"], x["stock"]) == ("Pull & col", 129.0, 159.0, False)


def test_pieces_keep_what_the_filters_need_and_gift_cards_stay_out(monkeypatch):
    row = {"handle": "zip-hoodie", "title": "Zip Hoodie Black", "type": "Hoodies", "tags": ["fw26"], "price": 89.0, "before": 120.0, "stock": False,
           "currency": "EUR", "image": "https://cdn/x.jpg", "url": "https://scuffers.com/products/zip-hoodie", "date": "2026-11-01"}
    unpriced = {**row, "handle": "cap", "title": "Scuffers Cap", "type": "", "currency": None, "stock": None}
    gift = {**row, "handle": "gift", "title": "Gift Card", "type": ""}
    monkeypatch.setattr(shops, "read_shops", lambda cfg: {"Scuffers": [row, unpriced, gift]})
    brand = Item(id="brands:scuffers", title="Scuffers")
    hoodie, cap = shops.shop_pieces([{"name": "Scuffers", "url": "https://scuffers.com", "tags": ["streetwear"]}], {"Scuffers": brand})
    assert hoodie.title == "Scuffers Zip Hoodie Black" and hoodie.related == ["brands:scuffers"]
    assert {k: hoodie.meta[k] for k in ("category", "type", "price", "before", "sold_out")} == {"category": "tops", "type": "Hoodies", "price": 89.0, "before": 120.0, "sold_out": True}
    assert cap.title == "Scuffers Cap" and "price" not in cap.meta and "sold_out" not in cap.meta


def test_every_brand_is_named_once_and_names_a_known_reader():
    from cinegraph.domains.style import brands_config

    cfg = brands_config()
    names = [b["name"].lower() for b in cfg]
    assert len(names) == len(set(names))
    assert all(b["url"].startswith("https://") and b.get("shop", "shopify") in (*shops.READERS, False) for b in cfg)
