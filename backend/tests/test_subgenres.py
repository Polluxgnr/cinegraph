"""Sub-genre rules: what must match, what must not, and titles with missing facts."""
import pytest

from cinegraph.recsys import subgenres


def ids(**title) -> set[str]:
    return {subgenres.definitions()[i].id for i in subgenres.tag({"kind": "movie", **title})}


@pytest.mark.parametrize(("title", "expected"), [
    ({"genres": ["Crime", "Thriller"], "keywords": ["Heist"]}, "heist"),
    ({"genres": ["Science Fiction"], "keywords": ["time travel"]}, "time-travel"),
    ({"genres": ["Horror"], "keywords": ["folk horror"]}, "folk-horror"),
    ({"genres": ["Comedy"], "lang": "fr"}, "french-comedy"),
    ({"genres": ["Comedy", "Crime"]}, "crime-comedy"),
    ({"genres": ["Drama"], "runtime": 170}, "epic-long"),
    ({"genres": ["Drama"], "runtime": 88}, "short-watch"),
    ({"genres": ["Drama"], "vote_count": 300, "rating": 7.9, "rated_by": 5000}, "hidden-gem"),
    ({"genres": ["Crime"], "vote_count": 9000, "rating": 8.5, "year": 1994}, "modern-classic"),
])
def test_matches(title, expected):
    assert expected in ids(**title)


@pytest.mark.parametrize(("title", "unexpected"), [
    ({"genres": ["Comedy"], "lang": "en"}, "french-comedy"),
    ({"genres": ["Drama"], "runtime": 149}, "epic-long"),
    ({"genres": ["Drama"], "runtime": 40}, "short-watch"),  # a short film isn't a film under 95 minutes
    ({"genres": ["Drama"], "vote_count": 30, "rating": 9.5, "rated_by": 30}, "hidden-gem"),  # 30 friends of the director
    ({"genres": ["Family"], "vote_count": 300, "rating": 7.9, "rated_by": 5000}, "hidden-gem"),
    ({"genres": ["Crime"], "keywords": ["film noir"], "year": 2015}, "film-noir"),
])
def test_does_not_match(title, unexpected):
    assert unexpected not in ids(**title)


def test_miniseries_by_shape_or_by_keyword():
    assert "miniseries" in ids(kind="tv", genres=["Drama"], seasons=1, episodes=6)
    assert "miniseries" in ids(kind="tv", genres=["Drama"], keywords=["miniseries"], seasons=2, episodes=20)
    assert "miniseries" not in ids(kind="tv", genres=["Drama"], seasons=1, episodes=24)
    assert "miniseries" not in ids(genres=["Drama"], seasons=1, episodes=6)


def test_a_title_with_nothing_known():
    assert subgenres.tag({}) == []
    assert subgenres.tag({"kind": "movie", "genres": None, "keywords": None, "year": None, "runtime": None}) == []


def test_vocabulary_matches_the_indexes():
    vocab = subgenres.vocabulary()
    assert len(vocab) == len(subgenres.definitions()) == len({v["id"] for v in vocab})
    assert all(v["family"] and v["label"] for v in vocab)
