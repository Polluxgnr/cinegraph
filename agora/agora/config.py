"""Loads config.toml (falls back to config.example.toml) and the personal profile."""
from __future__ import annotations

import os
import tomllib
from functools import lru_cache
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
CONFIG_PATH = ROOT / "config.toml"
EXAMPLE_PATH = ROOT / "config.example.toml"
PROFILE_PATH = ROOT / "profile.md"
DATA_DIR = ROOT / "data"


@lru_cache(maxsize=1)
def load_config() -> dict[str, Any]:
    path = CONFIG_PATH if CONFIG_PATH.exists() else EXAMPLE_PATH
    with open(path, "rb") as f:
        cfg = tomllib.load(f)
    cfg.setdefault("models", {})
    cfg.setdefault("sources", {})
    cfg.setdefault("browser", {})
    cfg.setdefault("search", {})
    _read_secrets(cfg.get("server", {}).get("secrets", ""))
    return cfg


def _read_secrets(path: str) -> None:
    """Keys kept in a file outside this folder, one NAME=value per line. The environment's own value wins."""
    file = Path(path).expanduser()
    if not path or not file.is_file():
        return
    for line in file.read_text(encoding="utf-8-sig").splitlines():
        name, eq, value = line.partition("=")
        if eq and name.strip().isidentifier():
            os.environ.setdefault(name.strip(), value.strip().strip("\"'"))


def reload_config() -> dict[str, Any]:
    load_config.cache_clear()
    return load_config()


def extra_hosts() -> list[str]:
    """Other names this PC answers to ([server] hosts), whole names only: a wildcard would let any website in."""
    hosts = load_config().get("server", {}).get("hosts", [])
    return [h.strip().lower() for h in hosts if isinstance(h, str) and h.strip() and "*" not in h]


def source_config(name: str) -> dict[str, Any]:
    return load_config()["sources"].get(name, {})


def read_profile() -> str:
    return PROFILE_PATH.read_text(encoding="utf-8") if PROFILE_PATH.exists() else ""


def write_profile(text: str) -> None:
    PROFILE_PATH.write_text(text, encoding="utf-8")
