"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import AgoraAnswer from "@/components/AgoraAnswer";
import { AgoraDown, AgoraStatus } from "@/components/AgoraSetup";
import { type Kept, newRun, readEvents, type Run, step, tasteFor, useAgora } from "@/lib/agora";
import { fmtDate } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { getState } from "@/lib/store";

/**
 * "What do people actually say?": asks Agora, your own multi-platform review reader, running on your PC. CineGraph is a
 * static site, so the reading happens there. A search goes on when you leave: coming back shows it where it is, and
 * Agora keeps its answer. `about` ties questions to one page (a film, a brand); without it, this is the whole history.
 */
export default function AskPeople({ suggestions = [], title, about, domain }: { suggestions?: string[]; title?: string; about?: string; domain?: string }) {
  const T = useT();
  const { base, up, hint, running, known } = useAgora();
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<"quick" | "standard" | "deep">("quick");
  const [run, setRun] = useState<Run | null>(null);
  const [kept, setKept] = useState<Kept[]>([]);
  const following = useRef<AbortController | null>(null);
  const lost = useRef<Pick<Kept, "id" | "question"> | null>(null); // a search whose connection dropped (a phone that slept)
  const busy = !!run && run.step !== "done";

  const list = useCallback(async () => {
    const r = await fetch(`${base}/api/jobs?limit=${about ? 20 : 100}${about ? `&about=${encodeURIComponent(about)}` : ""}`).catch(() => null);
    const jobs = r?.ok ? ((await r.json()) as { jobs?: Kept[] }).jobs ?? [] : [];
    setKept(jobs);
    return jobs;
  }, [base, about]);

  /** Shows one search from its start, whether it is beginning, under way or long finished. */
  const follow = useCallback(async (question: string, open: (signal: AbortSignal) => Promise<Response>) => {
    following.current?.abort();
    const mine = (following.current = new AbortController());
    let id: string | undefined;
    lost.current = null;
    setRun(newRun(question));
    try {
      await readEvents(await open(mine.signal), (ev) => {
        if (ev.type === "job") id = ev.id;
        if (!mine.signal.aborted) setRun((x) => step(x ?? newRun(question), ev));
      });
      if (!mine.signal.aborted) setRun((x) => x && { ...x, step: "done", error: x.answer ? undefined : x.error ?? T("The search stopped before its answer.") });
    } catch (e) {
      if (id && e instanceof TypeError) lost.current = { id, question };
      if (!mine.signal.aborted) setRun((x) => x && { ...x, step: "done", error: e instanceof TypeError ? T("Agora stopped answering. If the search had started, it goes on: come back to this page later.") : (e as Error).message });
    }
    if (!mine.signal.aborted) void list();
  }, [T, list]);

  const show = useCallback((k: Pick<Kept, "id" | "question">) => follow(k.question, (signal) => fetch(`${base}/api/jobs/${k.id}`, { signal })), [base, follow]);

  const ask = (question: string, fresh = false) => {
    if (!question.trim()) return;
    void follow(question, async (signal) => {
      const taste = await tasteFor(domain ?? getState().settings.space).catch(() => "");
      return fetch(`${base}/api/search`, { method: "POST", signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question, mode, taste, about, fresh }) });
    });
  };

  // back on the page: pick up what is still being read
  useEffect(() => {
    if (!up) return;
    let live = true;
    void list().then((jobs) => {
      const going = jobs.find((j) => j.status === "running");
      if (live && going && !following.current) void show(going);
    });
    return () => { live = false; };
  }, [up, list, show]);
  useEffect(() => {
    const back = () => { if (document.visibilityState === "visible" && lost.current) void show(lost.current); };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [show]);
  useEffect(() => () => following.current?.abort(), []);

  const forget = async (id: string) => {
    await fetch(`${base}/api/jobs/${id}`, { method: "DELETE" }).catch(() => null);
    if (run?.id === id) { following.current?.abort(); setRun(null); }
    void list();
  };

  const progress = run && {
    plan: T("Preparing the searches…"),
    search: T("Searching…"),
    read: run.reading ? T("Reading posts and comments: {a} of {b}", { a: run.reading[0], b: run.reading[1] }) : "",
    write: T("{n} sources read, writing the answer…", { n: run.sources.length }),
    done: "",
  }[run.step];
  const past = kept.filter((k) => k.id !== run?.id && k.status !== "running");

  return (
    <section className="card space-y-4 p-4" data-testid="ask-people">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-2xl">{title ?? T("What do people actually say?")}</h2>
        <AgoraStatus up={up} running={running} />
      </div>
      {up === false && !run ? (
        <AgoraDown known={known}>{T("Agora reads YouTube comments, Bluesky, Mastodon, Lemmy, forums, Reddit extracts and the web, and writes a cited answer. It runs on your PC.")}</AgoraDown>
      ) : (
        <>
          {hint && <p className="rounded-xl border border-line bg-panel-2 p-3 text-sm">{T("Agora can read, but it has no model to write its answers. Easiest: open a terminal, run claude auth login, sign in, and ask again. Its README lists the free models too.")}</p>}
          <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); ask(q); }}>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={T("Ask: is it worth it, best spots, sizing, what fans think…")} aria-label={T("Your question")}
                   className="min-w-0 basis-full rounded-xl border border-line bg-panel px-3 py-2 text-sm outline-none focus:border-accent sm:flex-1 sm:basis-0" />
            <select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} className="chip bg-transparent text-xs" aria-label={T("Depth")}>
              <option value="quick">{T("Quick")}</option><option value="standard">{T("Standard")}</option><option value="deep">{T("Deep")}</option>
            </select>
            <button className="btn px-3 py-1.5 text-sm" disabled={busy || !up || !q.trim()}>{T("Ask")}</button>
          </form>
          {!run && suggestions.length > 0 && (
            <div className="flex flex-wrap gap-1.5">{suggestions.map((s) => <button key={s} className="chip text-left text-xs" disabled={!up} onClick={() => { setQ(s); ask(s); }}>{s}</button>)}</div>
          )}
        </>
      )}
      {run && (
        <div className="space-y-3 border-t border-line pt-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h3 className="font-medium">{run.question}</h3>
            {!busy && run.saved && run.created && (
              <p className="text-xs text-muted">{T("Answered on {d}", { d: fmtDate(run.created * 1000) })} · <button className="text-accent hover:underline" disabled={!up} onClick={() => ask(run.question, true)}>{T("Search again")}</button></p>
            )}
          </div>
          {busy && (
            <div className="space-y-1 text-xs text-muted" role="status">
              <p>{progress} {run.id && <button className="text-accent hover:underline" onClick={() => void forget(run.id!)}>{T("Stop")}</button>}</p>
              {run.found.length > 0 && <p>{run.found.map((f) => `${f.name} ${f.count || "–"}`).join(" · ")}</p>}
              <p>{T("You can close this page: the search goes on, and its answer waits here.")}</p>
            </div>
          )}
          {run.error && <p className="text-sm text-nope" role="alert">{/claude auth login/.test(run.error) ? T("Claude is signed out on your PC. Open a terminal there, run claude auth login, then ask again.") : run.error}</p>}
          {run.answer && <AgoraAnswer question={run.question} answer={run.answer} sources={run.sources} onAsk={(x) => { setQ(x); ask(x); }} />}
        </div>
      )}
      {up && past.length > 0 && (
        <details open={!run} data-testid="agora-history">
          <summary className="cursor-pointer text-xs text-muted">{T("Already asked ({n})", { n: past.length })}</summary>
          <ul className="mt-2 max-h-80 divide-y divide-line overflow-y-auto">
            {past.map((k) => (
              <li key={k.id} className="flex items-start gap-2 py-2 text-sm">
                <button className="min-w-0 flex-1 text-left hover:text-accent" onClick={() => void show(k)}>
                  <span className="block font-medium">{k.question}</span>
                  <span className="line-clamp-2 text-xs text-muted">{fmtDate(k.created * 1000)} · {k.status === "error" ? T("no answer") : k.tldr?.replace(/\s*\[\d+(?:,\s*\d+)*\]/g, "")}</span>
                </button>
                <button className="btn-ghost shrink-0 px-2 py-1 text-xs" onClick={() => void forget(k.id)} aria-label={T("Forget this answer: {q}", { q: k.question })}>✕</button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
