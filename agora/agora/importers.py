"""Turns an export you downloaded from a site into posts Agora can search. Nothing leaves this PC."""
from __future__ import annotations

import json
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .config import ROOT, source_config

KINDS = {"likes/liked_posts": "liked", "saved/saved_posts": "saved"}


def _readable(s: str) -> str:
    """Instagram writes each UTF-8 byte as its own character in some of its texts."""
    try:
        return s.encode("latin-1").decode("utf-8")
    except (UnicodeEncodeError, UnicodeDecodeError):
        return s


def _post(raw: dict[str, Any], kind: str) -> dict[str, Any] | None:
    fields = {v.get("label"): v.get("value") for v in raw.get("label_values", []) if v.get("label")}
    owner: dict[str, str] = {}
    for group in raw.get("label_values", []):
        if group.get("title") == "Owner":
            owner = {e.get("label"): e.get("value") for d in group.get("dict", []) for e in d.get("dict", [])}
    if not str(fields.get("URL") or "").startswith("https://"):
        return None
    who, caption = _readable(owner.get("Username") or ""), _readable(fields.get("Caption") or "").strip()
    return {"date": datetime.fromtimestamp(raw.get("timestamp") or 0, tz=timezone.utc).strftime("%Y-%m-%d"), "author": who,
            "title": f"Instagram post by @{who}, {kind}" if who else f"Instagram post, {kind}", "text": caption, "url": fields["URL"]}


def import_instagram(export: Path) -> dict[str, int]:
    """Your liked and saved posts, out of Instagram's own export (JSON format). Importing again replaces the last one."""
    folder = ROOT / source_config("local").get("folder", "data/imports")
    folder.mkdir(parents=True, exist_ok=True)
    counts = {}
    with zipfile.ZipFile(export) as z:
        for name in z.namelist():
            kind = next((k for part, k in KINDS.items() if name.endswith(part + ".json")), None)
            if not kind:
                continue
            posts = [p for raw in json.loads(z.read(name)) if (p := _post(raw, kind)) and p["text"]]
            (folder / f"instagram-{kind}.json").write_text(json.dumps(posts, ensure_ascii=False), encoding="utf-8")
            counts[kind] = len(posts)
    if not counts:
        raise ValueError("No liked or saved posts in this file. Ask Instagram for your information in JSON format, with likes and saved posts.")
    return counts
