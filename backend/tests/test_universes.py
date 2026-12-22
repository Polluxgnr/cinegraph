"""Universes: found by keyword or title, in release order, and not for two stray titles."""
from cinegraph.recsys.universes import Title, find

MCU = "marvel cinematic universe (mcu)"


def test_by_keyword_in_release_order():
    out = find([Title(3, "The Avengers", [MCU], "2012-04-25", 2012), Title(1, "Iron Man", [MCU], "2008-04-30", 2008),
                Title(2, "Untitled Marvel Film", [MCU], "", None), Title(9, "Heat", ["heist"], "1995-12-15", 1995)])
    assert out == [{"key": "uni:mcu", "name": "Marvel Cinematic Universe", "items": [1, 3, 2]}]


def test_by_title_with_exclusions():
    out = find([Title(1, "Star Wars", [], "1977-05-25", 1977), Title(2, "Andor", [], "2022-09-21", 2022), Title(3, "Star Wars: Episode I - The Phantom Menace", [], "1999-05-19", 1999),
                Title(4, "LEGO Star Wars Holiday Special", [], "2020-11-17", 2020), Title(5, "Andorra", [], "2020-01-01", 2020)])
    assert [u["items"] for u in out] == [[1, 3, 2]]


def test_too_few_titles_is_not_a_universe():
    assert find([]) == []
    assert find([Title(1, "Man of Steel", ["dc extended universe (dceu)"], "2013-06-12", 2013)]) == []
