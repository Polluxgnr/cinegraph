"""Sources and imports, with replies shaped like the real ones."""
import json
import zipfile

import pytest

from agora import autostart, config, importers
from agora.models import Document
from agora.sources import all_sources, social, x_api
from agora.sources.local import LocalImports
from agora.sources.web import RedditExtracts, Web


@pytest.fixture
def replies(monkeypatch):
    """Answers each address that ends with a key, and remembers what was asked."""
    table, asked = {}, []

    async def get(url, **params):
        asked.append((url, params))
        return next(v for k, v in table.items() if url.endswith(k))

    monkeypatch.setattr(social, "_get", get)
    return table, asked


def bsky(text, handle="ana.bsky.social", **k):
    return {"uri": "at://did:plc:1/app.bsky.feed.post/3abc", "author": {"handle": handle}, "record": {"text": text, "createdAt": "2026-05-01T10:00:00Z"},
            "likeCount": 4, "replyCount": 2, **k}


async def test_bluesky_reads_replies_and_skips_deleted_ones(replies):
    replies[0].update({"searchPosts": {"posts": [bsky("Great\nbike"), bsky("")]}, "getPostThread": {"thread": {"replies": [
        {"post": bsky("I agree", "bo"), "replies": [{"post": bsky("Me too", "cy")}]}, {"notFound": True}]}}})
    src = social.Bluesky()
    docs = await src.search("bike", 5)
    assert [d.url for d in docs] == ["https://bsky.app/profile/ana.bsky.social/post/3abc"] and docs[0].title == "Great bike"
    d = await src.enrich(docs[0], 10)
    assert [(c.text, c.depth) for c in d.comments] == [("I agree", 0), ("Me too", 1)]


async def test_lemmy_keeps_to_the_number_of_comments_asked(replies):
    comment = {"comment": {"content": "ok", "published": "2026-01-01T", "path": "0.1.2", "deleted": False, "removed": False},
               "creator": {"name": "a"}, "counts": {"score": 1}}
    post = {"post": {"id": 7, "name": "Title", "ap_id": "https://lemmy.world/post/7", "published": "2026-01-01T", "nsfw": False},
            "creator": {"name": "a"}, "community": {"name": "bikes"}, "counts": {"score": 3, "comments": 9}}
    replies[0].update({"/search": {"posts": [post, {**post, "post": {**post["post"], "nsfw": True}}]}, "/comment/list": {"comments": [comment] * 9}})
    src = social.Lemmy()
    docs = await src.search("bikes", 5)
    assert len(docs) == 1
    assert len((await src.enrich(docs[0], 4)).comments) == 4 and docs[0].comments[0].depth == 1


async def test_mastodon_only_looks_up_hashtags(replies):
    table, asked = replies
    post = {"id": "1", "url": "https://m/1", "uri": "u", "created_at": "2026-01-01T", "content": "<p>Hello<br>you</p>", "sensitive": False,
            "account": {"acct": "a"}, "favourites_count": 1, "replies_count": 0}
    table["/gravelbike"] = [post, {**post, "id": "2", "favourites_count": 9}, {**post, "id": "3", "sensitive": True}]
    docs = await social.Mastodon().search("#Gravel bike", 5)
    assert [d.meta["id"] for d in docs] == ["2", "1"]
    assert await social.Mastodon().search("which gravel bike should I buy", 5) == [] and len(asked) == 1


async def test_stackexchange_needs_a_known_site(replies):
    q = {"question_id": 5, "title": "Slow &amp; steady", "body": "b", "question_score": 3, "score": 1, "answer_count": 1, "creation_date": 1}
    replies[0].update({"/excerpts": {"items": [q, {**q, "item_type": "answer"}]},
                       "/answers": {"items": [{"body": "<p>Use &lt;this&gt;</p>", "score": 8, "owner": {"display_name": "O&#39;N"}}]}})
    src = social.StackExchange()
    docs = await src.search("bicycles: tubeless", 5)
    assert [(d.url, d.title, d.score) for d in docs] == [("https://bicycles.stackexchange.com/questions/5", "Slow & steady", 3)]
    assert (await src.enrich(docs[0], 5)).comments[0].author == "O'N"
    assert await src.search("evil.example/?: x", 5) == [] and await src.search("no site", 5) == []


async def test_reddit_extracts_never_open_reddit(monkeypatch):
    async def search(self, query, limit):
        assert query.startswith("site:reddit.com ")
        return [Document(platform="web", url="https://www.reddit.com/r/bikes/comments/1/x/"), Document(platform="web", url="https://www.reddit.com/r/bikes/"),
                Document(platform="web", url="https://notreddit.example/comments/1")]

    monkeypatch.setattr(Web, "search", search)
    src = RedditExtracts()
    docs = await src.search("gravel", 5)
    assert [(d.platform, d.meta["subreddit"]) for d in docs] == [("reddit_web", "r/bikes")]
    assert await src.enrich(docs[0], 5) is docs[0]


def test_sources_that_use_your_accounts_or_money_wait_for_you():
    on = {n for n, s in all_sources(refresh=True).items() if s.enabled}
    assert {"bluesky", "lemmy", "mastodon", "stackexchange", "reddit_web", "web", "youtube", "local"} <= on
    assert not on & {"instagram", "tiktok", "x", "reddit_browser", "gmaps", "x_api"}


async def test_x_stops_at_its_budget(tmp_path, monkeypatch):
    monkeypatch.setattr(x_api, "LEDGER", tmp_path / "x.json")
    src = x_api.XApi()
    src.cfg = {"token": "t", "monthly_usd": 0.12, "usd_per_post": 0.005}
    calls = []

    class Client:
        def __init__(self, **k): ...
        async def __aenter__(self): return self
        async def __aexit__(self, *a): ...

        async def get(self, url, params):
            calls.append(params["max_results"])
            posts = [{"id": str(i), "text": "hi", "author_id": "1"} for i in range(10)]
            return type("R", (), {"raise_for_status": lambda s: None, "json": lambda s: {"data": posts, "includes": {"users": [{"id": "1", "username": "ana"}]}}})()

    monkeypatch.setattr(x_api.httpx, "AsyncClient", Client)
    assert (await src.search("a", 5))[0].url == "https://x.com/ana/status/0" and src.spent() == 0.05
    assert await src.search("b", 10) and src.available()[0] is False
    assert await src.search("c", 10) == [] and calls == [10, 10]


async def test_posts_with_a_link_stay_separate(tmp_path, monkeypatch):
    posts = [{"date": "2026-01-02", "author": "a", "title": f"P{i}", "text": f"ramen {i}", "url": f"https://i/{i}"} for i in range(30)]
    (tmp_path / "p.json").write_text(json.dumps(posts), encoding="utf-8")
    src = LocalImports()
    monkeypatch.setattr(src, "folder", lambda: tmp_path)
    assert {d.url for d in await src.search("ramen", 50)} == {f"https://i/{i}" for i in range(30)}


async def test_youtube_uses_your_key_when_there_is_one(monkeypatch):
    src = all_sources()["youtube"]
    monkeypatch.setattr(src, "cfg", {"api_key": "k"})
    video = {"id": "v1", "snippet": {"title": "T", "channelTitle": "C", "publishedAt": "2026-01-01T"}, "statistics": {"viewCount": "12", "commentCount": "3"}}
    top = {"textDisplay": "Nice<br>one", "authorDisplayName": "@a", "likeCount": 2, "publishedAt": "2026-01-02T"}
    table = {"search": {"items": [{"id": {"videoId": "v1"}}, {"id": {"videoId": "gone"}}]}, "videos": {"items": [video]},
             "commentThreads": {"items": [{"snippet": {"topLevelComment": {"snippet": top}}}]}}

    async def api(path, **params):
        return table[path]

    monkeypatch.setattr(src, "_api", api)
    docs = await src.search("x", 5)
    assert [(d.url, d.score, d.num_comments) for d in docs] == [("https://www.youtube.com/watch?v=v1", 12, 3)]
    assert (await src.enrich(docs[0], 5)).comments[0].text == "Nice\none"


def test_instagram_export(tmp_path, monkeypatch):
    def raw(url, caption):
        return {"timestamp": 1767225600, "label_values": [{"label": "URL", "value": url, "href": url}, {"label": "Caption", "value": caption},
                {"title": "Owner", "dict": [{"dict": [{"label": "Username", "value": "chef"}]}]}]}

    monkeypatch.setattr(importers, "ROOT", tmp_path)
    export = tmp_path / "export.zip"
    with zipfile.ZipFile(export, "w") as z:
        z.writestr("your_instagram_activity/likes/liked_posts.json", json.dumps([
            raw("https://www.instagram.com/p/1/", "Crème".encode().decode("latin-1")), raw("https://www.instagram.com/p/2/", ""), raw("x", "no link")]))
        z.writestr("your_instagram_activity/saved/saved_posts.json", json.dumps([raw("https://www.instagram.com/p/3/", "Déjà lisible €")]))
    assert importers.import_instagram(export) == {"liked": 1, "saved": 1}
    liked, saved = (json.loads((tmp_path / f"data/imports/instagram-{k}.json").read_text(encoding="utf-8")) for k in ("liked", "saved"))
    assert liked == [{"date": "2026-01-01", "author": "chef", "title": "Instagram post by @chef, liked", "text": "Crème", "url": "https://www.instagram.com/p/1/"}]
    assert saved[0]["text"] == "Déjà lisible €"
    with zipfile.ZipFile(export, "w") as z:
        z.writestr("readme.txt", "")
    with pytest.raises(ValueError, match="JSON"):
        importers.import_instagram(export)


def test_keys_come_from_a_file_elsewhere(tmp_path, monkeypatch):
    file = tmp_path / "agora.env"
    file.write_text("# my keys\nNEW_KEY='abc=1'\nTAKEN=file\nnot a line\n", encoding="utf-8")
    monkeypatch.setenv("NEW_KEY", "")
    monkeypatch.delenv("NEW_KEY")
    monkeypatch.setenv("TAKEN", "environment")
    config._read_secrets(str(file))
    config._read_secrets(str(tmp_path / "missing"))
    config._read_secrets("")
    import os
    assert os.environ["NEW_KEY"] == "abc=1" and os.environ["TAKEN"] == "environment"


def test_the_scheduled_task_is_valid_and_modest():
    import xml.etree.ElementTree as ET
    root = ET.fromstring(autostart.task_xml("PC\\A & B", r"C:\a b\pythonw.exe", r"C:\a b").replace('encoding="UTF-16"', ""))
    ns = "{http://schemas.microsoft.com/windows/2004/02/mit/task}"
    find = lambda tag: next(root.iter(ns + tag)).text  # noqa: E731
    assert find("UserId") == "PC\\A & B" and find("Command") == r"C:\a b\pythonw.exe"
    assert find("RunLevel") == "LeastPrivilege" and find("MultipleInstancesPolicy") == "IgnoreNew" and find("ExecutionTimeLimit") == "PT0S"
