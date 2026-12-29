"""The brands' own shops: every piece they publish, with its type, price and photo.

Two public product lists are read, page by page and one request at a time: Shopify's /products.json and WooCommerce's
Store API. robots.txt is respected. A shop that refuses is left alone; when several in a row on the same platform do, the
platform is refusing automatic readers and no other shop on it is asked this week."""
from __future__ import annotations

import html
import logging
import re
import time
import urllib.parse
import urllib.robotparser

import httpx

from .base import Item

log = logging.getLogger(__name__)
UA = "Mozilla/5.0 (compatible; CineGraph link preview; +https://github.com/Polluxgnr/cinegraph)"
PAUSE = 1.5  # seconds between two requests
MAX_PAGES = 20
GIVE_UP_AFTER = 4  # refusals in a row, on as many shops of a platform

CATEGORY = [  # a piece's type or name -> the families the taste model knows; whole words, in English, French, Spanish
    ("fragrance", r"fragrances?|parfums?|perfumes?|eau de|cologne|candles?|bougies?|incense"),
    ("bags", r"bags?|totes?|backpacks?|pouch(es)?|wallets?|sacs?|sacoches?|bolsos?|card ?holders?"),
    ("sneakers", r"sneakers?|trainers?|baskets|running shoes?"),
    ("shoes", r"shoes?|boots?|slides?|mules?|loafers?|footwear|chaussures?|sandals?|sandales?|derby|derbies|clogs?|mocassins?|bottines?|zapatillas?"),
    ("outerwear", r"\w*jackets?|jkt|coats?|parkas?|puffers?|anoraks?|gilets?|vests?|bombers?|blousons?|vestes?|manteaux?|doudounes?|windbreakers?|outerwear|blazers?|chaquetas?"),
    ("tops", r"t-?shirts?|tees?|\w*shirts?|hood(ie|ies|y|s)|sweats?|crew(neck)?s?|knit\w*|sweaters?|jumpers?|cardigans?|polos?|tops?|longsleeves?|jerseys?|tanks?|"
             r"débardeurs?|marinières?|maillot|chemises?|pulls?|pullovers?|fleeces?|sudaderas?|camisetas?|hauts?"),
    ("pants", r"\w*pants?|trousers?|jeans?|denims?|\w*shorts?|jorts?|joggers?|cargos?|chinos?|pantal\w*|bottoms?|skirts?|jupes?|bas"),
    ("accessories", r"caps?|hats?|beanies?|headwear|scarf|scarves|gloves?|socks?|belts?|jewell?e?ry|rings?|necklaces?|chains?|bracelets?|earrings?|sunglass\w*|eyewear|optical|keychains?|"
                    r"accessor\w*|casquettes?|bonnets?|ceintures?|chaussettes?|écharpes?|bijoux"),
]
# sold next to the clothes, but nothing you'd wear or put on a shelf
NOT_A_PIECE = re.compile(r"gift ?cards?|e-?gift|cartes? cadeaux?|card num[ée]rique|mystery (gift|box)|shipping protection|manufacturer contact|mock ?up|samples? sale ticket", re.I)


class Refused(Exception):
    """The shop said no: 401, 403, 429 or a "prove you're human" page."""


def category(*texts: str) -> str:
    """The first text that says it wins: the shop's own type, then the name, then the tags."""
    for t in texts:
        for name, pat in CATEGORY:
            if t and re.search(rf"\b(?:{pat})\b", t.lower()):
                return name
    return "other"


def allowed(base: str, path: str) -> bool:
    """robots.txt says we may fetch this path (no robots.txt = allowed)."""
    r = httpx.get(urllib.parse.urljoin(base, "/robots.txt"), headers={"User-Agent": UA}, timeout=15, follow_redirects=True)
    if r.status_code in (401, 403, 429):
        raise Refused(f"robots.txt {r.status_code}")
    if r.status_code >= 400:
        return True
    rp = urllib.robotparser.RobotFileParser()
    rp.parse(r.text.splitlines())
    return rp.can_fetch(UA, urllib.parse.urljoin(base, path))


def _json(url: str, **params) -> object | None:
    """The answer, None when this shop has no such list. Never asks twice: a refusal is an answer."""
    time.sleep(PAUSE)
    r = httpx.get(url, params=params, headers={"User-Agent": UA, "Accept": "application/json"}, timeout=20, follow_redirects=True)
    if r.status_code in (401, 403, 429):
        raise Refused(f"{r.status_code}")
    if r.status_code != 200 or "json" not in r.headers.get("content-type", ""):
        return None
    return r.json()


def _shopify_piece(base: str, x: dict, currency: str | None) -> dict | None:
    variants = x.get("variants") or [{}]
    img = (x.get("images") or [{}])[0].get("src")
    if not img:
        return None
    v = next((v for v in variants if v.get("available")), variants[0])
    price, before = float(v.get("price") or 0), float(v.get("compare_at_price") or 0)
    return {"handle": x["handle"], "title": x["title"], "type": x.get("product_type") or "",
            "tags": x.get("tags") if isinstance(x.get("tags"), list) else str(x.get("tags") or "").split(", "),
            "price": price or None, "before": before if before > price else None, "currency": currency, "image": img,
            "stock": any(v.get("available") for v in variants) if "available" in v else None,
            "url": f"{base}/products/{x['handle']}", "date": (x.get("published_at") or "")[:10] or None}


def shopify(base: str) -> list[dict]:
    if not allowed(base, "/products.json"):
        return []
    out: list[dict] = []
    currency = None
    for page in range(1, MAX_PAGES + 1):
        data = _json(f"{base}/products.json", limit=250, page=page)
        rows = data.get("products", []) if isinstance(data, dict) else []
        if page == 1 and rows:
            meta = _json(f"{base}/meta.json")
            currency = meta.get("currency") if isinstance(meta, dict) else None
        out += [p for x in rows if (p := _shopify_piece(base, x, currency))]
        if len(rows) < 250:
            break
    return out


def _woo_piece(x: dict) -> dict | None:
    img = (x.get("images") or [{}])[0].get("src")
    if not img:
        return None
    p = x.get("prices") or {}
    unit = 10 ** int(p.get("currency_minor_unit") or 0)
    price, before = (float(p.get(k) or 0) / unit for k in ("price", "regular_price"))
    return {"handle": x["slug"], "title": html.unescape(x["name"]).strip(),
            "type": " ".join(html.unescape(c["name"]) for c in x.get("categories") or []),
            "tags": [html.unescape(t["name"]) for t in x.get("tags") or []],
            "price": price or None, "before": before if before > price else None, "currency": p.get("currency_code"), "image": img,
            "stock": x.get("is_in_stock"), "url": x["permalink"], "date": None}


def woocommerce(base: str) -> list[dict]:
    path = "/wp-json/wc/store/v1/products"
    if not allowed(base, path):
        return []
    out: list[dict] = []
    for page in range(1, MAX_PAGES + 1):
        rows = _json(base + path, per_page=100, page=page)
        if not isinstance(rows, list):
            break
        out += [p for x in rows if (p := _woo_piece(x))]
        if len(rows) < 100:
            break
    return out


READERS = {"shopify": shopify, "woocommerce": woocommerce}


def read_shops(cfg: list[dict]) -> dict[str, list[dict]]:
    """brand name -> its pieces, for the shops that publish them. `shop: woocommerce` in the config names the platform;
    without it Shopify is tried, as most of these shops are there; `shop: false` skips one."""
    out: dict[str, list[dict]] = {}
    refused = dict.fromkeys(READERS, 0)
    for b in cfg:
        kind = b.get("shop", "shopify")
        if kind not in READERS or "vinted" in b["url"] or "instagram.com" in b["url"] or refused[kind] >= GIVE_UP_AFTER:
            continue
        p = urllib.parse.urlparse(b["url"])
        try:
            rows = READERS[kind](f"{p.scheme}://{p.netloc}")
        except Refused as e:
            refused[kind] += 1
            log.info("shop %s refused: %s", b["name"], e)
            if refused[kind] == GIVE_UP_AFTER:
                log.warning("%s refuses automatic readers: its other shops are not asked this week", kind)
            continue
        except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError) as e:
            log.info("shop %s: %s", b["name"], e)
            continue
        refused[kind] = 0
        if rows:
            out[b["name"]] = rows
    return out


def _slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def shop_pieces(cfg: list[dict], brand_item: dict[str, Item]) -> list[Item]:
    items: list[Item] = []
    shops = read_shops(cfg)
    for b in cfg:
        brand = brand_item.get(b["name"])
        for x in shops.get(b["name"], []):
            if NOT_A_PIECE.search(f"{x['type']} {x['title']}"):
                continue
            cat = category(x["type"], x["title"], " ".join(x["tags"][:6]))
            title = x["title"] if b["name"].lower() in x["title"].lower() else f"{b['name']} {x['title']}"
            meta = {"kind": "piece", "brand": b["name"], "category": cat, "type": x["type"][:60], "from_shop": True}
            if x["price"] and x["currency"]:  # a price without its currency would be a guess
                meta |= {"price": x["price"], "currency": x["currency"]} | ({"before": x["before"]} if x["before"] else {})
            if x["stock"] is False:
                meta["sold_out"] = True
            items.append(Item(
                id=f"brands:shop:{_slug(b['name'])}-{_slug(x['handle'])[:60]}", title=title,
                subtitle=f"{cat} · {b['name']}", image=x["image"], url=x["url"],
                tags=["piece", cat, *b["tags"][:3]], date=x["date"],
                text=f"{title}. {x['type']}. {cat} by {b['name']}. {', '.join(b['tags'])}.",
                pop=0, links={"vinted": f"https://www.vinted.fr/catalog?search_text={urllib.parse.quote(title)}"},
                meta=meta, related=[brand.id] if brand else [],
            ))
    log.info("shops: %d pieces from %d shops", len(items), len(shops))
    return items
