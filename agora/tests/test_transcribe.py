"""Transcription, offline: the whisper model, yt-dlp and the summary model are stand-ins."""
import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from agora import server, transcribe as tx
from agora.llm import LLM

CAPTIONS_JSON3 = json.dumps({"events": [
    {"tStartMs": 0, "dDurationMs": 4000, "segs": [{"utf8": "Hello and "}, {"utf8": "welcome"}]},
    {"tStartMs": 2500, "dDurationMs": 3000, "aAppend": 1, "segs": [{"utf8": "\n"}]},
    {"tStartMs": 3000, "dDurationMs": 2000, "segs": [{"utf8": "to the  show"}]},
    {"tStartMs": 6000},
]})


class FakeWhisper:
    calls = 0

    def transcribe(self, path, **kw):
        FakeWhisper.calls += 1
        assert path == b"decoded"  # the uploaded or downloaded file reached the model, decoded
        segs = [SimpleNamespace(start=0.0, end=2.5, text=" Bonjour à tous."),
                SimpleNamespace(start=2.5, end=6.0, text=" On parle de cinéma.")]
        return iter(segs), SimpleNamespace(language="fr", duration=6.0)


@pytest.fixture
def client(monkeypatch):
    FakeWhisper.calls = 0
    monkeypatch.setattr(tx, "load_model", lambda *a: FakeWhisper())
    monkeypatch.setattr(tx, "decode_audio", lambda p: p.read_bytes() and b"decoded")
    monkeypatch.setattr(tx, "settings", lambda: {**tx.DEFAULTS})
    return TestClient(server.app, base_url="http://127.0.0.1:8765")  # the server answers only to its own host


def events(resp):
    return [json.loads(line) for line in resp.text.splitlines() if line.strip()]


def test_youtube_id():
    assert tx.youtube_id("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3") == "dQw4w9WgXcQ"
    assert tx.youtube_id("https://youtu.be/dQw4w9WgXcQ") == "dQw4w9WgXcQ"
    assert tx.youtube_id("https://www.youtube.com/shorts/dQw4w9WgXcQ") == "dQw4w9WgXcQ"
    assert tx.youtube_id("https://vimeo.com/123") is None


def test_parse_json3_drops_blank_lines_and_rolling_overlap():
    segs = tx.parse_json3(CAPTIONS_JSON3)
    assert segs == [{"start": 0.0, "end": 3.0, "text": "Hello and welcome"}, {"start": 3.0, "end": 5.0, "text": "to the show"}]


def test_parse_vtt():
    vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:02.500\n<c>Hi</c> there\n\n01:00:00.000 --> 01:00:01.000\nLater\n"
    assert tx.parse_vtt(vtt) == [{"start": 1.0, "end": 2.5, "text": "Hi there"}, {"start": 3600.0, "end": 3601.0, "text": "Later"}]


def test_caption_track_prefers_uploaded_then_original_language():
    f = [{"ext": "json3", "url": "u"}]
    assert tx.pick_caption_track({"language": "fr", "subtitles": {"en": f, "fr": f}, "automatic_captions": {"fr-orig": f}})[:2] == ("fr", "uploaded")
    # automatic captions are offered in every language: take the original one, not a translation
    assert tx.pick_caption_track({"automatic_captions": {"de": f, "en-orig": f, "en": f}})[:2] == ("en", "automatic")
    assert tx.pick_caption_track({"language": "en", "subtitles": {"live_chat": f}}) is None


def test_refuses_drm_paid_and_live():
    for info in ({"_has_drm": True}, {"availability": "premium_only"}, {"availability": "subscriber_only"}, {"is_live": True}):
        with pytest.raises(tx.TranscribeError):
            tx.check_allowed(info)
    tx.check_allowed({"availability": "public"})


def test_upload_streams_segments_then_transcript(client, tmp_path):
    r = client.post("/api/transcribe", files={"file": ("clip.mp4", b"\x00fake video bytes", "video/mp4")})
    evs = events(r)
    kinds = [e["type"] for e in evs]
    assert kinds.count("segment") == 2 and "progress" in kinds and kinds[-1] == "done"
    t = next(e for e in evs if e["type"] == "transcript")
    assert t["source"] == "whisper small" and t["language"] == "fr" and t["title"] == "clip.mp4"
    assert t["segments"][1] == {"start": 2.5, "end": 6.0, "text": "On parle de cinéma."}
    assert t["text"] == "Bonjour à tous.\nOn parle de cinéma."


def test_youtube_uses_captions_without_whisper(client, monkeypatch):
    monkeypatch.setattr(tx, "video_info", lambda url: {"title": "A talk", "duration": 6, "language": "en",
                                                       "automatic_captions": {"en-orig": [{"ext": "json3", "url": "https://x"}]}})

    class FakeYdl:
        def __enter__(self): return self
        def __exit__(self, *a): pass
        def urlopen(self, url): return SimpleNamespace(read=lambda: CAPTIONS_JSON3.encode())

    monkeypatch.setattr(tx, "_ydl", lambda opts=None: FakeYdl())
    monkeypatch.setattr(tx, "download_audio", lambda *a: pytest.fail("no download when captions exist"))
    evs = events(client.post("/api/transcribe", data={"url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"}))
    t = next(e for e in evs if e["type"] == "transcript")
    assert t["source"] == "automatic captions" and t["language"] == "en" and t["video_id"] == "dQw4w9WgXcQ"
    assert t["title"] == "A talk" and len(t["segments"]) == 2
    assert FakeWhisper.calls == 0


def test_youtube_without_captions_transcribes_the_audio(client, monkeypatch):
    monkeypatch.setattr(tx, "video_info", lambda url: {"title": "Silent captions", "duration": 6})

    def fake_download(url, folder, on_progress):
        on_progress(50, 100)
        p = folder / "audio.m4a"
        p.write_bytes(b"audio")
        return p

    monkeypatch.setattr(tx, "download_audio", fake_download)
    evs = events(client.post("/api/transcribe", data={"url": "https://youtu.be/dQw4w9WgXcQ"}))
    assert {"type": "progress", "unit": "bytes", "done": 50, "total": 100} in evs
    t = next(e for e in evs if e["type"] == "transcript")
    assert t["source"] == "whisper small" and FakeWhisper.calls == 1


def test_drm_video_is_refused(client, monkeypatch):
    monkeypatch.setattr(tx, "video_info", lambda url: {"title": "Film", "_has_drm": True})
    monkeypatch.setattr(tx, "download_audio", lambda *a: pytest.fail("never download DRM video"))
    evs = events(client.post("/api/transcribe", data={"url": "https://example.com/film"}))
    assert any(e["type"] == "error" and "DRM" in e["message"] for e in evs)


def test_needs_a_file_or_link(client):
    assert client.post("/api/transcribe", data={}).status_code == 400


def test_cors_allows_cinegraph_only(client):
    ok = client.options("/api/transcribe", headers={"Origin": "https://polluxgnr.github.io", "Access-Control-Request-Method": "POST"})
    assert ok.headers["access-control-allow-origin"] == "https://polluxgnr.github.io"
    bad = client.options("/api/transcribe", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"})
    assert "access-control-allow-origin" not in bad.headers


def test_summarize(client, monkeypatch):
    seen = {}

    class Fake(LLM):
        async def chat(self, system, user, max_tokens=8000, json_mode=False):
            seen["system"], seen["user"] = system, user
            return json.dumps({"summary": "Un résumé.", "key_points": [{"t": "1:05", "point": "Premier point"}, {"t": "x", "point": "Sans heure"}]})

    monkeypatch.setattr(server, "get_llm", lambda name=None: Fake("fake", {"context_chars": 30000}))
    r = client.post("/api/summarize", json={"segments": [{"start": 65, "end": 70, "text": "Bonjour"}], "title": "T", "lang": "fr"})
    assert r.json() == {"summary": "Un résumé.", "key_points": [{"t": 65.0, "point": "Premier point"}, {"t": None, "point": "Sans heure"}], "model": "fake"}
    assert "French" in seen["system"] and "[1:05] Bonjour" in seen["user"]


def test_transcript_for_model_thins_evenly():
    segs = [{"start": i, "end": i + 1, "text": f"line {i}"} for i in range(1000)]
    text = tx.transcript_for_model(segs, 2000)
    assert len(text) <= 2100 and text.startswith("[0:00] line 0")


def test_decode_audio_reads_a_real_file(tmp_path):
    import wave

    p = tmp_path / "tone.wav"
    with wave.open(str(p), "wb") as w:
        w.setnchannels(2), w.setsampwidth(2), w.setframerate(44100)
        w.writeframes(b"\x10\x00" * 2 * 44100)  # one second, stereo
    audio = tx.decode_audio(p)
    assert audio.dtype.name == "float32" and 15000 < len(audio) < 17000


def test_decode_audio_rejects_non_media(tmp_path):
    p = tmp_path / "notes.txt"
    p.write_text("not a video")
    with pytest.raises(tx.TranscribeError):
        tx.decode_audio(p)
