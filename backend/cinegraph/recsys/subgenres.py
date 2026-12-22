"""Sub-genres (heist, mind-bending, folk horror, shōnen...) of a title from its genres and TMDB keywords.

The definitions live in config/subgenres.yaml; the export ships their names once and a short list of indexes per
title, so the filters and the ranker share the same vocabulary.
"""
from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass
from functools import lru_cache
from importlib import resources
from typing import Any

import yaml

NORDIC = {"da", "sv", "no", "is", "fi", "nb"}


def _votes(t: dict[str, Any]) -> int:
    return max(int(t.get("vote_count") or 0), int(t.get("imdb_votes") or 0) // 8)


# tests that aren't about keywords
WHEN: dict[str, Callable[[dict[str, Any]], bool]] = {
    "old": lambda t: (t.get("year") or 9999) < 1965,
    "nordic": lambda t: t.get("lang") in NORDIC,
    "french": lambda t: t.get("lang") == "fr",
    "movie": lambda t: t.get("kind") == "movie",
    "short-series": lambda t: t.get("kind") == "tv" and t.get("seasons") == 1 and 0 < (t.get("episodes") or 0) <= 10,
    "long": lambda t: t.get("kind") == "movie" and (t.get("runtime") or 0) >= 150,
    "short": lambda t: t.get("kind") == "movie" and 60 <= (t.get("runtime") or 0) <= 95,
    # known, loved, and old enough to have become a reference
    "cult": lambda t: 1965 <= (t.get("year") or 0) <= 2005 and _votes(t) >= 2500 and (t.get("rating") or 0) >= 7.7,
    # very well rated by the people who saw it, who are few
    "gem": lambda t: 60 <= _votes(t) <= 900 and (t.get("rating") or 0) >= 7.6 and (t.get("rated_by") or 0) >= 3000,
}


@dataclass(frozen=True)
class SubGenre:
    id: str
    family: str
    label: str
    pattern: re.Pattern[str] | None
    genres: frozenset[str]
    not_genres: frozenset[str]
    all_genres: frozenset[str]
    or_genres: frozenset[str]
    or_all_genres: frozenset[str]
    or_not_genres: frozenset[str]
    not_keywords: frozenset[str]
    when: str | None

    def matches(self, title: dict[str, Any], genres: set[str], keywords: set[str]) -> bool:
        if self.not_genres & genres or self.not_keywords & keywords:
            return False
        if self.or_genres & genres or (self.or_all_genres and self.or_all_genres <= genres and not self.or_not_genres & genres):
            return True
        if self.genres and not self.genres & genres:
            return False
        if self.all_genres and not self.all_genres <= genres:
            return False
        by_keyword = self.pattern is not None and any(self.pattern.match(k) for k in keywords)
        if self.when is None:
            return by_keyword or (self.pattern is None and bool(self.all_genres))
        fits = WHEN[self.when](title)
        # "miniseries" is either tagged so or shaped so; "classic noir" must be both tagged and old
        return (by_keyword or fits) if self.when == "short-series" else (fits and (by_keyword or self.pattern is None))


@lru_cache
def definitions() -> list[SubGenre]:
    raw = yaml.safe_load(resources.files("cinegraph").joinpath("config/subgenres.yaml").read_text("utf-8"))
    out = []
    for sid, (family, label, rule) in raw["subgenres"].items():
        if family not in raw["families"]:
            raise ValueError(f"sub-genre {sid}: unknown family {family}")
        if rule.get("when") and rule["when"] not in WHEN:
            raise ValueError(f"sub-genre {sid}: unknown test {rule['when']}")
        s = {k: frozenset(rule.get(k, [])) for k in ("g", "not_g", "all_g", "or_g", "or_all_g", "or_not_g", "not_kw")}
        out.append(SubGenre(sid, family, label, re.compile(rule["re"], re.IGNORECASE) if "re" in rule else None,
                            s["g"], s["not_g"], s["all_g"], s["or_g"], s["or_all_g"], s["or_not_g"], s["not_kw"], rule.get("when")))
    return out


def tag(title: dict[str, Any]) -> list[int]:
    """Indexes (into `definitions()`) of the title's sub-genres. `title`: kind, genres, keywords, year, lang, runtime,
    rating, vote_count, imdb_votes, rated_by, seasons, episodes; anything missing simply doesn't match."""
    genres, keywords = set(title.get("genres") or []), {k.lower() for k in title.get("keywords") or []}
    return [i for i, d in enumerate(definitions()) if d.matches(title, genres, keywords)]


def vocabulary() -> list[dict[str, str]]:
    return [{"id": d.id, "family": d.family, "label": d.label} for d in definitions()]
