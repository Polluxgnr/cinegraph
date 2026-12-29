"""YouTube videos and their top comments: through the official API with your free key (YOUTUBE_API_KEY), else through yt-dlp."""
from __future__ import annotations

import asyncio
import os

import httpx

from ..models import Comment, Document
from .base import Source, clip, html_to_text, iso_from_epoch


def _ydl(opts: dict):
    import yt_dlp
    return yt_dlp.YoutubeDL({"quiet": True, "no_warnings": True, "skip_download": True, **opts})


class YouTube(Source):
    name = "youtube"
    label = "YouTube"
    description = "Videos, descriptions and top comments"

    def _key(self) -> str:
        return self.cfg.get("api_key") or os.environ.get("YOUTUBE_API_KEY", "")

    async def _api(self, path: str, **params) -> dict:
        async with httpx.AsyncClient(timeout=20) as c:
            r = await c.get(f"https://www.googleapis.com/youtube/v3/{path}", params=params, headers={"X-Goog-Api-Key": self._key()})
        if r.status_code >= 400:  # the message says which: wrong key, quota spent, comments turned off
            raise RuntimeError((r.json().get("error") or {}).get("message", f"HTTP {r.status_code}")[:200])
        return r.json()

    async def _api_search(self, query: str, limit: int) -> list[Document]:
        found = await self._api("search", part="id", type="video", q=query, maxResults=min(limit, 25))
        ids = [i["id"]["videoId"] for i in found.get("items", [])]
        if not ids:
            return []
        videos = {v["id"]: v for v in (await self._api("videos", part="snippet,statistics", id=",".join(ids))).get("items", [])}
        docs = []
        for v in (videos[i] for i in ids if i in videos):
            s, n = v["snippet"], v.get("statistics", {})
            docs.append(Document(platform="youtube", kind="video", url=f"https://www.youtube.com/watch?v={v['id']}", title=s["title"],
                                 text=clip(s.get("description", ""), 4000), author=s.get("channelTitle", ""), date=s["publishedAt"][:10],
                                 score=int(n.get("viewCount", 0)), num_comments=int(n.get("commentCount", 0)),
                                 meta={"id": v["id"], "likes": int(n.get("likeCount", 0)), "score_label": "views"}))
        return docs

    async def _api_comments(self, doc: Document, n: int) -> Document:
        if not doc.num_comments:
            return doc
        data = await self._api("commentThreads", part="snippet", videoId=doc.meta["id"], order="relevance", maxResults=min(n, 100))
        tops = [t["snippet"]["topLevelComment"]["snippet"] for t in data.get("items", [])]
        doc.comments = [Comment(text=clip(html_to_text(c["textDisplay"]), 1200), author=c.get("authorDisplayName", ""),
                                score=c.get("likeCount"), date=c["publishedAt"][:10]) for c in tops]
        return doc

    async def search(self, query, limit):
        if self._key():
            return await self._api_search(query, limit)

        def run():
            with _ydl({"extract_flat": True}) as y:
                return y.extract_info(f"ytsearch{min(limit, 20)}:{query}", download=False)

        info = await asyncio.to_thread(run)
        docs = []
        for e in info.get("entries") or []:
            if not e.get("id"):
                continue
            docs.append(Document(
                platform="youtube", kind="video",
                url=f"https://www.youtube.com/watch?v={e['id']}",
                title=e.get("title") or "",
                author=e.get("channel") or e.get("uploader") or "",
                score=e.get("view_count"),
                meta={"id": e["id"], "duration": e.get("duration"), "score_label": "views"},
            ))
        return docs

    async def enrich(self, doc, max_comments):
        if self._key():
            return await self._api_comments(doc, max_comments)
        n = str(max_comments)

        def run():
            opts = {"getcomments": True,
                    "extractor_args": {"youtube": {"max_comments": [n, n, "0", "0"], "comment_sort": ["top"]}}}
            with _ydl(opts) as y:
                return y.extract_info(doc.url, download=False)

        info = await asyncio.to_thread(run)
        doc.text = clip(info.get("description") or "", 4000)
        up = info.get("upload_date")
        doc.date = f"{up[:4]}-{up[4:6]}-{up[6:]}" if up else None
        doc.num_comments = info.get("comment_count")
        doc.meta["likes"] = info.get("like_count")
        doc.comments = [
            Comment(text=clip(c.get("text", ""), 1200), author=c.get("author", ""),
                    score=c.get("like_count"), date=iso_from_epoch(c.get("timestamp")))
            for c in (info.get("comments") or [])[:max_comments]
        ]
        return doc
