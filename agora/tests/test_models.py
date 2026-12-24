"""Which model answers, and the `claude` command as a model."""
import json

import pytest

from agora import llm
from agora.llm import LLMError, get_llm, pick_model, usable

CLAUDE = {"provider": "claude-code", "model": "sonnet"}
KEYED = {"provider": "openai", "base_url": "https://api.example/v1", "model": "m", "api_key_env": "SOME_KEY"}
LOCAL = {"provider": "openai", "base_url": "http://localhost:9/v1", "model": "qwen3:8b"}


def configure(monkeypatch, models, default="auto", commands=()):
    monkeypatch.setattr(llm, "load_config", lambda: {"default_model": default, "models": models})
    monkeypatch.setattr(llm.shutil, "which", lambda c: f"/bin/{c}" if c in commands else None)
    monkeypatch.delenv("SOME_KEY", raising=False)


def test_auto_takes_the_first_model_that_is_ready(monkeypatch):
    configure(monkeypatch, {"local": LOCAL, "keyed": KEYED, "claude-code": CLAUDE}, commands=("claude",))
    assert pick_model() == "claude-code"  # nothing listens locally, no key
    monkeypatch.setenv("SOME_KEY", "x")
    assert pick_model() == "keyed"


def test_a_chosen_model_is_respected(monkeypatch):
    configure(monkeypatch, {"keyed": KEYED}, default="keyed")
    assert pick_model() == "keyed"


def test_no_model_says_what_to_do(monkeypatch):
    configure(monkeypatch, {"local": LOCAL, "keyed": KEYED, "claude-code": CLAUDE})
    assert pick_model() is None
    with pytest.raises(LLMError, match="claude auth login"):
        get_llm()


def test_a_local_server_must_have_the_model(monkeypatch):
    class Reply:
        def json(self):
            return {"data": [{"id": "llama3:latest"}]}

    monkeypatch.setattr(llm.httpx, "get", lambda *a, **k: Reply())
    assert not usable("local", LOCAL)
    assert usable("local", {**LOCAL, "model": "llama3"})
    assert usable("lmstudio", {**LOCAL, "model": "local-model"})


class FakeProcess:
    def __init__(self, reply):
        self.reply = reply

    async def communicate(self, data):
        self.sent = data
        return self.reply, b""


async def ask(monkeypatch, reply):
    seen = {}

    async def spawn(*args, **kwargs):
        seen.update(args=args, env=kwargs["env"], process=FakeProcess(reply))
        return seen["process"]

    configure(monkeypatch, {"claude-code": CLAUDE}, commands=("claude",))
    monkeypatch.setenv("CLAUDECODE", "1")
    monkeypatch.setattr(llm.asyncio, "create_subprocess_exec", spawn)
    return await get_llm().chat("rules", "scraped text"), seen


async def test_claude_reads_scraped_text_without_any_tool(monkeypatch):
    text, seen = await ask(monkeypatch, json.dumps({"result": "hello", "is_error": False}).encode())
    args = seen["args"]
    assert text == "hello" and seen["process"].sent == b"scraped text"
    assert args[args.index("--tools") + 1] == "" and "--safe-mode" in args and "--strict-mcp-config" in args
    assert "CLAUDECODE" not in seen["env"]


async def test_signed_out_claude_says_how_to_sign_in(monkeypatch):
    reply = json.dumps({"is_error": True, "result": "Failed to authenticate: OAuth session expired"}).encode()
    with pytest.raises(LLMError, match="claude auth login"):
        await ask(monkeypatch, reply)
