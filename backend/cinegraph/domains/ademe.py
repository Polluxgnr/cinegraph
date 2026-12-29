"""List prices of the cars sold new in France, from ADEME's "Car Labelling" file (Licence Ouverte / Etalab 2.0): the
cheapest version of each model gives a "from" price, and power and weight where nothing better is known."""
from __future__ import annotations

import logging
import re
from collections import defaultdict

from .base import Http, Item
from .garage_names import fold

log = logging.getLogger(__name__)
LINES = "https://data.ademe.fr/data-fair/api/v1/datasets/ademe-car-labelling/lines"
FIELDS = ("Marque", "Modèle", "Puissance_maximale", "Puissance_nominale_électrique", "Poids_à_vide", "Prix_véhicule", "Energie")
MAKES = {"b.m.w.": "bmw", "mercedes": "mercedes-benz", "lamborghin": "lamborghini", "rolls royc": "rolls-royce", "m.g.": "mg"}


def model_name(make: str, model: str) -> str:
    """The name a catalogue would use: "B.M.W. 318" -> "bmw 3 series", "MERCEDES E 200" -> "mercedes-benz e-class"."""
    make, model = MAKES.get(make.lower(), make.lower()), fold(model)
    if make == "bmw" and re.fullmatch(r"\d{3}", model):
        model = f"{model[0]} series"
    if make == "mercedes-benz" and (m := re.match(r"([a-z]+) \d", model)):
        if "amg" in model:
            return ""  # another car altogether
        model = f"{m.group(1)}-class" if len(m.group(1)) == 1 else m.group(1)
    return fold(f"{make} {re.sub(r'^i (?=[0-9])', 'i', model)}")


def by_model(rows: list[dict]) -> dict[str, dict]:
    groups: dict[str, list[dict]] = defaultdict(list)
    for x in rows:
        if x.get("Prix_véhicule") and x.get("Marque") and x.get("Modèle") and (name := model_name(x["Marque"], x["Modèle"])):
            groups[name].append(x)
    out = {}
    for name, xs in groups.items():
        kw = [x["Puissance_maximale"] for x in xs if x.get("Puissance_maximale") and "ELEC" not in (x.get("Energie") or "")]
        kg = [x["Poids_à_vide"] for x in xs if x.get("Poids_à_vide")]
        out[name] = {"price": round(min(x["Prix_véhicule"] for x in xs), -2), **({"hp": round(max(kw) * 1.35962), "hp_min": round(min(kw) * 1.35962)} if kw else {}),
                     **({"kg": round(min(kg)), "kg_max": round(max(kg))} if kg else {})}
    return out


def new_prices(items: list[Item], http: Http | None = None) -> int:
    """A "from" price on the cars that have none; ours and the market prices stay."""
    try:
        rows = (http or Http()).get(LINES, size=5000, select=",".join(FIELDS)).json()["results"]
    except Exception as e:  # noqa: BLE001 - the catalogue does without
        log.warning("ADEME prices: %s", e)
        return 0
    known, n = by_model(rows), 0
    for it in items:
        d = known.get(fold(it.title)) if it.meta.get("family", "car") == "car" and it.meta.get("kind", "model") == "model" else None
        if not d:
            continue
        if not it.meta.get("price"):
            it.meta.update(price=int(d["price"]), price_kind="from", price_from="ADEME")
            n += 1
        for k, low in (("hp", "hp_min"), ("kg", "kg_max")):
            if not it.meta.get(k) and d.get(k):
                it.meta[k] = d[k]
                if d[low] != d[k]:
                    it.meta[low] = d[low]
    log.info("garage: %d list prices from ADEME (%d models in the file)", n, len(known))
    return n
