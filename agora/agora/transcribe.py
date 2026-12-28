"""Video and audio to text, free and on your PC.

- A YouTube link: the video's own captions first (uploaded ones, then YouTube's automatic ones in the
  video's language). Nothing is downloaded but the caption track.
- Anything else (an uploaded file, a YouTube video without captions, any public page yt-dlp can read):
  the audio goes through faster-whisper, an open Whisper model running on the CPU.

Progress is streamed as events, like a search:
  {"type": "status", "message"}            what it is doing
  {"type": "progress", "done", "total"}    seconds of audio transcribed (or bytes downloaded, "unit": "bytes")
  {"type": "segment", "start", "end", "text"}
  {"type": "transcript", ...}              the whole result (see `_result`)
  {"type": "error", "message"} / {"type": "done"}

DRM-protected, paid, members-only and private videos are refused, never worked around.
"""
from __future__ import annotations

import asyncio
import ipaddress
import json
import re
import shutil
import socket
import tempfile
import threading
from functools import lru_cache
from pathlib import Path
from typing import Any, AsyncIterator, Callable
from urllib.parse import urlsplit

from .config import load_config

DEFAULTS: dict[str, Any] = {
    "model": "small",          # tiny | base | small | medium | large-v3 | turbo (= large-v3-turbo)
    "device": "cpu",           # "cuda" with an NVIDIA GPU and CUDA libraries
    "compute_type": "int8",    # int8 is the fast choice on a CPU
    "beam_size": 5,            # 1 is ~2x faster, slightly less accurate
    "vad_filter": True,        # skip silences (faster, fewer invented words)
    "captions_first": True,    # use a YouTube video's own captions when it has them
    "max_upload_mb": 4096,
}

YOUTUBE_ID = re.compile(r"(?:youtube(?:-nocookie)?\.com/(?:watch\?(?:.*&)?v=|embed/|shorts/|live/|v/)|youtu\.be/)([\w-]{11})")
REFUSED_AVAILABILITY = {"premium_only": "paid", "subscriber_only": "members-only", "needs_auth": "sign-in only", "private": "private"}

# One transcription at a time: whisper already uses every CPU core.
_LOCK = asyncio.Lock()


class TranscribeError(RuntimeError):
    pass


def settings() -> dict[str, Any]:
    return {**DEFAULTS, **load_config().get("transcribe", {})}


def youtube_id(url: str) -> str | None:
    m = YOUTUBE_ID.search(url or "")
    return m.group(1) if m else None


# ---------------------------------------------------------------- captions

def pick_caption_track(info: dict[str, Any]) -> tuple[str, str, list[dict]] | None:
    """(language, "uploaded" | "automatic", formats) for the best caption track in the video's own
    language, or None. YouTube's automatic captions list a machine translation into every language;
    the original one is the "-orig" track (or the video's language)."""
    manual = {k: v for k, v in (info.get("subtitles") or {}).items() if k != "live_chat" and v}
    auto = {k: v for k, v in (info.get("automatic_captions") or {}).items() if v}
    lang = info.get("language")
    if not lang:
        orig = next((k for k in auto if k.endswith("-orig")), None)
        lang = orig[: -len("-orig")] if orig else None

    def find(tracks: dict, *names: str | None):
        for n in names:
            if n and n in tracks:
                return n
        if lang:  # "en-US", "en-GB"... when the video says "en"
            return next((k for k in tracks if k.split("-")[0] == lang and not k.endswith("-orig")), None)
        return None

    if (k := find(manual, lang)):
        return k, "uploaded", manual[k]
    if (k := find(auto, f"{lang}-orig" if lang else "", lang)):
        return k.removesuffix("-orig"), "automatic", auto[k]
    if manual:  # uploaded captions in some other language beat a machine translation
        k = next(iter(manual))
        return k, "uploaded", manual[k]
    return None


def parse_json3(raw: str | bytes) -> list[dict]:
    """YouTube's json3 caption format -> [{"start", "end", "text"}] in seconds."""
    data = json.loads(raw)
    out: list[dict] = []
    for ev in data.get("events") or []:
        segs = ev.get("segs")
        if not segs:
            continue
        text = re.sub(r"\s+", " ", "".join(s.get("utf8", "") for s in segs)).strip()
        if not text:
            continue
        start = ev.get("tStartMs", 0) / 1000
        end = start + ev.get("dDurationMs", 0) / 1000
        out.append({"start": round(start, 2), "end": round(end, 2), "text": text})
    # Automatic captions roll: each line is shown until the next one starts.
    for a, b in zip(out, out[1:]):
        if a["end"] > b["start"]:
            a["end"] = b["start"]
    return out


def parse_vtt(raw: str) -> list[dict]:
    """WebVTT -> segments (a fallback when a track has no json3 version)."""
    out = []
    for block in re.split(r"\n\s*\n", raw.replace("\r", "")):
        m = re.search(r"(\d+:)?(\d+):(\d+)[.,](\d+)\s*-->\s*(\d+:)?(\d+):(\d+)[.,](\d+)", block)
        if not m:
            continue
        g = m.groups()
        t = lambda h, mi, s, ms: int((h or "0:")[:-1]) * 3600 + int(mi) * 60 + int(s) + int(ms) / 1000  # noqa: E731
        lines = block[m.end():].strip().splitlines()
        text = re.sub(r"<[^>]+>", "", " ".join(lines)).strip()
        if text and (not out or out[-1]["text"] != text):
            out.append({"start": round(t(*g[:4]), 2), "end": round(t(*g[4:]), 2), "text": text})
    return out


def _ydl(opts: dict | None = None):
    import yt_dlp

    return yt_dlp.YoutubeDL({"quiet": True, "no_warnings": True, "noplaylist": True, **(opts or {})})


def video_info(url: str) -> dict[str, Any]:
    """Title, duration, captions... without downloading the video."""
    from yt_dlp.utils import DownloadError

    with _ydl({"skip_download": True}) as y:
        try:
            return dict(y.sanitize_info(y.extract_info(url, download=False)) or {})
        except DownloadError as e:
            raise TranscribeError(_clean_ydl_error(e)) from e


def check_public(url: str) -> None:
    """A link is opened from this PC: never let one reach the PC itself, the router or the home network."""
    try:
        host = urlsplit(url).hostname or ""
        found = {a[4][0].split("%")[0] for a in socket.getaddrinfo(host, None)}
    except ValueError as e:
        raise TranscribeError("This link isn't valid.") from e
    except OSError:
        return  # unknown name: yt-dlp says so better
    if any(not ipaddress.ip_address(ip).is_global for ip in found):
        raise TranscribeError("This link points at a private address; only public pages are read.")


def check_allowed(info: dict[str, Any]) -> None:
    if info.get("_has_drm") or info.get("has_drm"):
        raise TranscribeError("This video is DRM-protected; it can't be transcribed.")
    why = REFUSED_AVAILABILITY.get(info.get("availability") or "")
    if why:
        raise TranscribeError(f"This video is {why}; only public videos are transcribed.")
    if info.get("is_live"):
        raise TranscribeError("This is a live stream; transcribe it once it has ended.")


def fetch_captions(url: str, info: dict[str, Any]) -> tuple[str, str, list[dict]] | None:
    picked = pick_caption_track(info)
    if not picked:
        return None
    lang, kind, formats = picked
    by_ext = {f.get("ext"): f for f in formats if f.get("url")}
    fmt = by_ext.get("json3") or by_ext.get("vtt")
    if not fmt:
        return None
    with _ydl() as y:  # yt-dlp's own client: same headers and tokens YouTube expects
        raw = y.urlopen(fmt["url"]).read()
    segs = parse_json3(raw) if fmt.get("ext") == "json3" else parse_vtt(raw.decode("utf-8", "replace"))
    return (lang, kind, segs) if segs else None


def _clean_ydl_error(e: Exception) -> str:
    msg = re.sub(r"\x1b\[[0-9;]*m", "", str(e)).replace("ERROR: ", "")
    if "DRM" in msg:
        return "This video is DRM-protected; it can't be transcribed."
    return msg[:300]


# ---------------------------------------------------------------- audio

def download_audio(url: str, folder: Path, on_progress: Callable[[int, int], None]) -> Path:
    """The audio track alone (no ffmpeg needed: whisper decodes m4a/webm/mp4 itself)."""
    from yt_dlp.utils import DownloadError

    def hook(d):
        if d.get("status") == "downloading":
            on_progress(int(d.get("downloaded_bytes") or 0), int(d.get("total_bytes") or d.get("total_bytes_estimate") or 0))

    opts = {"format": "bestaudio/best", "outtmpl": str(folder / "audio.%(ext)s"), "progress_hooks": [hook],
            "allow_unplayable_formats": False}
    with _ydl(opts) as y:
        try:
            info = y.extract_info(url, download=True) or {}
        except DownloadError as e:
            raise TranscribeError(_clean_ydl_error(e)) from e
    files = [p for p in folder.glob("audio.*") if not p.name.endswith(".part")]
    if not files:
        raise TranscribeError(f"Couldn't get the audio of {info.get('title') or url}.")
    return files[0]


@lru_cache(maxsize=2)
def load_model(size: str, device: str, compute_type: str):
    from faster_whisper import WhisperModel

    return WhisperModel(size, device=device, compute_type=compute_type)


def decode_audio(path: Path, rate: int = 16000):
    """Any file FFmpeg reads (video or audio) -> 16 kHz mono float32, through PyAV's bundled FFmpeg.
    Done here rather than in faster-whisper, whose own decoder breaks on recent PyAV releases."""
    import av
    import numpy as np

    chunks = []
    try:
        with av.open(str(path)) as container:
            if not container.streams.audio:
                raise TranscribeError("This file has no sound track.")
            resampler = av.AudioResampler(format="s16", layout="mono", rate=rate)
            for frame in container.decode(audio=0):
                for out in resampler.resample(frame):
                    chunks.append(out.to_ndarray().reshape(-1))
            for out in resampler.resample(None):
                chunks.append(out.to_ndarray().reshape(-1))
    except av.error.FFmpegError as e:
        raise TranscribeError(f"Couldn't read this file as audio or video ({e}).") from e
    if not chunks:
        raise TranscribeError("No sound found in this file.")
    return np.concatenate(chunks).astype(np.float32) / 32768.0


def whisper_segments(path: Path, cfg: dict[str, Any], language: str | None, stop: threading.Event,
                     emit: Callable[[dict], None]) -> tuple[str, float, list[dict]]:
    """Runs in a thread. Emits segment and progress events as whisper goes."""
    model = load_model(cfg["model"], cfg["device"], cfg["compute_type"])
    emit({"type": "status", "message": "Reading the sound…"})
    audio = decode_audio(path)
    emit({"type": "status", "message": "Listening…"})
    segments, info = model.transcribe(audio, language=language or None, beam_size=int(cfg["beam_size"]),
                                      vad_filter=bool(cfg["vad_filter"]))
    total = float(getattr(info, "duration", 0) or 0)
    emit({"type": "status", "message": f"Language: {info.language} · {fmt_time(total)} of audio"})
    out = []
    for s in segments:
        if stop.is_set():
            raise TranscribeError("Stopped.")
        seg = {"start": round(s.start, 2), "end": round(s.end, 2), "text": s.text.strip()}
        if not seg["text"]:
            continue
        out.append(seg)
        emit({"type": "segment", **seg})
        emit({"type": "progress", "done": round(min(s.end, total or s.end), 1), "total": round(total, 1)})
    return info.language, total, out


# ---------------------------------------------------------------- the flow

def fmt_time(sec: float) -> str:
    sec = int(sec or 0)
    h, m, s = sec // 3600, sec // 60 % 60, sec % 60
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


def _result(source: str, language: str | None, segments: list[dict], **extra) -> dict:
    return {"type": "transcript", "source": source, "language": language, "segments": segments,
            "text": "\n".join(s["text"] for s in segments),
            "duration": extra.pop("duration", None) or (segments[-1]["end"] if segments else 0), **extra}


async def transcribe(*, file: Path | None = None, url: str | None = None, filename: str | None = None,
                     captions: bool | None = None, language: str | None = None) -> AsyncIterator[dict]:
    """Yields progress events, then one "transcript" event. `file` is deleted afterwards."""
    cfg = settings()
    captions = cfg["captions_first"] if captions is None else captions
    queue: asyncio.Queue = asyncio.Queue()
    loop = asyncio.get_running_loop()
    stop = threading.Event()
    emit = lambda ev: loop.call_soon_threadsafe(queue.put_nowait, ev)  # noqa: E731
    work = Path(tempfile.mkdtemp(prefix="agora-transcribe-"))

    async def threaded(fn, *args):
        """Run fn in a thread while relaying the events it emits."""
        task = asyncio.ensure_future(asyncio.to_thread(fn, *args))
        while not task.done() or not queue.empty():
            get = asyncio.ensure_future(queue.get())
            await asyncio.wait({task, get}, return_when=asyncio.FIRST_COMPLETED)
            if get.done():
                yield ("event", get.result())
            else:
                get.cancel()
        yield ("result", task.result())

    try:
        meta: dict[str, Any] = {"title": filename or "", "url": url or ""}
        if url:
            if not re.match(r"^https?://", url):
                raise TranscribeError("Paste a full link (https://…).")
            yield {"type": "status", "message": "Reading the video's page…"}
            await asyncio.to_thread(check_public, url)
            info = await asyncio.to_thread(video_info, url)
            check_allowed(info)
            meta.update(title=info.get("title") or "", duration=info.get("duration"),
                        channel=info.get("channel") or info.get("uploader") or "", video_id=youtube_id(url))
            if captions and youtube_id(url):
                yield {"type": "status", "message": "Looking for the video's own captions…"}
                try:
                    found = await asyncio.to_thread(fetch_captions, url, info)
                except Exception as e:  # captions are a shortcut; whisper still works
                    found = None
                    yield {"type": "status", "message": f"Captions unavailable ({type(e).__name__}), transcribing the audio instead"}
                if found:
                    lang, kind, segs = found
                    yield {"type": "status", "message": f"Using the video's {kind} captions ({lang})"}
                    yield _result(f"{kind} captions", lang, segs, **meta)
                    return
                yield {"type": "status", "message": "No captions: transcribing the audio"}

        if _LOCK.locked():
            yield {"type": "status", "message": "Waiting for the transcription already running…"}
        async with _LOCK:
            if url:
                yield {"type": "status", "message": "Downloading the audio…"}
                prog = lambda done, total: emit({"type": "progress", "unit": "bytes", "done": done, "total": total})  # noqa: E731
                async for kind, val in threaded(download_audio, url, work, prog):
                    if kind == "event":
                        yield val
                    else:
                        file = val
            if not file:
                raise TranscribeError("Send a file or a link.")
            lang, total, segs = None, 0.0, []
            yield {"type": "status", "message": f"Loading the {cfg['model']} model (the first time, it downloads it)…"}
            async for kind, val in threaded(whisper_segments, file, cfg, language, stop, emit):
                if kind == "event":
                    yield val
                else:
                    lang, total, segs = val
            yield _result(f"whisper {cfg['model']}", lang, segs, **{**meta, "duration": total or meta.get("duration")})
    except TranscribeError as e:
        yield {"type": "error", "message": str(e)}
    finally:
        stop.set()  # the browser went away: stop whisper at its next segment
        shutil.rmtree(work, ignore_errors=True)
        if file and file.exists():
            file.unlink(missing_ok=True)


def transcript_for_model(segments: list[dict], budget: int) -> str:
    """Timestamped lines, thinned evenly to fit the model's budget."""
    lines = [f"[{fmt_time(s['start'])}] {s['text']}" for s in segments]
    size = sum(len(x) + 1 for x in lines)
    if size > budget and lines:
        keep = max(1, int(len(lines) * budget / size))
        step = len(lines) / keep
        lines = [lines[int(i * step)] for i in range(keep)]
    return "\n".join(lines)


def parse_time(t: Any) -> float | None:
    if isinstance(t, (int, float)):
        return float(t)
    m = re.match(r"^\s*(?:(\d+):)?(\d+):(\d+)\s*$", str(t or ""))
    if not m:
        return None
    h, mi, s = m.groups()
    return int(h or 0) * 3600 + int(mi) * 60 + int(s)
