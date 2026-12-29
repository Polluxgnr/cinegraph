"""Open social networks and forums: public APIs that anyone may read, without a key or an account."""
from __future__ import annotations

import re
from typing import Any

import httpx

from ..models import Comment, Document
from .base import USER_AGENT, Source, clip, html_to_text, iso_from_epoch

BSKY = "https://api.bsky.app/xrpc"
SITES = ("askubuntu", "bicycles", "boardgames", "cooking", "diy", "electronics", "expatriates", "fitness", "gamedev", "gaming",
         "gardening", "languagelearning", "mechanics", "money", "movies", "music", "outdoors", "parenting", "pets", "photo",
         "scifi", "skeptics", "softwarerecs", "sound", "sports", "stackoverflow", "superuser", "travel", "workplace")


async def _get(url: str, **params: Any) -> Any:
    async with httpx.AsyncClient(timeout=20, headers={"User-Agent": USER_AGENT}) as c:
        r = await c.get(url, params=params)
        r.raise_for_status()
        return r.json()


class Bluesky(Source):
    name = "bluesky"
    label = "Bluesky"
    description = "Public posts and their replies"

    async def search(self, query, limit):
        data = await _get(f"{BSKY}/app.bsky.feed.searchPosts", q=query, limit=min(limit, 50), sort="top")
        return [self._doc(p) for p in data.get("posts", []) if (p.get("record") or {}).get("text")]

    def _doc(self, p: dict) -> Document:
        text, handle = p["record"]["text"], p["author"]["handle"]
        return Document(
            platform="bluesky", url=f"https://bsky.app/profile/{handle}/post/{p['uri'].rsplit('/', 1)[-1]}",
            title=clip(text.replace("\n", " "), 90), text=text, author=handle, date=p["record"].get("createdAt", "")[:10] or None,
            score=p.get("likeCount"), num_comments=p.get("replyCount"), meta={"uri": p["uri"], "score_label": "likes"})

    async def enrich(self, doc, max_comments):
        if not doc.num_comments:
            return doc
        thread = (await _get(f"{BSKY}/app.bsky.feed.getPostThread", uri=doc.meta["uri"], depth=3, parentHeight=0)).get("thread") or {}

        def walk(nodes: list[dict], depth: int) -> None:
            for n in nodes:
                post = n.get("post") or {}  # a deleted or blocked reply has none
                if (text := (post.get("record") or {}).get("text")) and len(doc.comments) < max_comments:
                    doc.comments.append(Comment(text=text, author=post["author"]["handle"], score=post.get("likeCount"),
                                                date=post["record"].get("createdAt", "")[:10] or None, depth=depth))
                walk(n.get("replies") or [], depth + 1)

        doc.comments = []
        walk(thread.get("replies") or [], 0)
        return doc


class Lemmy(Source):
    name = "lemmy"
    label = "Lemmy"
    description = "Communities much like Reddit's, with their comments"

    def _api(self) -> str:
        return f"https://{self.cfg.get('server', 'lemmy.world')}/api/v3"

    async def search(self, query, limit):
        data = await _get(f"{self._api()}/search", q=query, type_="Posts", sort="TopAll", limit=min(limit, 50))
        return [Document(
            platform="lemmy", url=p["post"]["ap_id"], title=p["post"]["name"], text=clip(p["post"].get("body", ""), 6000),
            author=p["creator"]["name"], date=p["post"]["published"][:10], score=p["counts"]["score"], num_comments=p["counts"]["comments"],
            meta={"id": p["post"]["id"], "subreddit": f"!{p['community']['name']}", "link": p["post"].get("url")},
        ) for p in data.get("posts", []) if not p["post"].get("nsfw")]

    async def enrich(self, doc, max_comments):
        if not doc.num_comments:
            return doc
        data = await _get(f"{self._api()}/comment/list", post_id=doc.meta["id"], sort="Top", limit=min(max_comments, 50), max_depth=3)
        kept = [c for c in data.get("comments", []) if not (c["comment"]["deleted"] or c["comment"]["removed"])]
        doc.comments = [Comment(text=clip(c["comment"]["content"], 1500), author=c["creator"]["name"], score=c["counts"]["score"],
                                date=c["comment"]["published"][:10], depth=max(0, c["comment"]["path"].count(".") - 1))
                        for c in kept[:max_comments]]  # the limit sent only counts first-level comments
        return doc


class Mastodon(Source):
    name = "mastodon"
    label = "Mastodon"
    description = "Public posts under a hashtag, and their replies"

    def _api(self) -> str:
        return f"https://{self.cfg.get('server', 'mastodon.social')}/api/v1"

    async def search(self, query, limit):
        words = re.findall(r"\w+", query)
        if not words or len(words) > 3:  # only hashtags can be read without an account, and a sentence isn't one
            return []
        posts = await _get(f"{self._api()}/timelines/tag/{''.join(words).lower()}", limit=min(limit * 2, 40))
        docs = []
        for p in posts:
            if (text := html_to_text(p.get("content"))) and not p.get("sensitive"):
                docs.append(Document(
                    platform="mastodon", url=p["url"] or p["uri"], title=clip(text.replace("\n", " "), 90), text=clip(text, 4000),
                    author=p["account"]["acct"], date=p["created_at"][:10], score=p.get("favourites_count"),
                    num_comments=p.get("replies_count"), meta={"id": p["id"], "score_label": "favourites"}))
        return sorted(docs, key=lambda d: -((d.score or 0) + 2 * (d.num_comments or 0)))[:limit]

    async def enrich(self, doc, max_comments):
        if not doc.num_comments:
            return doc
        data = await _get(f"{self._api()}/statuses/{doc.meta['id']}/context")
        doc.comments = [Comment(text=clip(html_to_text(c["content"]), 1500), author=c["account"]["acct"], score=c.get("favourites_count"),
                                date=c["created_at"][:10]) for c in data.get("descendants", [])[:max_comments]]
        return doc


class StackExchange(Source):
    name = "stackexchange"
    label = "Stack Exchange"
    description = ("Questions with voted answers. Write each query as '<site>: <words>', the site being one of: " + ", ".join(SITES))
    api = "https://api.stackexchange.com/2.3"

    async def search(self, query, limit):
        site, _, words = query.partition(":")
        site, words = site.strip().lower(), words.strip()
        if site not in SITES or not words:
            return []
        data = await _get(f"{self.api}/search/excerpts", q=words, site=site, pagesize=min(limit, 30), sort="relevance", order="desc")
        host = f"{site}.com" if site in ("stackoverflow", "superuser", "askubuntu") else f"{site}.stackexchange.com"
        docs = {}  # a question comes back once for itself and once for each answer that matches
        for q in data.get("items", []):
            docs.setdefault(q["question_id"], Document(
                platform="stackexchange", url=f"https://{host}/questions/{q['question_id']}", title=html_to_text(q["title"]),
                text=clip(html_to_text(q.get("body")), 3000), date=iso_from_epoch(q.get("creation_date")),
                score=q.get("question_score", q.get("score")), num_comments=q.get("answer_count"),
                meta={"id": q["question_id"], "se": site, "site": host}))
        return list(docs.values())

    async def enrich(self, doc, max_comments):
        data = await _get(f"{self.api}/questions/{doc.meta['id']}/answers", site=doc.meta["se"], filter="withbody", sort="votes",
                          order="desc", pagesize=min(max_comments, 10))
        doc.comments = [Comment(text=clip(html_to_text(a["body"]), 3000), author=html_to_text((a.get("owner") or {}).get("display_name")),
                                score=a.get("score"), date=iso_from_epoch(a.get("creation_date"))) for a in data.get("items", [])]
        return doc
