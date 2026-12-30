"""A local model reads little at once (Ollama's 4,096 tokens): Agora sends what fits instead of failing."""
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from fastapi.testclient import TestClient

from agora import pipeline, server
from agora.llm import ChainLLM, ContextTooLong, LLM, LLMError, OpenAICompatible, http_error
from agora.models import Document, SearchRequest
from agora.sources.base import Source

# word for word what Ollama answers
REFUSAL = {"error": {"message": "the prompt is longer than the context length currently available to the model; shorten the prompt, "
                                "adjust the context length in settings, or use a model with a longer context length",
                     "type": "invalid_request_error", "param": None, "code": None}}
PLAN = {"format": "answer", "queries": {"fake": ["catacombs entrance"]}}


@pytest.fixture
def ollama():
    """A local server with a window: `window` tokens, told through /api/ps when `tells`."""
    class Handler(BaseHTTPRequestHandler):
        def reply(self, status, data):
            body = json.dumps(data).encode()
            self.send_response(status)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            s = self.server
            loaded = [{"name": "other:1b", "context_length": 99}, {"name": "gemma3:4b", "context_length": s.window}]
            self.reply(200, {"models": loaded}) if s.tells else self.reply(404, {"error": "unknown"})

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            system, user = (m["content"] for m in body["messages"])
            planning = "SOURCES\n\n" not in user
            if not planning:
                self.server.asked.append(len(user))
            if (len(system) + len(user)) / 3 > self.server.window:
                return self.reply(400, REFUSAL)
            answer = PLAN if planning else {"tldr": "By the green pavilion [1]", "answer_md": "See [1]."}
            self.reply(200, {"choices": [{"message": {"content": json.dumps(answer)}}]})

        def log_message(self, *a):
            pass

    httpd = HTTPServer(("127.0.0.1", 0), Handler)
    httpd.window, httpd.tells, httpd.asked = 4096, True, []
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield httpd
    httpd.shutdown()
    httpd.server_close()


def model(httpd, **cfg):
    return OpenAICompatible("local", {"base_url": f"http://127.0.0.1:{httpd.server_port}/v1", "model": "gemma3:4b", "context_chars": 30_000, "retries": 0, **cfg})


async def search(monkeypatch, llm):
    class Fake(Source):  # no name on the class: it stays out of the real registry
        async def search(self, query, limit):
            return [Document("fake", f"https://e.example/{i}", f"Catacombs entrance {i}", "The catacombs entrance is on the square. " * 100) for i in range(20)]

    source = Fake()
    source.name = source.label = "fake"
    monkeypatch.setattr(pipeline, "all_sources", lambda: {"fake": source})
    monkeypatch.setattr(pipeline, "get_llm", lambda name=None: llm)
    events = [e async for e in pipeline.run_search(SearchRequest(question="catacombs entrance paris", sources=["fake"]))]
    return events, [e for e in events if e["type"] == "sources"]


async def test_sends_what_the_window_holds_and_says_so(monkeypatch, ollama):
    events, lists = await search(monkeypatch, model(ollama))
    assert events[-1]["type"] == "done"
    assert len(ollama.asked) == 1 and len(lists) == 1  # right the first time
    kept = len(lists[0]["items"])
    assert 1 <= kept < 20
    assert any(f"room for {kept} of the 20 sources" in e.get("message", "") for e in events)


async def test_tries_smaller_when_the_server_does_not_tell_its_window(monkeypatch, ollama):
    ollama.tells = False
    events, lists = await search(monkeypatch, model(ollama))
    assert events[-1]["type"] == "done"
    assert ollama.asked == sorted(ollama.asked, reverse=True) and len(set(ollama.asked)) == len(ollama.asked) > 1  # never the same or longer again
    assert len(lists[-1]["items"]) < len(lists[0]["items"])  # the list shown is the one the answer cites


async def test_gives_up_with_advice_when_nothing_fits(monkeypatch, ollama):
    ollama.tells, ollama.window = False, 1000
    events, _ = await search(monkeypatch, model(ollama))
    assert events[-1]["type"] == "error" and "context length" in events[-1]["message"]


async def test_a_wide_window_changes_nothing(monkeypatch, ollama):
    ollama.window = 131_072
    llm = model(ollama)
    assert await llm.room("x" * 3000) == 30_000
    events, _ = await search(monkeypatch, llm)
    assert events[-1]["type"] == "done" and not any("room for" in e.get("message", "") for e in events)


async def test_hosted_models_are_not_asked_for_a_window():
    llm = OpenAICompatible("groq", {"base_url": "https://api.example/v1", "model": "m", "context_chars": 60_000})
    assert await llm.window() is None and await llm.room("s") == 60_000


def test_only_a_length_refusal_means_send_less():
    assert isinstance(http_error("local", 400, json.dumps(REFUSAL)), ContextTooLong)
    assert isinstance(http_error("claude", 400, "prompt is too long: 210000 tokens > 200000 maximum"), ContextTooLong)
    for status, text in ((400, "unknown field response_format"), (500, "context length"), (404, "model not found")):
        assert not isinstance(http_error("local", status, text), ContextTooLong)


async def test_a_chain_passes_the_refusal_on():
    class Small(LLM):
        async def chat(self, *a, **k):
            raise ContextTooLong("too long")

    class Down(LLM):
        async def chat(self, *a, **k):
            raise LLMError("offline")

    with pytest.raises(ContextTooLong):
        await ChainLLM([Small("a", {}), Down("b", {})]).chat("s", "u")


@pytest.mark.parametrize(("window", "status"), [(4096, 200), (400, 502)])
def test_a_long_transcript_is_thinned_to_fit(monkeypatch, window, status):
    """The summary of a long video follows the same rule: smaller until it fits, then a clear refusal."""
    sent = []

    class Refusing(LLM):
        async def chat(self, system, user, max_tokens=8000, json_mode=False):
            sent.append(len(user))
            if len(sent) > 20:
                raise AssertionError("endless loop")
            if (len(system) + len(user)) / 3 > window:
                raise ContextTooLong("local: HTTP 400 prompt is too long")
            return json.dumps({"summary": "S", "key_points": []})

    monkeypatch.setattr(server, "get_llm", lambda name=None: Refusing("local", {"context_chars": 30_000}))
    segments = [{"start": i, "end": i + 1, "text": "Bonjour tout le monde " * 3} for i in range(2000)]
    r = TestClient(server.app, base_url="http://127.0.0.1:8765").post("/api/summarize", json={"segments": segments})
    assert r.status_code == status, r.text
    assert len(sent) > 1 and sent == sorted(sent, reverse=True)
