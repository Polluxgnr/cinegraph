"use client";

import { useEffect, useMemo, useState } from "react";
import { useT } from "@/lib/i18n";
import { useStore } from "@/lib/store";

/**
 * Video to text, with Agora (your local reader, http://127.0.0.1:8765) doing the work: a YouTube video's own
 * captions when it has them, else a free Whisper model on your PC. Timestamps jump the player; "Summarise" asks
 * Agora's model for a summary with key points.
 */
const DEFAULT_URL = "http://127.0.0.1:8765";

export interface Segment { start: number; end: number; text: string }
interface Result { segments: Segment[]; source: string; language?: string; duration?: number; title?: string; video_id?: string }
interface Summary { summary: string; key_points: { t: number | null; point: string }[]; model: string }

export const youtubeId = (url?: string) =>
  url?.match(/(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/)?.[1];

export function fmtTime(sec: number): string {
  const s = Math.floor(sec || 0);
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

export function toSrt(segs: Segment[]): string {
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  const t = (sec: number) => { const ms = Math.round(sec * 1000); return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`; };
  return segs.map((s, i) => `${i + 1}\n${t(s.start)} --> ${t(s.end)}\n${s.text}\n`).join("\n");
}

function download(text: string, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  a.download = name.slice(0, 60).replace(/[^\p{L}\p{N}\- ]+/gu, "").trim().replace(/ +/g, "-") || "transcript";
  a.click();
}

/** The YouTube player; `start` (seconds) restarts it there. */
export function YouTubePlayer({ id, title, start }: { id: string; title: string; start?: { t: number } | null }) {
  const src = `https://www.youtube-nocookie.com/embed/${id}?rel=0${start ? `&start=${Math.floor(start.t)}&autoplay=1` : ""}`;
  return (
    <div className="aspect-video overflow-hidden rounded-2xl border border-line bg-black" data-testid="video-player">
      <iframe key={src} className="h-full w-full" src={src} title={title} allow="accelerometer; autoplay; encrypted-media; picture-in-picture" allowFullScreen />
    </div>
  );
}

/** A video page's player with its transcript underneath. */
export function VideoWithTranscript({ id, url, title }: { id: string; url?: string; title: string }) {
  const [start, setStart] = useState<{ t: number } | null>(null);
  return (
    <>
      <YouTubePlayer id={id} title={title} start={start} />
      <Transcript url={url ?? `https://www.youtube.com/watch?v=${id}`} title={title} onSeek={(t) => setStart({ t })} />
    </>
  );
}

/**
 * The panel. With `url`, it transcribes that video on demand. Without, it asks for a link or a file and plays
 * it itself (a YouTube player for links, the browser's own player for files).
 */
export default function Transcript({ url, title, onSeek }: { url?: string; title?: string; onSeek?: (sec: number) => void }) {
  const T = useT();
  const base = useStore((s) => s.settings.agoraUrl) || DEFAULT_URL;
  const [up, setUp] = useState<boolean | null>(null);
  const [link, setLink] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState("");
  const [pct, setPct] = useState(0);
  const [live, setLive] = useState<Segment[]>([]);
  const [result, setResult] = useState<Result | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [summing, setSumming] = useState(false);
  const [ownStart, setOwnStart] = useState<{ t: number } | null>(null);
  const [mediaEl, setMediaEl] = useState<HTMLMediaElement | null>(null);
  const [source, setSource] = useState<{ url?: string; file?: File } | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(`${base}/api/meta`, { signal: AbortSignal.timeout(2500) }).then((r) => alive && setUp(r.ok)).catch(() => alive && setUp(false));
    return () => { alive = false; };
  }, [base]);

  const fileUrl = useMemo(() => (source?.file ? URL.createObjectURL(source.file) : null), [source]);
  useEffect(() => () => { if (fileUrl) URL.revokeObjectURL(fileUrl); }, [fileUrl]);

  async function run(src: { url?: string; file?: File }) {
    setBusy(true); setErr(null); setResult(null); setLive([]); setSummary(null); setPct(2); setLog(T("Starting…")); setSource(src); setOwnStart(null);
    const fd = new FormData();
    if (src.file) fd.append("file", src.file);
    else fd.append("url", src.url ?? "");
    try {
      const r = await fetch(`${base}/api/transcribe`, { method: "POST", body: fd });
      if (!r.ok || !r.body) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `Agora ${r.status}`);
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const ev = JSON.parse(line);
          if (ev.type === "status") setLog(ev.message);
          else if (ev.type === "progress" && ev.total) {
            setPct(ev.unit === "bytes" ? 5 + (15 * ev.done) / ev.total : 20 + (80 * ev.done) / ev.total);
            if (ev.unit !== "bytes") setLog(T("Transcribed {a} / {b}", { a: fmtTime(ev.done), b: fmtTime(ev.total) }));
          } else if (ev.type === "segment") setLive((l) => [...l, ev]);
          else if (ev.type === "transcript") setResult(ev);
          else if (ev.type === "error") setErr(ev.message);
        }
      }
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function summarise() {
    if (!result) return;
    setSumming(true); setErr(null);
    try {
      const r = await fetch(`${base}/api/summarize`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ segments: result.segments, title: result.title || title, lang: T.lang }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? `Agora ${r.status}`);
      setSummary(d);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSumming(false);
    }
  }

  const ownVideo = !url && source?.url ? youtubeId(source.url) : undefined;
  function seek(t: number) {
    if (onSeek) return onSeek(t);
    if (mediaEl) { mediaEl.currentTime = t; void mediaEl.play().catch(() => {}); }
    else if (ownVideo) setOwnStart({ t });
  }

  const segs = result?.segments ?? live;
  const needle = q.trim().toLowerCase();
  const shown = needle ? segs.filter((s) => s.text.toLowerCase().includes(needle)) : segs;
  const mark = (text: string) => {
    if (!needle) return text;
    const i = text.toLowerCase().indexOf(needle);
    return <>{text.slice(0, i)}<mark className="rounded bg-accent/30 text-ink">{text.slice(i, i + needle.length)}</mark>{text.slice(i + needle.length)}</>;
  };
  const name = result?.title || title || source?.file?.name || "transcript";
  const stamp = (t: number) => (
    <button onClick={() => seek(t)} className="shrink-0 font-mono text-xs text-accent hover:underline" title={T("Play from here")}>{fmtTime(t)}</button>
  );

  return (
    <section className="card space-y-3 p-4" data-testid="transcript">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-2xl">{T("Transcript")}</h2>
        <span className={`text-xs ${up ? "text-like" : "text-muted"}`}>{up == null ? "…" : up ? T("● Agora is running") : T("○ Agora is not running")}</span>
      </div>
      {up === false ? (
        <div className="space-y-1 text-sm text-muted">
          <p>{T("Agora turns any video into text on your PC, free: the video's own captions when it has them, else an open speech model (Whisper). Start it, then come back.")}</p>
          <code className="block whitespace-pre rounded-lg bg-panel-2 px-3 py-2 text-xs text-ink">{"cd cinegraph/agora\npip install -e .   # once\npython -m agora"}</code>
          <p className="text-xs">{T("Settings → Connections lets you change its address.")}</p>
        </div>
      ) : url ? (
        !result && !busy && (
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn px-3 py-1.5 text-sm" disabled={!up} onClick={() => run({ url })}>{T("Transcribe this video")}</button>
            <span className="text-xs text-muted">{T("Its captions when it has them (seconds), else the sound through Whisper on your PC (a few minutes).")}</span>
          </div>
        )
      ) : (
        <div className="space-y-2">
          <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (link.trim()) run({ url: link.trim() }); }}>
            <input value={link} onChange={(e) => setLink(e.target.value)} type="url" aria-label={T("Video link")}
                   placeholder={T("Paste a link: YouTube, Vimeo, a podcast, a direct .mp4…")}
                   className="min-w-0 flex-1 rounded-xl border border-line bg-panel px-3 py-2 text-sm outline-none focus:border-accent" />
            <button className="btn px-3 py-1.5 text-sm" disabled={busy || !up}>{T("Transcribe")}</button>
          </form>
          <label className="flex cursor-pointer flex-wrap items-center gap-2 text-xs text-muted">
            <span className="chip text-xs">{T("Or pick a video or audio file")}</span>
            <span>{file ? file.name : T("Any format (mp4, mkv, mov, mp3, m4a…). It goes to Agora on your PC, nowhere else.")}</span>
            <input type="file" accept="audio/*,video/*" className="sr-only" aria-label={T("Video or audio file")} disabled={busy || !up}
                   onChange={(e) => { const f = e.target.files?.[0]; if (f) { setFile(f); run({ file: f }); } e.target.value = ""; }} />
          </label>
        </div>
      )}

      {!url && ownVideo && <YouTubePlayer id={ownVideo} title={name} start={ownStart} />}
      {!url && fileUrl && (source?.file?.type.startsWith("audio")
        ? <audio ref={setMediaEl} src={fileUrl} controls className="w-full" />
        : <video ref={setMediaEl} src={fileUrl} controls className="aspect-video w-full rounded-2xl border border-line bg-black" />)}

      {busy && (
        <div className="space-y-1">
          <p className="text-xs text-muted">{log}</p>
          <div className="h-1.5 overflow-hidden rounded bg-panel-2"><div className="h-full bg-accent transition-all" style={{ width: `${Math.min(100, pct)}%` }} /></div>
        </div>
      )}
      {err && <p className="text-sm text-nope">{err}</p>}

      {segs.length > 0 && (
        <div className="space-y-2">
          {result && (
            <div className="flex flex-wrap items-center gap-2">
              <input value={q} onChange={(e) => setQ(e.target.value)} type="search" placeholder={T("Search the transcript")} aria-label={T("Search the transcript")}
                     className="min-w-0 flex-1 rounded-xl border border-line bg-panel px-3 py-1.5 text-sm outline-none focus:border-accent" />
              {needle && <span className="text-xs text-muted">{T(shown.length === 1 ? "{n} match" : "{n} matches", { n: shown.length })}</span>}
              <button className="chip text-xs" onClick={() => navigator.clipboard?.writeText(result.segments.map((s) => s.text).join("\n"))}>{T("Copy")}</button>
              <button className="chip text-xs" onClick={() => download(result.segments.map((s) => `[${fmtTime(s.start)}] ${s.text}`).join("\n"), `${name}.txt`)}>.txt</button>
              <button className="chip text-xs" onClick={() => download(toSrt(result.segments), `${name}.srt`)}>.srt</button>
              <button className="btn px-3 py-1 text-xs" onClick={summarise} disabled={summing}>{summing ? T("Summarising…") : T("Summarise")}</button>
            </div>
          )}
          {summary && (
            <div className="space-y-2 rounded-xl border border-line p-3 text-sm" data-testid="transcript-summary">
              <p className="leading-relaxed">{summary.summary}</p>
              {summary.key_points.length > 0 && (
                <ul className="space-y-1">{summary.key_points.map((p, i) => <li key={i} className="flex gap-2">{p.t != null ? stamp(p.t) : <span className="w-8" />}<span>{p.point}</span></li>)}</ul>
              )}
              <p className="text-[11px] text-muted">{summary.model}</p>
            </div>
          )}
          <div className="max-h-[28rem] space-y-0.5 overflow-y-auto pr-1 text-sm leading-relaxed">
            {shown.map((s, i) => <p key={i} className="flex gap-3">{stamp(s.start)}<span>{mark(s.text)}</span></p>)}
          </div>
          {result && (
            <p className="text-[11px] text-muted">
              {[T(result.segments.length === 1 ? "{n} line" : "{n} lines", { n: result.segments.length }), result.duration ? fmtTime(result.duration) : "",
                result.source.includes("captions") ? T("from the video's captions") : T("transcribed by {m}", { m: result.source }), result.language ?? ""].filter(Boolean).join(" · ")}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
