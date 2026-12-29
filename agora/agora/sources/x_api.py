"""X through its paid API (pay per post read). Off until you turn it on, and it stops at the monthly budget you set."""
from __future__ import annotations

import asyncio
import json
import os
from datetime import date

import httpx

from ..config import DATA_DIR
from ..models import Document
from .base import USER_AGENT, Source, clip

LEDGER = DATA_DIR / "x-spend.json"


class XApi(Source):
    name = "x_api"
    label = "X (paid)"
    description = "Posts of the last seven days, through the paid API"
    on_by_default = False
    _lock = asyncio.Lock()

    def _token(self) -> str:
        return self.cfg.get("token") or os.environ.get("X_BEARER_TOKEN", "")

    def _budget(self) -> tuple[float, float]:
        """(dollars allowed per month, dollars per post read)"""
        return float(self.cfg.get("monthly_usd", 1.0)), float(self.cfg.get("usd_per_post", 0.005))

    def spent(self) -> float:
        try:
            kept = json.loads(LEDGER.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return 0.0
        return float(kept.get("usd", 0)) if kept.get("month") == date.today().strftime("%Y-%m") else 0.0

    def _spend(self, usd: float) -> None:
        LEDGER.parent.mkdir(parents=True, exist_ok=True)
        LEDGER.write_text(json.dumps({"month": date.today().strftime("%Y-%m"), "usd": round(max(0.0, self.spent() + usd), 4)}), encoding="utf-8")

    def available(self):
        if not self._token():
            return False, "Needs a paid X API token (X_BEARER_TOKEN)"
        cap, each = self._budget()
        if self.spent() + 10 * each > cap:
            return False, f"This month's budget is spent (${self.spent():.2f} of ${cap:.2f})"
        return True, ""

    async def search(self, query, limit):
        cap, each = self._budget()
        n = min(max(limit, 10), 100)  # 10 is the least the API gives
        async with self._lock:  # queries run side by side: each one books its cost before the next looks at the budget
            if self.spent() + n * each > cap:
                return []
            self._spend(n * each)
        async with httpx.AsyncClient(timeout=20, headers={"User-Agent": USER_AGENT, "Authorization": f"Bearer {self._token()}"}) as c:
            r = await c.get("https://api.x.com/2/tweets/search/recent", params={
                "query": f"{query} -is:retweet", "max_results": n, "sort_order": "relevancy",
                "tweet.fields": "created_at,public_metrics", "expansions": "author_id", "user.fields": "username"})
        r.raise_for_status()  # a refused call stays booked: better to stop early than to overspend
        data = r.json()
        posts = data.get("data") or []
        async with self._lock:
            self._spend((len(posts) - n) * each)
        who = {u["id"]: u["username"] for u in (data.get("includes") or {}).get("users", [])}
        docs = []
        for p in posts:
            m, user = p.get("public_metrics") or {}, who.get(p.get("author_id"), "i")
            docs.append(Document(platform="x_api", url=f"https://x.com/{user}/status/{p['id']}", title=clip(p["text"].replace("\n", " "), 90),
                                 text=p["text"], author=user, date=(p.get("created_at") or "")[:10] or None, score=m.get("like_count"),
                                 num_comments=m.get("reply_count"), meta={"score_label": "likes"}))
        return docs
