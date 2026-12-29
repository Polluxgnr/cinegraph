"""Prices in euros. Shops publish theirs in their own currency; the European Central Bank publishes a rate a day."""
from __future__ import annotations

import logging
import re

import httpx

log = logging.getLogger(__name__)
ECB = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml"


def parse_rates(xml: str) -> dict[str, float]:
    """currency -> units for one euro."""
    return {"EUR": 1.0, **{c: float(r) for c, r in re.findall(r"currency='([A-Z]{3})'\s+rate='([\d.]+)'", xml) if float(r) > 0}}


def ecb_rates() -> dict[str, float]:
    try:
        r = httpx.get(ECB, timeout=20, follow_redirects=True)
        r.raise_for_status()
        return parse_rates(r.text)
    except httpx.HTTPError as e:
        log.warning("ECB rates: %s", e)
        return {"EUR": 1.0}


def price_in_euros(meta: dict, rates: dict[str, float]) -> None:
    """Turns {price: 98, currency: "USD"} into euros and keeps the shop's own price beside it. A currency without a rate
    today leaves the item as it was: the app then writes the price in that currency."""
    currency, price = meta.get("currency"), meta.get("price")
    if not price or not currency or currency == "EUR" or currency not in rates:
        return
    if meta.get("before"):
        meta["before"] = round(meta["before"] / rates[currency], 2)
    meta.update(price=round(price / rates[currency], 2), currency="EUR", shop_price=price, shop_currency=currency)
