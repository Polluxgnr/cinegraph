"""Shared universes (Marvel, Star Wars...) for the sagas: TMDB splits them into one collection per character, and
Wikidata into phases, so nobody could tick "the MCU" in one place. Found by keyword or by title, in release order."""
from __future__ import annotations

import re
from collections.abc import Iterable
from typing import NamedTuple


class Title(NamedTuple):
    id: int
    name: str
    keywords: list[str]
    released: str  # sortable: "2008-04-30", "" when unknown
    year: int | None = None


class Universe(NamedTuple):
    key: str
    name: str
    keyword: str | None = None
    title: str | None = None
    not_title: str | None = None


UNIVERSES = (
    Universe("uni:mcu", "Marvel Cinematic Universe", keyword=r"marvel cinematic universe( \(mcu\))?|mcu"),
    Universe("uni:dceu", "DC Extended Universe", keyword=r"dc extended universe( \(dceu\))?"),
    Universe("uni:dcu", "DC Universe", keyword=r"dc universe \(dcu\)"),
    Universe("uni:starwars", "Star Wars, films and series", not_title=r"lego|ewok|holiday|documentary|making of",
             title=r"star wars\b.*|rogue one: a star wars.*|solo: a star wars.*|the mandalorian.*|andor|ahsoka|the book of boba fett|"
                   r"obi-wan kenobi|the acolyte"),
    Universe("uni:middle-earth", "Middle-earth", title=r"the lord of the rings: the (fellowship|two towers|return|rings of power|war of the rohirrim).*|the hobbit: .*"),
    Universe("uni:wizarding", "Wizarding World", title=r"harry potter and .*|fantastic beasts.*"),
)


def find(titles: Iterable[Title]) -> list[dict]:
    """[{key, name, items: [title ids in release order]}] for every universe with at least three titles."""
    rows = list(titles)
    out = []
    for u in UNIVERSES:
        def belongs(t: Title, u: Universe = u) -> bool:
            if u.not_title and re.search(u.not_title, t.name, re.IGNORECASE):
                return False
            by_title = u.title is not None and re.fullmatch(u.title, t.name, re.IGNORECASE)
            return bool(by_title) or (u.keyword is not None and any(re.fullmatch(u.keyword, k, re.IGNORECASE) for k in t.keywords))
        items = sorted((t.year or 9999, t.released or "9999", t.id) for t in rows if belongs(t))
        if len(items) >= 3:
            out.append({"key": u.key, "name": u.name, "items": [i for *_, i in items]})
    return out
