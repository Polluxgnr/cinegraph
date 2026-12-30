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
from .clips import save_clip
from .config import extra_hosts, load_config, read_profile, reload_config, write_profile
from .jobs import Jobs
from .llm import LEAST_CHARS, NO_MODEL, ContextTooLong, get_llm, LLMError, pick_model
from .models import SearchRequest
from .pipeline import clarify, run_search
from .sources import all_sources
from .sources.browser import BrowserManager
from .transcribe import parse_time, settings as transcribe_settings, transcribe, transcript_for_model

WEB = Path(__file__).parent / "web"
jobs = Jobs()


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
        resp.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, DELETE, OPTIONS"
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
    taste: str = ""
    about: str | None = None


class SearchAsk(SearchIn):
    fresh: bool = False  # search again even when the answer is already kept


class ClipIn(BaseModel):
    url: str
    text: str = ""
    title: str = ""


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
        "running": jobs.running,
        "address": f"https://{hosts[0]}" if (hosts := extra_hosts()) else None,  # how your other devices reach this PC
        "kept": len(jobs.history(limit=10_000)),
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
async def api_search(body: SearchAsk):
    """Starts a search and streams it. Closing the page leaves it running: GET /api/jobs/<id> picks it up again."""
    req = SearchRequest(**body.model_dump(exclude={"fresh"}))
    if not req.question.strip():
        return JSONResponse({"error": "Ask a question"}, status_code=400)
    job_id = None if body.fresh else jobs.again(req)
    return _lines(jobs.follow(job_id or jobs.start(req, run_search).id))


@app.get("/api/jobs")
def api_jobs(about: str | None = None, limit: int = 100):
    return {"jobs": jobs.history(about, max(1, min(limit, 500)))}


@app.get("/api/jobs/{job_id}")
async def api_job(job_id: str):
    if not jobs.exists(job_id):
        return JSONResponse({"error": "This search isn't kept here any more"}, status_code=404)
    return _lines(jobs.follow(job_id))


@app.delete("/api/jobs/{job_id}")
async def api_forget(job_id: str):
    return {"ok": await jobs.delete(job_id)}


@app.post("/api/clips")
def api_clip(body: ClipIn):
    """A post you were reading, sent here from your browser: kept on this PC and searched like your other imports."""
    try:
        return save_clip(body.url, body.title, body.text)
    except ValueError as e:
        return JSONResponse({"error": str(e)}, status_code=400)


def _lines(events):
    async def stream():
        async for event in events:
            yield json.dumps(event, ensure_ascii=False, default=str) + "\n"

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
        system = prompts.SUMMARIZE_TRANSCRIPT.format(language=language)
        room, out = await llm.room(system + (body.title or "")), None
        while out is None:
            text = transcript_for_model(body.segments, room)
            user = (f"Title: {body.title}\n\n" if body.title else "") + "Transcript:\n" + text
            try:
                out = await llm.chat_json(system, user, max_tokens=3000)
            except ContextTooLong:
                room = min(room, len(text)) // 2
                if room < LEAST_CHARS:
                    raise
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
    import socket
    import threading
    import webbrowser

    import uvicorn

    load_config()
    with socket.socket() as s:
        if s.connect_ex(("127.0.0.1", port)) == 0:  # started twice: the first one answers
            print(f"Something already answers at http://127.0.0.1:{port}. If it is Agora, there is nothing to do.")
            if open_browser:
                webbrowser.open(f"http://127.0.0.1:{port}")
            return
    if open_browser:
        threading.Timer(1.2, lambda: webbrowser.open(f"http://127.0.0.1:{port}")).start()
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")
