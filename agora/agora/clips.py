"""Posts you send to Agora yourself: the ones only you can see, or that no site lets a program read."""
from __future__ import annotations

import hashlib
import json
from datetime import date
from typing import Any
from urllib.parse import urlsplit

from .config import ROOT, source_config

MAX_TEXT = 40_000


def save_clip(url: str, title: str, text: str) -> dict[str, Any]:
    """Keeps one post under data/imports/clips/. Sending the same link again replaces it."""
    url, title, text = url.strip(), title.strip(), text.strip()
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise ValueError("The link must start with https://")
    if not (title or text):
        raise ValueError("Add the post's text: Agora can't open the link itself")
    folder = ROOT / source_config("local").get("folder", "data/imports") / "clips"
    folder.mkdir(parents=True, exist_ok=True)
    post = {"date": date.today().isoformat(), "author": parts.hostname.removeprefix("www."), "title": title[:300],
            "text": text[:MAX_TEXT], "url": url}
    path = folder / f"{hashlib.sha256(url.encode()).hexdigest()[:16]}.json"
    again = path.exists()
    path.write_text(json.dumps([post], ensure_ascii=False), encoding="utf-8")
    return {"ok": True, "replaced": again}
