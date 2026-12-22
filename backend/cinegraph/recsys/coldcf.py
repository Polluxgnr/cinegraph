"""Collaborative factors for titles MovieLens never rated (every series, most recent films), predicted from what
they are: text embedding, genres, people, keywords, era, language and audience.

A ridge regression learns "content -> ALS item factors" on the titles that have both, then fills in the others.
Measured on films hidden from the model (December 2026, 5 folds, users never seen in training): liked vs disliked
within one user, AUC 0.63 with the text embedding alone, 0.71 with genres and facts; the real factors reach 0.78.
"""
from __future__ import annotations

from collections import defaultdict

import numpy as np

GROUPS = (("dir", 1.0), ("cre", 1.0), ("wri", 0.7), ("cast", 0.5))
MIN_KEYWORD = 12


def _facts(catalog: list[dict]) -> np.ndarray:
    genres = sorted({g for c in catalog for g in c.get("g", [])})
    gi = {g: i for i, g in enumerate(genres)}
    x = np.zeros((len(catalog), len(genres) + 9), np.float32)
    for a, c in enumerate(catalog):
        for g in c.get("g", []):
            x[a, gi[g]] = 1
        rating = c.get("ir") or c.get("va") or 6.5
        x[a, -9:] = [((c.get("y") or 2000) - 2000) / 20, np.log1p(c.get("vc") or 0) / 10, (rating - 6.5) / 1.5,
                     c.get("lang") == "en", c.get("lang") == "fr", c.get("lang") in ("ja", "ko", "zh", "cn"),
                     np.log1p(c.get("ic") or 0) / 14, min((c.get("rt") or 100), 240) / 120, bool(c.get("coll"))]
    return x


def _neighbour_means(catalog: list[dict], factors: np.ndarray, row_of: np.ndarray, fit: np.ndarray, own: np.ndarray) -> np.ndarray:
    """Mean factors of the *other* known titles sharing its people, and sharing its keywords (0 when there are none).
    `row_of[i]` is the factor row of title i (-1: none); `fit` the titles whose factors may be looked at."""
    k = factors.shape[1]
    out = np.zeros((len(catalog), 2 * k + 2), np.float32)
    for slot, keys in enumerate((lambda c: [(("p", p), w) for r, w in GROUPS for p in c.get(r, [])[:6]],
                                 lambda c: [(("k", x), 1.0) for x in c.get("kw", [])])):
        total: dict = defaultdict(lambda: np.zeros(k, np.float32))
        count: dict = defaultdict(float)
        for i in fit:
            for key, _ in keys(catalog[i]):
                total[key] += factors[row_of[i]]
                count[key] += 1
        seen = own
        for i, c in enumerate(catalog):
            acc, weight = np.zeros(k, np.float32), 0.0
            for key, w in keys(c):
                n = count.get(key, 0.0)
                if not n or (slot == 1 and n < MIN_KEYWORD):
                    continue
                s = total[key]
                if seen[i]:  # leave the title itself out, or it would simply copy its own answer
                    s, n = s - factors[row_of[i]], n - 1
                if n > 0:
                    idf = w / np.log(2 + n) if slot == 1 else w
                    acc += idf * s / n
                    weight += idf
            if weight:
                out[i, slot * k:(slot + 1) * k] = acc / weight
                out[i, 2 * k + slot] = 1
    return out


def predict_factors(catalog: list[dict], emb: np.ndarray, factors: np.ndarray, row_of: np.ndarray, fit: np.ndarray | None = None,
                    alpha: float = 3.0) -> np.ndarray:
    """Factors for every title of the catalogue (n x k). `fit`: titles used for learning (default: all that have factors)."""
    has = np.nonzero(row_of >= 0)[0]
    fit = has if fit is None else fit
    own = np.zeros(len(catalog), bool)
    own[fit] = True
    x = np.hstack([emb, _facts(catalog), _neighbour_means(catalog, factors, row_of, fit, own) / (np.abs(factors).mean() * 6 + 1e-9)])
    xf, yf = x[fit].astype(np.float64), factors[row_of[fit]].astype(np.float64)
    mx, my = xf.mean(0), yf.mean(0)
    a = (xf - mx).T @ (xf - mx)
    a[np.diag_indices_from(a)] += alpha
    w = np.linalg.solve(a, (xf - mx).T @ (yf - my))
    return ((x - mx) @ w + my).astype(np.float32)
