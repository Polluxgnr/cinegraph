"""Searches that outlive the page that started them. Each one is a job: it runs on its own, everyone following it gets the
same events, and its answer is kept in data/history/ so it can be read again, or served when the question comes back."""
from __future__ import annotations

import asyncio
import hashlib
import json
import re
import sys
import time
import uuid
from collections.abc import AsyncIterator, Callable
from pathlib import Path
from typing import Any

from .config import DATA_DIR, load_config
from .models import SearchRequest

Event = dict[str, Any]
HISTORY_DIR = DATA_DIR / "history"
ID = re.compile(r"^[0-9]{8}-[0-9a-f]{12}$")
KEPT_TEXT, KEPT_COMMENTS = 700, 3  # what history keeps of a source: enough to recognise it, the link has the rest


def question_key(req: SearchRequest) -> str:
    """The same question asked the same way, whatever its spacing, capitals or final question mark."""
    q = re.sub(r"\s+", " ", req.question).strip().rstrip("?!. ").casefold()
    same = [q, req.mode, sorted((k, v) for k, v in req.answers.items() if v), sorted(req.sources or [])]
    return hashlib.sha256(json.dumps(same, ensure_ascii=False).encode()).hexdigest()[:24]


def _light(ev: Event) -> Event:
    if ev.get("type") != "sources":
        return ev
    return {**ev, "items": [{**d, "text": (d.get("text") or "")[:KEPT_TEXT], "comments": (d.get("comments") or [])[:KEPT_COMMENTS]}
                            for d in ev.get("items", [])]}


class Job:
    def __init__(self, req: SearchRequest):
        self.id = f"{time.strftime('%Y%m%d')}-{uuid.uuid4().hex[:12]}"
        self.key = question_key(req)
        self.question, self.mode, self.about = req.question, req.mode, req.about
        self.created = time.time()
        self.status = "running"  # running | done | error | stopped
        self.events: list[Event] = []
        self.changed = asyncio.Condition()
        self.task: asyncio.Task | None = None

    async def add(self, ev: Event) -> None:
        async with self.changed:
            if ev["type"] == "reading" and self.events and self.events[-1]["type"] == "reading":
                self.events[-1] = ev  # a counter: only its last value matters to whoever arrives later
            self.events.append(ev)
            self.changed.notify_all()

    def to_json(self) -> dict[str, Any]:
        return {"id": self.id, "key": self.key, "question": self.question, "mode": self.mode, "about": self.about,
                "created": self.created, "status": self.status, "events": [_light(e) for e in self.events if e["type"] != "reading"]}


def _card(j: dict[str, Any]) -> dict[str, Any]:
    """One line of the history."""
    answer = next((e["answer"] for e in j["events"] if e["type"] == "answer"), {})
    return {k: j.get(k) for k in ("id", "question", "mode", "about", "created", "status")} | {
        "tldr": answer.get("tldr") or (answer.get("answer_md") or "")[:200],
        "sources": sum(len(e.get("items", [])) for e in j["events"] if e["type"] == "sources")}


class Jobs:
    """What is running now, and what was answered before."""

    def __init__(self, folder: Path = HISTORY_DIR):
        self.folder = folder
        self.live: dict[str, Job] = {}
        self._cards: dict[str, tuple[float, str, dict[str, Any]]] = {}  # file name -> (mtime, key, card)

    @property
    def running(self) -> int:
        return sum(j.status == "running" for j in self.live.values())

    def start(self, req: SearchRequest, run: Callable[[SearchRequest], AsyncIterator[Event]]) -> Job:
        job = Job(req)
        self.live[job.id] = job
        job.task = asyncio.create_task(self._work(job, req, run))
        return job

    async def _work(self, job: Job, req: SearchRequest, run) -> None:
        status = "stopped"
        try:
            async for ev in run(req):
                await job.add(ev)
            status = "done" if any(e["type"] == "answer" for e in job.events) else "error"
        except Exception as e:  # noqa: BLE001 - whatever broke, the person following must read why
            status = "error"
            await job.add({"type": "error", "message": f"{type(e).__name__}: {e}"})
        finally:
            job.status = status
            if status != "stopped":
                try:
                    self._save(job)
                    self.live.pop(job.id, None)
                except OSError as e:  # disk full, folder refused: whoever follows still gets the answer, from memory
                    print(f"agora: this search couldn't be kept: {e}", file=sys.stderr)
            async with job.changed:
                job.changed.notify_all()

    def _save(self, job: Job) -> None:
        self.folder.mkdir(parents=True, exist_ok=True)
        path = self.folder / f"{job.id}.json"
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(job.to_json(), ensure_ascii=False, default=str), encoding="utf-8")
        tmp.replace(path)

    def _saved(self) -> list[tuple[str, dict[str, Any]]]:
        """(key, card) of every kept answer. Files are read once, then again only when they change."""
        seen = {}
        for p in self.folder.glob("*.json") if self.folder.exists() else []:
            mtime = p.stat().st_mtime
            if (c := self._cards.get(p.name)) and c[0] == mtime:
                seen[p.name] = c
                continue
            try:
                j = json.loads(p.read_text(encoding="utf-8"))
                seen[p.name] = (mtime, j["key"], _card(j))
            except (OSError, ValueError, KeyError):
                continue  # a damaged file doesn't take the history down
        self._cards = seen
        return [(key, card) for _, key, card in seen.values()]

    def history(self, about: str | None = None, limit: int = 100) -> list[dict[str, Any]]:
        cards = [_card(j.to_json()) for j in self.live.values()] + [c for _, c in self._saved()]
        if about:
            cards = [c for c in cards if c["about"] == about]
        return sorted(cards, key=lambda c: -c["created"])[:limit]

    def again(self, req: SearchRequest) -> str | None:
        """The id of the same question, already running or answered in the last [search] keep_days days."""
        key = question_key(req)
        if live := next((j.id for j in self.live.values() if j.key == key), None):
            return live
        oldest = time.time() - 86400 * float(load_config()["search"].get("keep_days", 7))
        same = [c for k, c in self._saved() if k == key and c["status"] == "done" and c["created"] >= oldest]
        return max(same, key=lambda c: c["created"])["id"] if same else None

    async def follow(self, job_id: str) -> AsyncIterator[Event]:
        """Everything that happened, then what happens next, until the end."""
        if job := self.live.get(job_id):
            yield {"type": "job", "id": job.id, "question": job.question, "created": job.created, "status": job.status}
            i = 0
            while True:
                async with job.changed:
                    await job.changed.wait_for(lambda: i < len(job.events) or job.status != "running")
                    new = job.events[i:]
                    i = len(job.events)
                    over = job.status != "running"
                for ev in new:
                    yield ev
                if over:
                    return
        j = self._read(job_id)
        yield {"type": "job", "id": j["id"], "question": j["question"], "created": j["created"], "status": j["status"], "saved": True}
        for ev in j["events"]:
            yield ev

    def _read(self, job_id: str) -> dict[str, Any]:
        if not ID.match(job_id):
            raise KeyError(job_id)
        try:
            return json.loads((self.folder / f"{job_id}.json").read_text(encoding="utf-8"))
        except (OSError, ValueError) as e:
            raise KeyError(job_id) from e

    def exists(self, job_id: str) -> bool:
        return job_id in self.live or (bool(ID.match(job_id)) and (self.folder / f"{job_id}.json").exists())

    async def delete(self, job_id: str) -> bool:
        """Stop it if it is running, and forget it."""
        if job := self.live.pop(job_id, None):
            job.task.cancel()
            await asyncio.gather(job.task, return_exceptions=True)
            return True
        if not self.exists(job_id):
            return False
        (self.folder / f"{job_id}.json").unlink()
        return True
