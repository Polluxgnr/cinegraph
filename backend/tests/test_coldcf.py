"""Collaborative factors predicted from content, and the taste files the app reads."""
import json

import numpy as np

from cinegraph import export_static
from cinegraph.recsys.coldcf import predict_factors

N, K, DIM = 700, 6, 12


def world(seed: int = 3):
    """Two tastes: a title's factors follow its embedding and its director, plus noise."""
    rng = np.random.default_rng(seed)
    side = rng.integers(0, 2, N)
    centres, tastes = rng.normal(size=(2, DIM)), rng.normal(size=(2, K))
    emb = (centres[side] + 0.3 * rng.normal(size=(N, DIM))).astype(np.float32)
    factors = (tastes[side] + 0.1 * rng.normal(size=(N, K))).astype(np.float32)
    catalog = [{"id": 1000 + i, "g": ["Crime" if s else "Comedy"], "dir": [int(s) * 50 + i % 7], "kw": ["heist"] if s else [],
                "y": 2000, "vc": 5 if i % 10 == 0 else 400} for i, s in enumerate(side)]
    return catalog, emb, factors, side


def test_unrated_titles_get_the_factors_of_their_kind():
    catalog, emb, factors, _ = world()
    row_of = np.full(N, -1)
    row_of[:600] = np.arange(600)
    out = predict_factors(catalog, emb, factors[:600], row_of)
    assert out.shape == (N, K) and np.isfinite(out).all()
    error = np.abs(out[600:] - factors[600:]).mean()
    assert error < 0.25 * np.abs(factors[600:] - factors[:600].mean(0)).mean()


def test_titles_with_no_facts_at_all():
    catalog, emb, factors, _ = world()
    row_of = np.full(N, -1)
    row_of[:600] = np.arange(600)
    catalog[650] = {"id": 1650}
    assert np.isfinite(predict_factors(catalog, emb, factors[:600], row_of)[650]).all()


def test_taste_files_put_real_factors_first_and_skip_titles_nobody_rated(tmp_path):
    catalog, emb, factors, _ = world()
    order = np.random.default_rng(1).permutation(N)[:600]  # the model's own order, not the catalogue's
    written = export_static.write_taste(tmp_path, catalog, emb, factors[order], [catalog[i]["id"] for i in order])
    taste = json.loads((tmp_path / "taste.json").read_text())
    scale = np.fromfile(tmp_path / "taste.scale.f32", np.float32)
    q = np.fromfile(tmp_path / "taste.i8", np.int8).reshape(len(scale), K)
    assert taste["real"] == 600 and len(taste["ids"]) == len(scale) == 600 + written
    np.testing.assert_allclose(q[:600] * scale[:600, None], factors[order], atol=0.03)
    votes = {c["id"]: c["vc"] for c in catalog}
    assert all(votes[i] >= export_static.TASTE_MIN_VOTES for i in taste["ids"][600:])
    assert len(set(taste["ids"])) == len(taste["ids"])


def test_too_few_ratings_to_learn_from_ships_the_real_ones_only(tmp_path):
    catalog, emb, factors, _ = world()
    assert export_static.write_taste(tmp_path, catalog, emb, factors[:20], [c["id"] for c in catalog[:20]]) == 0
    assert json.loads((tmp_path / "taste.json").read_text())["real"] == 20
