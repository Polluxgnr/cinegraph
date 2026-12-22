"""Fits the starting weights of the films ranker on real users, from the features the app itself computed.

    1. web/lib/engine/fit.eval.ts writes one row per (user, candidate) with the app's own features
    2. uv run --with numpy --with scipy python scripts/fit_ranker.py rows0.f32 rows1.f32 ...

Prints weights to paste into FILM_W (web/lib/engine/score.ts) and how they rank on held-out users. The model is the
app's: sigmoid(c * w.x + (1 - c) * crowd prior), c = n / (n + 8), so what is fitted is exactly what runs.
"""
import json
import sys
from pathlib import Path

import numpy as np
from scipy.optimize import minimize

UNRATED = 0.25  # weight of "popular but never rated" against real likes and dislikes: some say about what people pick
# Not learnable here (constant in the data) or an artefact of who rates what on MovieLens: set by hand in the app
HELD_OUT = ("popularity", "recency", "saga_next", "listed", "session", "kind_aff")


def user_auc(z: np.ndarray, users: np.ndarray, pos: np.ndarray, neg: np.ndarray) -> float:
    scores = []
    for k in np.unique(users):
        m = users == k
        a, b = z[m & pos], z[m & neg]
        if len(a) >= 2 and len(b) >= 2:
            scores.append((a[:, None] > b[None]).mean() + 0.5 * (a[:, None] == b[None]).mean())
    return float(np.mean(scores))


def main(paths: list[str]) -> None:
    cols = json.loads(Path(paths[0] + ".json").read_text())["columns"]
    data = np.vstack([np.fromfile(p, np.float32).reshape(-1, len(cols)) for p in paths]).astype(np.float64)
    users, kind, rating, n, prior, x = data[:, 0].astype(int), data[:, 1], data[:, 2], data[:, 3], data[:, 4], data[:, 5:]
    names = cols[5:]
    test = users % 5 == 0
    c = n / (n + 8)
    y = np.where(kind == 0, 0.0, np.where(rating >= 4.5, 1.0, np.where(rating >= 4, 0.9, np.clip((rating - 2.25) / 2.25, 0, 1))))
    free = np.array([f not in HELD_OUT for f in names])
    scale = np.where(free, x.std(0) + 1e-6, 1.0)
    scale[0] = 1.0  # bias
    xs = np.where(free, x / scale, 0.0)
    weight = np.where(kind == 0, UNRATED, 1.0) * ~test
    weight /= weight.sum()

    def loss(w: np.ndarray) -> tuple[float, np.ndarray]:
        p = 1 / (1 + np.exp(-np.clip(c * (xs @ w) + (1 - c) * prior, -30, 30)))
        reg = 6e-3 * np.r_[0.0, w[1:]]
        value = -(weight * (y * np.log(p + 1e-9) + (1 - y) * np.log(1 - p + 1e-9))).sum() + 0.5 * (reg * w).sum()
        return value, (weight * (p - y) * c) @ xs + reg

    w = minimize(loss, np.zeros(len(names)), jac=True, method="L-BFGS-B", options={"maxiter": 500}).x / scale
    # "match %" answers "would I like it?": shift the bias so the mean prediction on titles people did rate is right
    rated = (kind == 1) & ~test
    lo, hi = -5.0, 5.0
    for _ in range(40):
        mid = (lo + hi) / 2
        mean = (1 / (1 + np.exp(-(c * (x @ w + mid) + (1 - c) * prior)))) [rated].mean()
        lo, hi = (mid, hi) if mean < y[rated].mean() else (lo, mid)
    w[0] += lo
    z = c * (x @ w) + (1 - c) * prior
    like, dislike, other = (kind == 1) & (rating >= 4) & test, (kind == 1) & (rating <= 2.5) & test, (kind == 0) & test
    print(f"held-out users: liked over disliked {user_auc(z, users, like, dislike):.3f}, liked over never rated {user_auc(z, users, like, other):.3f}")
    print(json.dumps({f: round(float(v), 2) for f, v in zip(names, w)}))
    print("[" + ", ".join(str(round(float(v), 2)) for v in w) + "]")


if __name__ == "__main__":
    main(sys.argv[1:])
