"""Who makes a vehicle, and what tells two of the same name apart. Wikidata lists owners next to makers (a Maserati is
"Fiat, Maserati") and gives the 1957 and the 2007 Fiat 500 the same label."""
from __future__ import annotations

import re
import unicodedata
from collections import defaultdict

from .base import Item

# names a title starts with -> the maker shown, when Wikidata only knows the group or the company's legal name
BRANDS = [
    "Abarth", "Acura", "Alfa Romeo", "Alpine", "Aston Martin", "Audi", "Bentley", "BMW", "Bugatti", "Buick", "Cadillac",
    "Chevrolet", "Chrysler", "Citroën", "Cupra", "Dacia", "Daihatsu", "Datsun", "DeLorean", "De Tomaso", "Dodge", "Ferrari",
    "Fiat", "Ford", "Genesis", "GMC", "Honda", "Hummer", "Hyundai", "Infiniti", "Isuzu", "Jaguar", "Jeep", "Kia", "Koenigsegg",
    "Lamborghini", "Lancia", "Land Rover", "Lexus", "Lincoln", "Lotus", "Lucid", "Maserati", "Maybach", "Mazda", "McLaren",
    "Mercedes-Benz", "Mini", "Mitsubishi", "Nissan", "Opel", "Pagani", "Peugeot", "Plymouth", "Polestar", "Pontiac", "Porsche",
    "Renault", "Rimac", "Rolls-Royce", "Saab", "Seat", "Škoda", "Smart", "Subaru", "Suzuki", "Tesla", "Toyota", "Volkswagen",
    "Volvo", "Xiaomi",
]
# the year a model came out, where neither its label nor its description says so
YEARS = {
    "Q467767": 1957, "Q927839": 2007,  # Fiat 500
    "Q152946": 1938, "Q1968742": 2011,  # Volkswagen Beetle
    "Q644430": 1991, "Q60748873": 2008,  # Dodge Viper
    "Q750039": 2005, "Q43452497": 2018,  # Aston Martin Vantage
    "Q719600": 1977, "Q1417241": 2010,  # Alfa Romeo Giulietta
    "Q1423569": 1962, "Q2575932": 2015,  # Alfa Romeo Giulia
    "Q965952": 1996, "Q1474162": 2006,  # Jaguar XK
    "Q1542937": 1976, "Q131677617": 2026,  # Lancia Gamma
    "Q1638269": 1980, "Q818307": 2010,  # Bentley Mulsanne
    "Q1801861": 1919, "Q337873": 1994,  # Lancia Kappa
}
ORDINALS = {w: n for n, w in enumerate(("first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"), 1)}
# Wikidata's page about a name rather than a car
ONLY_A_NAME = re.compile(r"\bname of (two|three|four|five|several|various|different)\b", re.I)


def fold(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", s.lower()) if not unicodedata.combining(c)).strip()


def _short(maker: str) -> str:
    """The name on the badge: "Jaguar Cars" -> "Jaguar"."""
    return next((b for b in BRANDS if fold(maker).startswith(fold(b) + " ")), maker)


def own_maker(title: str, makers: str) -> str:
    """The maker a title names ("Fiat, Maserati" -> "Maserati" for a Maserati Shamal), else what Wikidata said."""
    t = fold(title) + " "
    listed = [m for m in makers.split(", ") if m]
    for m in sorted([*listed, *BRANDS], key=len, reverse=True):
        if t.startswith(fold(m) + " "):
            return _short(next((x for x in listed if fold(x) == fold(m)), m))
    return ", ".join(dict.fromkeys(_short(m) for m in listed))


def _set_maker(it: Item) -> None:
    before = it.meta.get("maker") or ""
    maker = own_maker(it.title, before) if it.meta.get("kind", "model") == "model" else before
    if not before or maker == before:
        return
    it.meta["maker"] = maker
    it.subtitle = it.subtitle.replace(before, maker, 1)
    it.tags = [maker if t == before else t for t in it.tags]


def _what_tells_it(it: Item) -> str | None:
    qid, text = it.id.split(":")[-1], it.meta.get("description") or ""
    if qid in YEARS:
        return str(YEARS[qid])
    if m := re.search(r"\b(1[89]\d\d|20\d\d)\b", text):
        return m.group(1)
    if m := re.search(rf"\b({'|'.join(ORDINALS)})[- ]generation\b", text, re.I):
        return f"gen {ORDINALS[m.group(1).lower()]}"
    return (it.date or "")[:4] or None


def tidy(items: list[Item]) -> list[Item]:
    """Right maker on every model, one card per car, and namesakes told apart by their year. Safe to run twice."""
    for it in items:
        _set_maker(it)
    same: dict[tuple[str, str], list[Item]] = defaultdict(list)
    for it in items:
        if it.meta.get("kind", "model") == "model":
            same[(it.meta.get("family") or "car", fold(it.title))].append(it)
    drop: set[str] = set()
    for twins in same.values():
        if len(twins) < 2:
            continue
        real = [it for it in twins if ":spec-" not in it.id]
        for it in twins:
            # our own sheet stood in for a car Wikidata now has; a page about the name is no car
            if (real and ":spec-" in it.id) or ONLY_A_NAME.search(it.meta.get("description") or ""):
                drop.add(it.id)
        left = [it for it in twins if it.id not in drop]
        if len(left) < 2:
            continue
        best = max(left, key=lambda it: it.pop)
        for it in left:
            if mark := _what_tells_it(it):
                it.title = f"{it.title} ({mark})"
            if it is not best and it.meta.get("price_approx"):  # the price was found by name: it is the famous one's
                for k in ("price", "price_approx", "price_kind"):
                    it.meta.pop(k, None)
    return [it for it in items if it.id not in drop]
