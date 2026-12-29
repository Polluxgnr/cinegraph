"""Which model answers, and the `claude` command as a model."""
import json
from types import SimpleNamespace

import pytest

from agora import llm
from agora.llm import LLMError, get_llm, pick_model, usable

CLAUDE = {"provider": "claude-code", "model": "sonnet"}
KEYED = {"provider": "openai", "base_url": "https://api.example/v1", "model": "m", "api_key_env": "SOME_KEY"}
LOCAL = {"provider": "openai", "base_url": "http://localhost:9/v1", "model": "qwen3:8b"}


def configure(monkeypatch, models, default="auto", commands=(), signed=True):
    monkeypatch.setattr(llm, "load_config", lambda: {"default_model": default, "models": models})
    monkeypatch.setattr(llm.shutil, "which", lambda c: f"/bin/{c}" if c in commands else None)
    monkeypatch.setattr(llm, "signed_in", lambda exe: signed)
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


def test_a_signed_out_claude_is_not_ready(monkeypatch):
    configure(monkeypatch, {"claude-code": CLAUDE}, commands=("claude",), signed=False)
    assert pick_model() is None


@pytest.mark.parametrize("out, yes", [(b'{"loggedIn": true}', True), (b'{"loggedIn": false}', False), (b"", False), (b"[]", False)])
def test_asks_the_command_whether_it_is_signed_in(monkeypatch, out, yes):
    monkeypatch.delenv(llm.TOKEN, raising=False)
    monkeypatch.setattr(llm, "_signed_in", {})
    calls = []
    monkeypatch.setattr(llm.subprocess, "run", lambda *a, **k: calls.append(a) or SimpleNamespace(stdout=out))
    assert llm.signed_in("claude") is yes and llm.signed_in("claude") is yes
    assert len(calls) == 1  # kept a while: the site asks every few seconds
    monkeypatch.setenv(llm.TOKEN, "made-once")
    assert llm.signed_in("claude") and len(calls) == 1


def test_a_local_server_must_have_the_model(monkeypatch):
    class Reply:
        def json(self):
            return {"data": [{"id": "llama3:latest"}]}

    monkeypatch.setattr(llm.httpx, "get", lambda *a, **k: Reply())
    monkeypatch.setattr(llm, "listening", lambda base: True)
    assert not usable("local", LOCAL)
    assert usable("local", {**LOCAL, "model": "llama3"})
    assert usable("lmstudio", {**LOCAL, "model": "local-model"})


def test_a_closed_port_is_answered_fast_and_remembered(monkeypatch):
    monkeypatch.setattr(llm, "_quiet", {})
    calls = []

    def refuse(address, timeout):
        calls.append((address, timeout))
        raise ConnectionRefusedError

    monkeypatch.setattr(llm.socket, "create_connection", refuse)
    assert not llm.listening("http://localhost:11434/v1") and not llm.listening("http://localhost:11434/v1")
    assert calls == [(("localhost", 11434), 0.25)]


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
    monkeypatch.setenv(llm.TOKEN, "made-once")
    monkeypatch.setattr(llm.asyncio, "create_subprocess_exec", spawn)
    return await get_llm().chat("rules", "scraped text"), seen


async def test_claude_reads_scraped_text_without_any_tool(monkeypatch):
    text, seen = await ask(monkeypatch, json.dumps({"result": "hello", "is_error": False}).encode())
    args = seen["args"]
    assert text == "hello" and seen["process"].sent == b"scraped text"
    assert args[args.index("--tools") + 1] == "" and "--safe-mode" in args and "--strict-mcp-config" in args
    assert "CLAUDECODE" not in seen["env"] and seen["env"][llm.TOKEN] == "made-once"


async def test_signed_out_claude_says_how_to_sign_in(monkeypatch):
    reply = json.dumps({"is_error": True, "result": "Failed to authenticate: OAuth session expired"}).encode()
    with pytest.raises(LLMError, match="claude auth login"):
        await ask(monkeypatch, reply)
