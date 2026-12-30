"""The model slot. Two providers cover nearly everything:

- "openai": any OpenAI-compatible endpoint. Ollama, LM Studio, llama.cpp, vLLM (local, free)
  and OpenRouter, Groq, Gemini, Mistral, OpenAI (hosted).
- "anthropic": Claude through the official SDK.
- "claude-code": the `claude` command already signed in on your PC (uses your Claude plan, no key).

Add a provider by subclassing LLM and registering it in PROVIDERS.
"""
from __future__ import annotations

import asyncio
import json
import os
import re
import shutil
import socket
import subprocess
import tempfile
import time
from typing import Any
from urllib.parse import urlsplit

import httpx

from .config import load_config


class LLMError(RuntimeError):
    pass


class ContextTooLong(LLMError):
    """The prompt doesn't fit in what the model can read at once: send less."""


_TOO_LONG = re.compile(r"context[ _-]?(length|window|size)|n_ctx|prompt is too long|too many tokens", re.I)
CHARS_PER_TOKEN = 3  # on the careful side: French and links take more tokens than plain English
ANSWER_TOKENS = 1500  # kept free for the answer, which shares the window with the question
LEAST_CHARS = 1500  # below this there is no room for even one source


def http_error(name: str, status: int, text: str) -> LLMError:
    kind = ContextTooLong if status in (400, 413) and _TOO_LONG.search(text) else LLMError
    return kind(f"{name}: HTTP {status} {text[:300]}")


class LLM:
    def __init__(self, name: str, cfg: dict[str, Any]):
        self.name = name
        self.cfg = cfg
        self.model = cfg.get("model", "")
        # How much scraped text we may feed this model in one go (characters, not tokens).
        self.context_chars = int(cfg.get("context_chars", 40_000))

    def api_key(self) -> str:
        if self.cfg.get("api_key"):
            return self.cfg["api_key"]
        env = self.cfg.get("api_key_env")
        return os.environ.get(env, "") if env else ""

    async def chat(self, system: str, user: str, max_tokens: int = 8000, json_mode: bool = False) -> str:
        raise NotImplementedError

    async def window(self) -> int | None:
        """How many tokens the model reads at once, question and answer together, when it says so."""
        return None

    async def room(self, system: str) -> int:
        """How many characters of sources fit next to these instructions."""
        window = await self.window()
        if not window:
            return self.context_chars
        return max(LEAST_CHARS, min(self.context_chars, (window - ANSWER_TOKENS) * CHARS_PER_TOKEN - len(system)))

    async def chat_json(self, system: str, user: str, max_tokens: int = 8000) -> dict[str, Any]:
        """Ask for JSON, tolerate the usual local-model mess (fences, prose around it), retry once."""
        text = await self.chat(system, user, max_tokens=max_tokens, json_mode=True)
        try:
            return extract_json(text)
        except ValueError:
            fix = await self.chat(
                "You repair malformed JSON. Reply with the corrected JSON object only.",
                text[-12_000:], max_tokens=max_tokens, json_mode=True,
            )
            return extract_json(fix)


class OpenAICompatible(LLM):
    async def window(self):
        """Ollama loads a model with 4,096 tokens on most PCs, whatever the model could read, and says so once it is loaded."""
        base = self.cfg.get("base_url", "http://localhost:11434/v1").rstrip("/")
        if urlsplit(base).hostname not in ("localhost", "127.0.0.1"):
            return None
        try:
            async with httpx.AsyncClient(timeout=3) as client:
                loaded = (await client.get(f"{base.removesuffix('/v1')}/api/ps")).json()["models"]
            return next((int(m["context_length"]) for m in loaded if m["name"].startswith(self.model)), None)
        except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
            return None  # another local server, or an older Ollama

    async def chat(self, system, user, max_tokens=8000, json_mode=False):
        base = self.cfg.get("base_url", "http://localhost:11434/v1").rstrip("/")
        body: dict[str, Any] = {
            "model": self.model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            "max_tokens": max_tokens,
        }
        if "temperature" in self.cfg:
            body["temperature"] = self.cfg["temperature"]
        if json_mode and self.cfg.get("json_mode", True):
            body["response_format"] = {"type": "json_object"}
        body.update(self.cfg.get("extra_body", {}))  # provider-specific knobs, e.g. OpenRouter's reasoning switch
        headers = {"Authorization": f"Bearer {self.api_key()}"} if self.api_key() else {}
        async with httpx.AsyncClient(timeout=self.cfg.get("timeout", 600)) as client:
            for attempt in range(int(self.cfg.get("retries", 4)) + 1):
                try:
                    r = await client.post(f"{base}/chat/completions", json=body, headers=headers)
                except httpx.TransportError as e:
                    if attempt >= int(self.cfg.get("retries", 4)):
                        raise LLMError(f"{self.name}: connection failed: {e}") from e
                    await asyncio.sleep(2 ** attempt)
                    continue
                if r.status_code == 400 and "response_format" in body and not _TOO_LONG.search(r.text):
                    body.pop("response_format")  # endpoint doesn't do JSON mode; prompt asks for JSON anyway
                    continue
                # Free hosted models are often rate-limited or overloaded for a few seconds: wait and retry.
                if r.status_code in (429, 500, 502, 503, 504) and attempt < int(self.cfg.get("retries", 4)):
                    wait = r.headers.get("retry-after", "")
                    await asyncio.sleep(min(float(wait), 60) if wait.replace(".", "").isdigit() else 3 * 2 ** attempt)
                    continue
                break
        if r.status_code >= 400:
            raise http_error(self.name, r.status_code, r.text)
        data = r.json()
        if "choices" not in data:  # some gateways return errors with HTTP 200
            raise LLMError(f"{self.name}: {str(data.get('error', data))[:300]}")
        choice = data["choices"][0]
        text = strip_think(choice["message"].get("content") or "")
        if not text:
            raise LLMError(f"{self.name}: empty reply (finish_reason={choice.get('finish_reason')}). "
                           "Reasoning models sometimes do this; try extra_body = { reasoning = { enabled = false } }")
        return text


class Anthropic(LLM):
    async def chat(self, system, user, max_tokens=8000, json_mode=False):
        try:
            import anthropic
        except ImportError as e:
            raise LLMError("pip install anthropic to use Claude") from e
        client = anthropic.AsyncAnthropic(api_key=self.api_key() or None)
        kwargs: dict[str, Any] = dict(
            model=self.model or "claude-opus-5-5",
            max_tokens=max_tokens,
            system=system,
            messages=[{"role": "user", "content": user}],
            output_config={"effort": self.cfg.get("effort", "medium")},
        )
        try:
            if self.cfg.get("fallbacks", True):
                # If a safety classifier declines (e.g. security topics), the API retries on a
                # fallback model inside the same call instead of returning nothing.
                resp = await client.beta.messages.create(
                    betas=["server-side-fallback-2026-07-01"],
                    extra_body={"fallbacks": "default"},
                    **kwargs,
                )
            else:
                resp = await client.messages.create(**kwargs)
        except anthropic.APIStatusError as e:
            raise http_error(self.name, e.status_code, str(e)) from e
        except anthropic.APIConnectionError as e:
            raise LLMError(f"{self.name}: connection failed: {e}") from e
        if resp.stop_reason == "refusal":
            raise LLMError(f"{self.name}: the model declined this request")
        return "".join(b.text for b in resp.content if b.type == "text")


TOKEN = "CLAUDE_CODE_OAUTH_TOKEN"  # made once by `claude setup-token`
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)  # Agora runs without a console: a command it starts must not open one
_signed_in: dict[str, tuple[float, bool]] = {}


def _claude_env() -> dict[str, str]:
    """Started from inside a Claude Code session, the command would try to join it: only your own token goes through."""
    return {k: v for k, v in os.environ.items() if k == TOKEN or not k.startswith(("CLAUDE", "ANTHROPIC_BASE_URL"))}


def signed_in(command: str) -> bool:
    """Is the `claude` command signed in? Asking takes a second or two, so the answer is kept a while."""
    if os.environ.get(TOKEN):
        return True
    at, yes = _signed_in.get(command, (0.0, False))
    if time.time() - at < (600 if yes else 60):
        return yes
    try:
        out = subprocess.run([command, "auth", "status"], capture_output=True, timeout=20, env=_claude_env(), creationflags=NO_WINDOW).stdout
        yes = bool(json.loads(out).get("loggedIn"))
    except (OSError, ValueError, AttributeError, subprocess.TimeoutExpired):
        yes = False
    _signed_in[command] = (time.time(), yes)
    return yes


class ClaudeCode(LLM):
    """The `claude` command in print mode. It reads scraped text, so it runs with nothing to act with: no tools, none of
    your settings, plugins or MCP servers, and an empty folder to work in."""

    async def chat(self, system, user, max_tokens=8000, json_mode=False):
        exe = shutil.which(self.cfg.get("command", "claude"))
        if not exe:
            raise LLMError(f"{self.name}: the `claude` command isn't installed (https://claude.com/claude-code)")
        # started from inside a Claude Code session, it would try to join that session
        env = _claude_env()
        with tempfile.TemporaryDirectory(prefix="agora-", ignore_cleanup_errors=True) as empty:
            proc = await asyncio.create_subprocess_exec(
                exe, "-p", "--model", self.model or "sonnet", "--tools", "", "--safe-mode", "--strict-mcp-config",
                "--no-session-persistence", "--output-format", "json", "--system-prompt", system,
                stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE, cwd=empty, env=env,
                creationflags=NO_WINDOW)
            try:
                out, err = await asyncio.wait_for(proc.communicate(user.encode("utf-8")), self.cfg.get("timeout", 300))
            except asyncio.TimeoutError as e:
                proc.kill()
                raise LLMError(f"{self.name}: no answer in time") from e
        try:
            reply = json.loads(out.decode("utf-8", "replace"))
        except ValueError as e:
            raise LLMError(f"{self.name}: {(err or out).decode('utf-8', 'replace').strip()[:300] or 'no reply'}") from e
        text = str(reply.get("result") or "")
        if reply.get("is_error"):
            if re.search(r"authenticat|log ?in|OAuth|API key", text, re.I):
                _signed_in.clear()
                raise LLMError("Claude is signed out on this PC. Open a terminal, run `claude auth login`, then ask again.")
            raise LLMError(f"{self.name}: {text[:300]}")
        if not text.strip():
            raise LLMError(f"{self.name}: empty reply")
        return text


PROVIDERS: dict[str, type[LLM]] = {"openai": OpenAICompatible, "anthropic": Anthropic, "claude-code": ClaudeCode}


class ChainLLM(LLM):
    """A model plus backups (`fallbacks = ["other", ...]` in config). Each call tries them in order,
    so a rate-limited or misbehaving free model doesn't sink the whole search."""

    def __init__(self, members: list[LLM]):
        super().__init__(members[0].name, members[0].cfg)
        self.members = members
        # Size the context for the smallest member, since any of them may end up writing the answer.
        self.context_chars = min(m.context_chars for m in members)
        self.used: list[str] = []

    async def _try(self, method: str, *args, **kwargs):
        errors, too_long = [], False
        for m in self.members:
            try:
                out = await getattr(m, method)(*args, **kwargs)
                self.used.append(m.name)
                return out
            except (LLMError, ValueError, json.JSONDecodeError) as e:
                errors.append(f"{m.name}: {str(e)[:150]}")
                too_long = too_long or isinstance(e, ContextTooLong)
        raise (ContextTooLong if too_long else LLMError)("all models failed: " + " | ".join(errors))

    async def room(self, system):
        return min([await m.room(system) for m in self.members])

    async def chat(self, system, user, max_tokens=8000, json_mode=False):
        return await self._try("chat", system, user, max_tokens=max_tokens, json_mode=json_mode)

    async def chat_json(self, system, user, max_tokens=8000):
        return await self._try("chat_json", system, user, max_tokens=max_tokens)


def _build(name: str, models: dict[str, Any]) -> LLM:
    if name not in models:
        raise LLMError(f"Unknown model '{name}'. Configured: {', '.join(models)}")
    mcfg = models[name]
    provider = PROVIDERS.get(mcfg.get("provider", "openai"))
    if not provider:
        raise LLMError(f"Unknown provider '{mcfg.get('provider')}' for model '{name}'")
    return provider(name, mcfg)


_quiet: dict[str, float] = {}


def listening(base: str) -> bool:
    """Is a program there at all? Windows takes two seconds to refuse a connection to a closed port, and the site asks often."""
    if time.time() - _quiet.get(base, 0) < 30:
        return False
    url = urlsplit(base)
    try:
        with socket.create_connection((url.hostname or "127.0.0.1", url.port or 80), timeout=0.25):
            return True
    except OSError:
        _quiet[base] = time.time()
        return False


def usable(name: str, cfg: dict[str, Any]) -> bool:
    """Can this model answer right now: its key is set, its local server is up with the model, its command is signed in."""
    if cfg.get("provider") == "claude-code":
        exe = shutil.which(cfg.get("command", "claude"))
        return exe is not None and signed_in(exe)
    base = cfg.get("base_url", "")
    if "localhost" in base or "127.0.0.1" in base:
        if not listening(base):
            return False
        try:
            r = httpx.get(f"{base.rstrip('/')}/models", timeout=1.5)
            ids = [m.get("id", "") for m in r.json().get("data") or []]
        except (httpx.HTTPError, ValueError, AttributeError):
            return False
        return any(i.startswith(cfg.get("model", "")) for i in ids) or (bool(ids) and cfg.get("model") == "local-model")
    return bool(cfg.get("api_key") or os.environ.get(cfg.get("api_key_env", ""), ""))


NO_MODEL = ("Agora has nothing to write its answers with yet. Easiest: sign in to Claude in a terminal (`claude auth login`), "
            "or install Ollama and run `ollama pull qwen3:8b`. The README lists the other choices.")


def pick_model() -> str | None:
    """`default_model = "auto"`: the first model of the config that can answer right now."""
    cfg = load_config()
    name = cfg.get("default_model") or "auto"
    if name != "auto":
        return name
    return next((n for n, m in cfg["models"].items() if usable(n, m)), None)


def get_llm(name: str | None = None) -> LLM:
    cfg = load_config()
    models = cfg["models"]
    if not models:
        raise LLMError("No models configured. Add one under [models.<name>] in config.toml.")
    name = name if name and name != "auto" else pick_model()
    if not name:
        raise LLMError(NO_MODEL)
    primary = _build(name, models)
    backups = primary.cfg.get("fallbacks")
    if isinstance(backups, list) and backups:  # (Claude's `fallbacks = true` is its own server-side switch)
        return ChainLLM([primary] + [_build(b, models) for b in backups if b != name])
    return primary


# ---------- helpers ----------

_THINK = re.compile(r"<think>.*?</think>", re.S)


def strip_think(text: str) -> str:
    """Reasoning models (Qwen3, DeepSeek-R1...) wrap their reasoning in <think> tags."""
    return _THINK.sub("", text).strip()


def extract_json(text: str) -> dict[str, Any]:
    text = strip_think(text)
    fence = re.search(r"```(?:json)?\s*(.*?)```", text, re.S)
    if fence:
        text = fence.group(1)
    start = text.find("{")
    if start < 0:
        raise ValueError("no JSON object in model output")
    depth, in_str, esc = 0, False, False
    for i in range(start, len(text)):
        c = text[i]
        if in_str:
            if esc:
                esc = False
            elif c == "\\":
                esc = True
            elif c == '"':
                in_str = False
        elif c == '"':
            in_str = True
        elif c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return json.loads(text[start : i + 1])
    raise ValueError("unterminated JSON object in model output")
