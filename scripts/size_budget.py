"""Size budget of what the app downloads first, after each data build (compressed, as the browser receives it).

Writes a table to the GitHub job summary and a warning annotation for any file over its cap; never fails the build:
the data must still publish. Caps leave ~15% headroom over the December 2026 sizes (29,000 titles).
Usage: python scripts/size_budget.py <site-data dir>
"""
import gzip
import os
import sys
from pathlib import Path

BUDGET_KB = {
    "films/catalog.core.json": 4000,  # first screen of Films (the extras load after)
    "films/emb.i8": 5600,
    "films/taste.i8": 1500,
    "films/people.json": 1250,
    "places/items.json": 1100,
    "places/emb.i8": 1300,
    "cars/items.json": 900,
    "cars/emb.i8": 900,
    "brands/items.json": 1300,
    "music/items.json": 700,
    "youtube/items.json": 600,
    "recipes/items.json": 1200,
}
SITE_MB = 850  # all files, uncompressed


def main(root: Path) -> int:
    rows, over = [], []
    for rel, cap in BUDGET_KB.items():
        p = root / rel
        if not p.exists():
            continue
        kb = len(gzip.compress(p.read_bytes(), 6)) // 1024
        rows.append((rel, kb, cap))
        if kb > cap:
            over.append(rel)
            print(f"::warning title=Size budget::{rel} is {kb} KB compressed, over its {cap} KB budget")
    total = sum(p.stat().st_size for p in root.rglob("*") if p.is_file()) // 1_000_000
    print(f"whole catalogue: {total} MB")
    if total > SITE_MB:
        print(f"::warning title=Site size::{total} MB of data, GitHub Pages stops at 1000 MB: raise MIN_VOTES in ingest/wide.py")
    table = ["| File | Compressed | Budget |", "|---|---|---|"] + [f"| {r} | {kb} KB | {cap} KB{' ⚠' if kb > cap else ''} |" for r, kb, cap in rows]
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as f:
            f.write("### First-load sizes\n\n" + "\n".join(table) + "\n")
    print("\n".join(table))
    print(f"{len(over)} file(s) over budget")
    return 0


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1] if len(sys.argv) > 1 else "web/public/data")))
