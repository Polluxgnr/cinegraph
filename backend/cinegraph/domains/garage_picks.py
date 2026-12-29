"""Bikes and e-scooters on sale today (config/garage_picks.yaml): Wikidata and Wikipedia hardly know any."""
from __future__ import annotations

import re
from importlib import resources

import yaml

from .base import Item
from .garage_names import fold

SPECS = ("kg", "range", "watts", "peak", "wh", "vmax")


def picks_config() -> dict:
    return yaml.safe_load(resources.files("cinegraph").joinpath("config/garage_picks.yaml").read_text("utf-8"))


def _item(family: str, p: dict, checked: str) -> Item:
    title, maker, type_ = p["title"], p["maker"], p["type"]
    specs = {k: p[k] for k in SPECS if p.get(k) is not None}
    meta = {"family": family, "kind": "model", "maker": maker, "type": type_, **specs, "checked": checked}
    if p.get("price"):
        meta.update(price=int(p["price"]), price_kind=p.get("price_kind", "new"))
        if p.get("price_from"):  # a price tracker's figure moves with the shops
            meta.update(price_from=p["price_from"], price_approx=True)
    query = title.replace(" ", "%20")
    return Item(id=f"cars:pick-{re.sub(r'[^a-z0-9]+', '-', fold(title)).strip('-')}", title=title, subtitle=maker,
                image=p.get("image"), url=p["url"], tags=[type_, maker], text=f"{title}. {type_}. {maker}.", pop=8.0,
                links={"pinterest": f"https://www.pinterest.com/search/pins/?q={query}"}, meta=meta)


def add_picks(items: list[Item], families: list[str] | None = None) -> int:
    """Append the picks of the wanted families, except a model the catalogue already has. How many were added."""
    cfg = picks_config()
    have = {(i.meta.get("family"), fold(i.title)) for i in items}
    new = [_item(fam, p, str(cfg["checked"])) for fam in ("bike", "escooter") if not families or fam in families
           for p in cfg[fam] if (fam, fold(p["title"])) not in have]
    items += new
    return len(new)
