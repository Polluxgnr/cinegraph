import io

import httpx
import respx
from PIL import Image, ImageDraw

from cinegraph.domains import style
from cinegraph.domains.base import Item


def png(ink, background=(0, 0, 0, 0), size=200) -> bytes:
    im = Image.new("RGBA", (size, size), background)
    ImageDraw.Draw(im).rectangle((size // 4, size // 4, size // 2, size // 2), fill=ink)
    out = io.BytesIO()
    im.save(out, "PNG")
    return out.getvalue()


def test_a_logo_gets_a_background_it_can_be_read_on():
    assert style.logo_plate(png((0, 0, 0, 255))) == "light"
    assert style.logo_plate(png((255, 255, 255, 255))) == "dark"
    assert style.logo_plate(png((255, 255, 255, 255), background=(20, 20, 20, 255))) == "own"
    assert style.logo_plate(b'<svg xmlns="http://www.w3.org/2000/svg"></svg>') == "light"


def test_unusable_logos_are_refused():
    assert style.logo_plate(png((0, 0, 0, 255), size=16)) is None  # a tab icon
    assert style.logo_plate(png((0, 0, 0, 0))) is None  # nothing drawn
    assert style.logo_plate(b"<html>not found</html>") is None


def test_the_logos_a_site_shows():
    ld = '<script type="application/ld+json">{"@type":"Organization","logo":"https:\\/\\/a.example\\/logo.png?a=1\\u0026b=2"}</script>'
    assert style.site_logos(ld, "https://a.example/") == ["https://a.example/logo.png?a=1&b=2"]
    header = '<img src="/hero.jpg"><img class="header__logo" src="//cdn.example/l.svg?a=1&amp;b=2" srcset="x 2x">'
    icon = '<link rel="apple-touch-icon" sizes="180x180" href="/i.png">'
    obj = '{"logo":{"@type":"ImageObject","url":"/img/l.svg"}}'
    assert style.site_logos(icon + header + obj, "https://a.example/fr/") == [
        "https://a.example/img/l.svg", "https://cdn.example/l.svg?a=1&b=2", "https://a.example/i.png"]
    assert style.site_logos("<title>nothing</title>", "https://a.example/") == []


def test_a_brand_keeps_last_weeks_logo_when_its_site_refuses():
    now = Item(id="brands:a", title="A", meta={"kind": "brand"})
    old = [{"id": "brands:a", "title": "A", "image": "https://a.example/l.png", "meta": {"kind": "brand", "logo": "dark"}}]
    assert style.merge_kept_brands([now], old) == [now]
    assert (now.image, now.meta["logo"]) == ("https://a.example/l.png", "dark")


@respx.mock
def test_brands_show_the_first_usable_logo_or_none():
    respx.get("https://a.example/gone.png").mock(return_value=httpx.Response(404))
    respx.get("https://a.example/icon.png").mock(return_value=httpx.Response(200, content=png((0, 0, 0, 255))))
    found = Item(id="brands:a", title="A", image="https://a.example/head-office.jpg",
                 meta={"kind": "brand", "logo_candidates": ["https://a.example/gone.png", "https://a.example/icon.png"]})
    none = Item(id="brands:b", title="B", image="https://a.example/store.jpg", meta={"kind": "brand"})
    piece = Item(id="brands:piece:a-x", title="X", image="https://a.example/x.jpg", meta={"kind": "piece"})
    assert style.set_logos([found, none, piece]) == 1
    assert (found.image, found.meta) == ("https://a.example/icon.png", {"kind": "brand", "logo": "light"})
    assert none.image is None and piece.image == "https://a.example/x.jpg"


def test_every_brand_of_the_list_is_well_formed():
    cfg = style.brands_config()
    names = [style.slug(b["name"]) for b in cfg]
    assert len(names) == len(set(names))
    assert all(b["url"].startswith("https://") and b["tags"] for b in cfg)
