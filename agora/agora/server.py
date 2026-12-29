"""Local web server: the interface plus a small JSON API. Listens on 127.0.0.1 only; Tailscale may hand it requests
from your other devices."""
from __future__ import annotations

import json
import tempfile
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, Form, UploadFile
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel

from . import prompts
from .config import extra_hosts, load_config, read_profile, reload_config, write_profile
from .llm import NO_MODEL, get_llm, LLMError, pick_model
from .models import SearchRequest
from .pipeline import clarify, run_search
from .sources import all_sources
from .sources.browser import BrowserManager
from .transcribe import parse_time, settings as transcribe_settings, transcribe, transcript_for_model

WEB = Path(__file__).parent / "web"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    yield
    await BrowserManager.close()


app = FastAPI(title="agora", lifespan=lifespan)
# Only this PC may talk to it by name: a website whose domain is re-pointed at 127.0.0.1 ("DNS rebinding") would
# otherwise reach the API as if it were the page itself and run searches or rewrite your profile.
# config.toml names the others: this PC as Tailscale calls it, so the phone can ask too.
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "[::1]", *extra_hosts()])

# CineGraph (your taste app on GitHub Pages) may ask questions from the browser; nothing else may.
# Chrome asks public pages for permission before they reach 127.0.0.1 ("local network access"), and the
# preflight must say private-network requests are welcome.
ALLOWED_ORIGINS = {"https://polluxgnr.github.io", "http://localhost:3000", "http://127.0.0.1:4321"}


@app.middleware("http")
async def cors(request, call_next):
    from fastapi.responses import Response

    origin = request.headers.get("origin")
    ok = origin in ALLOWED_ORIGINS
    if origin and not ok and request.method not in ("GET", "HEAD", "OPTIONS") and origin not in {f"{s}://{request.headers.get('host')}" for s in ("http", "https")}:
        # without this header check any website could still send a form: it can't read the answer, but the work would run
        return JSONResponse({"error": "This page may not use Agora"}, status_code=403)
    if request.method == "OPTIONS" and ok:
        resp = Response(status_code=204)
    else:
        resp = await call_next(request)
    if ok:
        resp.headers["Access-Control-Allow-Origin"] = origin
        resp.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, OPTIONS"
        resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
        resp.headers["Access-Control-Allow-Private-Network"] = "true"
        resp.headers["Vary"] = "Origin"
    return resp


class ClarifyIn(BaseModel):
    question: str
    model: str | None = None


class SearchIn(BaseModel):
    question: str
    answers: dict[str, str] = {}
    sources: list[str] | None = None
    mode: str = "standard"
    model: str | None = None


class SummarizeIn(BaseModel):
    segments: list[dict[str, Any]]
    title: str = ""
    lang: str | None = None   # language to write the summary in ("fr", "en"...); default: the transcript's
    model: str | None = None


class ProfileIn(BaseModel):
    text: str


@app.get("/")
def index():
    return FileResponse(WEB / "index.html")


@app.get("/api/meta")
def meta() -> dict[str, Any]:
    cfg = reload_config()
    ready = pick_model()
    return {
        "ready": ready,  # the model that would answer now, or null with what to do about it
        **({} if ready else {"hint": NO_MODEL}),
        "models": [{"name": n, "provider": m.get("provider", "openai"), "model": m.get("model", "")}
                   for n, m in cfg["models"].items()],
        "default_model": cfg.get("default_model"),
        "modes": list(cfg["search"].get("modes", {}).keys()) or ["quick", "standard", "deep"],
        "sources": [s.info() for s in all_sources(refresh=True).values()],
        "profile": read_profile(),
    }


@app.post("/api/clarify")
async def api_clarify(body: ClarifyIn):
    try:
        return await clarify(body.question, body.model)
    except LLMError as e:
        return JSONResponse({"error": str(e)}, status_code=502)
    except Exception as e:
        return JSONResponse({"error": f"{type(e).__name__}: {e}"}, status_code=500)


@app.post("/api/search")
async def api_search(body: SearchIn):
    req = SearchRequest(**body.model_dump())

    async def stream():
        try:
            async for event in run_search(req):
                yield json.dumps(event, ensure_ascii=False, default=str) + "\n"
        except Exception as e:
            yield json.dumps({"type": "error", "message": f"{type(e).__name__}: {e}"}) + "\n"

    return StreamingResponse(stream(), media_type="application/x-ndjson")


def _ndjson(events):
    async def stream():
        try:
            async for event in events:
                yield json.dumps(event, ensure_ascii=False, default=str) + "\n"
        except Exception as e:
            yield json.dumps({"type": "error", "message": f"{type(e).__name__}: {e}"}) + "\n"
        yield json.dumps({"type": "done"}) + "\n"

    return StreamingResponse(stream(), media_type="application/x-ndjson")


@app.post("/api/transcribe")
async def api_transcribe(file: UploadFile | None = File(None), url: str | None = Form(None),
                         captions: bool | None = Form(None), language: str | None = Form(None)):
    """An uploaded audio/video file, or a link. Streams progress, then the timestamped transcript."""
    path = None
    if file is not None and file.filename:
        limit = int(transcribe_settings()["max_upload_mb"]) * 1024 * 1024
        suffix = Path(file.filename).suffix[:10]
        with tempfile.NamedTemporaryFile(prefix="agora-upload-", suffix=suffix, delete=False) as out:
            path = Path(out.name)
            size = 0
            while chunk := await file.read(1 << 20):
                size += len(chunk)
                if size > limit:
                    out.close()
                    path.unlink(missing_ok=True)
                    return JSONResponse({"error": f"File over {limit >> 20} MB (max_upload_mb in config.toml)"}, status_code=413)
                out.write(chunk)
    elif not (url or "").strip():
        return JSONResponse({"error": "Send a file or a url"}, status_code=400)
    return _ndjson(transcribe(file=path, url=None if path else (url or "").strip(),
                              filename=file.filename if (path and file) else None,
                              captions=captions, language=language or None))


@app.post("/api/summarize")
async def api_summarize(body: SummarizeIn):
    """A transcript's summary and key points, written by the configured model."""
    try:
        llm = get_llm(body.model)
        language = {"fr": "French", "en": "English", "es": "Spanish", "de": "German", "it": "Italian"}.get(
            (body.lang or "").split("-")[0], body.lang or "the transcript's language")
        text = transcript_for_model(body.segments, max(4000, llm.context_chars - 2000))
        user = (f"Title: {body.title}\n\n" if body.title else "") + "Transcript:\n" + text
        out = await llm.chat_json(prompts.SUMMARIZE_TRANSCRIPT.format(language=language), user, max_tokens=3000)
        points = [{"t": parse_time(p.get("t")), "point": str(p.get("point", "")).strip()}
                  for p in out.get("key_points") or [] if isinstance(p, dict) and p.get("point")]
        return {"summary": str(out.get("summary", "")).strip(), "key_points": points, "model": llm.name}
    except LLMError as e:
        return JSONResponse({"error": str(e)}, status_code=502)
    except Exception as e:
        return JSONResponse({"error": f"{type(e).__name__}: {e}"}, status_code=500)


@app.put("/api/profile")
def api_profile(body: ProfileIn):
    write_profile(body.text)
    return {"ok": True}


def serve(port: int = 8765, open_browser: bool = True) -> None:
    import threading
    import webbrowser

    import uvicorn

    load_config()
    if open_browser:
        threading.Timer(1.2, lambda: webbrowser.open(f"http://127.0.0.1:{port}")).start()
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")
