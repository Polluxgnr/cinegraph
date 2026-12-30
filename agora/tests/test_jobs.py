"""A search outlives the page that asked for it, its answer is kept, and only you can add posts."""
import asyncio
import json

import pytest

fastapi = pytest.importorskip("fastapi")
from fastapi.testclient import TestClient  # noqa: E402

from agora import clips, jobs as jobs_module, server  # noqa: E402
from agora.jobs import Jobs, question_key  # noqa: E402
from agora.models import SearchRequest  # noqa: E402

ANSWER = {"type": "answer", "answer": {"tldr": "Yes [1]"}}
SOURCES = {"type": "sources", "items": [{"id": 1, "title": "t", "text": "x" * 5000, "comments": [{"text": "c"}] * 9}]}


def ask(q="Is it worth it?", **k):
    return SearchRequest(question=q, **k)


async def read(jobs, job_id):
    return [e async for e in jobs.follow(job_id)]


async def test_goes_on_when_nobody_listens_and_can_be_picked_up(tmp_path):
    gate = asyncio.Event()

    async def run(req):
        yield {"type": "status", "message": "a"}
        await gate.wait()
        yield SOURCES
        yield ANSWER

    jobs = Jobs(tmp_path)
    job = jobs.start(ask(), run)
    follower = jobs.follow(job.id)
    assert (await anext(follower))["type"] == "job" and (await anext(follower))["message"] == "a"
    await follower.aclose()  # the page is closed
    assert jobs.running == 1
    again = asyncio.create_task(read(jobs, job.id))
    await asyncio.sleep(0)
    gate.set()
    assert [e["type"] for e in await again] == ["job", "status", "sources", "answer"]
    assert jobs.running == 0

    fresh = Jobs(tmp_path)  # after a restart
    kept = await read(fresh, job.id)
    assert kept[0]["saved"] and kept[-1] == ANSWER
    assert len(kept[2]["items"][0]["text"]) == 700 and len(kept[2]["items"][0]["comments"]) == 3
    assert fresh.history()[0] | {"created": 0} == {"id": job.id, "question": "Is it worth it?", "mode": "standard", "about": None,
                                                   "created": 0, "status": "done", "tldr": "Yes [1]", "sources": 1}


async def test_a_crash_is_told_and_never_served_again(tmp_path):
    async def run(req):
        yield {"type": "status", "message": "a"}
        raise RuntimeError("no network")

    jobs = Jobs(tmp_path)
    job = jobs.start(ask(), run)
    events = await read(jobs, job.id)
    assert events[-1] == {"type": "error", "message": "RuntimeError: no network"}
    assert jobs.history()[0]["status"] == "error" and jobs.again(ask()) is None


async def test_the_answer_still_arrives_when_it_cannot_be_kept(tmp_path, monkeypatch):
    async def run(req):
        yield ANSWER

    jobs = Jobs(tmp_path)
    monkeypatch.setattr(jobs, "_save", lambda job: (_ for _ in ()).throw(OSError("disk full")))
    assert (await asyncio.wait_for(read(jobs, jobs.start(ask(), run).id), 5))[-1] == ANSWER


async def test_the_same_question_is_answered_from_what_is_kept(tmp_path, monkeypatch):
    async def run(req):
        yield ANSWER

    jobs = Jobs(tmp_path)
    job = jobs.start(ask(about="brands:x"), run)
    await read(jobs, job.id)
    assert jobs.again(ask("  is it WORTH it ")) == job.id
    assert jobs.again(ask(mode="deep")) is None
    assert [c["id"] for c in jobs.history("brands:x")] == [job.id] and jobs.history("brands:y") == []
    monkeypatch.setattr(jobs_module, "load_config", lambda: {"search": {"keep_days": 0}})
    monkeypatch.setattr(jobs_module.time, "time", lambda: job.created)  # asked again within one tick of the clock
    assert jobs.again(ask()) is None
    assert await jobs.delete(job.id) and not jobs.exists(job.id) and not await jobs.delete(job.id)


async def test_deleting_stops_a_running_search(tmp_path):
    async def run(req):
        yield {"type": "status", "message": "a"}
        await asyncio.sleep(60)

    jobs = Jobs(tmp_path)
    job = jobs.start(ask(), run)
    follower = asyncio.create_task(read(jobs, job.id))
    await asyncio.sleep(0.05)
    assert await jobs.delete(job.id)
    await asyncio.wait_for(follower, 5)
    assert job.status == "stopped" and not list(tmp_path.iterdir())


@pytest.mark.parametrize("bad", ["../config", "20260101-..%2f..", "", "20260101-00000000000g"])
async def test_only_job_ids_are_read(tmp_path, bad):
    jobs = Jobs(tmp_path)
    assert not jobs.exists(bad) and not await jobs.delete(bad)
    with pytest.raises(KeyError):
        await read(jobs, bad)


def test_answers_to_the_refining_questions_make_another_question():
    assert question_key(ask()) == question_key(ask(answers={"When?": ""})) != question_key(ask(answers={"When?": "Summer"}))
    assert question_key(ask()) == question_key(ask(taste="likes cinema"))  # tastes drift: they don't make a new question


@pytest.fixture
def client(tmp_path, monkeypatch):
    async def run(req):
        yield {"type": "status", "message": req.taste}
        yield ANSWER

    monkeypatch.setattr(server, "jobs", Jobs(tmp_path / "history"))
    monkeypatch.setattr(server, "run_search", run)
    monkeypatch.setattr(clips, "ROOT", tmp_path)
    monkeypatch.setattr(clips, "source_config", lambda name: {})
    with TestClient(server.app, base_url="http://127.0.0.1:8765", headers={"Origin": "https://polluxgnr.github.io"}) as c:
        yield c


def lines(r):
    return [json.loads(x) for x in r.text.splitlines()]


def test_search_history_and_forget_over_http(client):
    first = lines(client.post("/api/search", json={"question": "Q?", "taste": "noir", "about": "films:1"}))
    assert [e["type"] for e in first] == ["job", "status", "answer"] and first[1]["message"] == "noir"
    second = lines(client.post("/api/search", json={"question": "q"}))
    assert second[0]["id"] == first[0]["id"] and second[0]["saved"]
    assert lines(client.post("/api/search", json={"question": "q", "fresh": True}))[0]["id"] != first[0]["id"]
    assert len(client.get("/api/jobs").json()["jobs"]) == 2 and len(client.get("/api/jobs?about=films:1").json()["jobs"]) == 1
    assert lines(client.get(f"/api/jobs/{first[0]['id']}"))[-1] == ANSWER
    assert client.delete(f"/api/jobs/{first[0]['id']}").json() == {"ok": True}
    assert client.get(f"/api/jobs/{first[0]['id']}").status_code == 404
    assert client.post("/api/search", json={"question": " "}).status_code == 400


def test_a_post_you_send_is_kept_once(client, tmp_path):
    post = {"url": "https://www.instagram.com/p/abc/", "title": "A place", "text": "Go early"}
    assert client.post("/api/clips", json=post).json() == {"ok": True, "replaced": False}
    assert client.post("/api/clips", json=post).json()["replaced"]
    kept = [json.loads(p.read_text(encoding="utf-8")) for p in (tmp_path / "data/imports/clips").iterdir()]
    assert len(kept) == 1 and kept[0][0]["author"] == "instagram.com" and kept[0][0]["text"] == "Go early"
    assert client.post("/api/clips", json={"url": "javascript:alert(1)", "text": "x"}).status_code == 400
    assert client.post("/api/clips", json={"url": "https://a.b/c"}).status_code == 400


@pytest.mark.parametrize("method, path", [("DELETE", "/api/jobs/20260101-000000000000"), ("POST", "/api/clips"), ("POST", "/api/search")])
def test_other_websites_are_refused(client, method, path):
    assert client.request(method, path, json={"question": "q", "url": "https://a.b", "text": "t"}, headers={"Origin": "https://evil.example"}).status_code == 403
