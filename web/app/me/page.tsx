"use client";

import { useT, dateLocale, tagName } from "@/lib/i18n";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { aiEnabled, tastePortrait } from "@/lib/ai";
import { loadSpace as loadDomain } from "@/lib/custom";
import type { DomainData } from "@/lib/data";
import { DOMAIN, DOMAINS } from "@/lib/domains";
import { summarise, summaryText, type TasteSummary } from "@/lib/engine/summary";
import { useManifest, useSpace } from "@/lib/hooks";
import ModelQuality from "@/components/ModelQuality";
import MyScore from "@/components/MyScore";
import ProfileSwitcher from "@/components/ProfileSwitcher";
import { getState, useLoaded, useStore } from "@/lib/store";
import { fmtNum, fmtPct } from "@/lib/format";
import { SIGNALS } from "@/lib/engine/signals";

/** "Understand my tastes": per-domain portrait, taste axes, what the model learned, accuracy. */
export default function Me() {
  const T = useT();
  const m = useManifest().data;
  const loaded = useLoaded();
  const version = useStore((s) => s.updatedAt);
  const spotify = useStore((s) => s.spotify);
  const [data, setData] = useState<DomainData[]>([]);
  // only the areas you answered in: opening this page no longer reads the whole catalogue
  const areas = useStore((s) => [...new Set(Object.keys(s.feedback).map((k) => k.slice(0, k.indexOf(":"))))].sort().join());
  const [portrait, setPortrait] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!m || !loaded) return;
    Promise.all(areas.split(",").filter((d) => m.domains[d]).map((d) => loadDomain(d).catch(() => null))).then((x) => setData(x.filter((d): d is DomainData => !!d)));
  }, [m, areas, loaded]);

  const sums = useMemo(
    () => (loaded ? data.map((d) => summarise(d, getState())).filter((s) => s.answers > 0) : []),
    [data, loaded, version], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const total = sums.reduce((a, s) => a + s.answers, 0);
  const space = useSpace();
  const ordered = [...sums].sort((a, b) => (b.domain === space ? 1 : 0) - (a.domain === space ? 1 : 0));

  async function writePortrait() {
    setBusy(true);
    try {
      const facts = sums.map((s) => `${DOMAIN[s.domain]?.label}: ${summaryText(s)} Loved ${s.loved}. Liked tags: ${s.likedTags.map(([t]) => t).join(", ")}. Disliked: ${s.dislikedTags.map(([t]) => t).join(", ")}.`).join("\n");
      const music = spotify ? `\nSpotify top artists: ${spotify.topArtists.slice(0, 20).map((a) => a.name).join(", ")}` : "";
      setPortrait((await tastePortrait(facts + music)) ?? T("No answer from the model."));
    } catch (e) {
      setPortrait(T("Error: {why}", { why: (e as Error).message }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-8">
      <header className="relative">
        <div className="mb-3 w-56 md:absolute md:right-0 md:top-0 md:mb-0"><ProfileSwitcher compact /></div>
        <h1 className="font-display text-4xl md:text-6xl">{T("My taste")}</h1>
        <p className="text-sm text-muted">{T(total === 1 ? "{n} answer" : "{n} answers", { n: fmtNum(total) })}. {T("Everything here updates with each answer.")}</p>
      </header>

      <MyScore />
      <ModelQuality />
      <section className="card space-y-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-2xl">{T("Portrait")}</h2>
          {aiEnabled() ? (
            <button className="btn px-3 py-1.5 text-sm" onClick={writePortrait} disabled={busy || !total}>{busy ? T("Writing…") : T("Write my portrait with Claude")}</button>
          ) : (
            <Link href="/settings/" className="text-xs text-muted hover:text-ink">{T("Add an Anthropic key for a written portrait →")}</Link>
          )}
        </div>
        <p className="whitespace-pre-line leading-relaxed text-ink/90">
          {portrait ?? (sums.length ? sums.map((s) => `${DOMAIN[s.domain]?.emoji} ${summaryText(s)}`).join("\n\n") : T("Swipe a few cards in any area and your portrait starts here."))}
        </p>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        {ordered.map((s) => <DomainCard key={s.domain} s={s} />)}
      </div>

      {spotify && (
        <section className="card p-5">
          <h2 className="font-display text-2xl">{T("🎧 From Spotify")}</h2>
          <p className="mb-3 text-xs text-muted">{T("Imported")}{" "}{new Date(spotify.connectedAt).toLocaleDateString(dateLocale())}</p>
          <div className="flex flex-wrap gap-1.5">{spotify.topArtists.slice(0, 30).map((a) => <a key={a.name} href={a.url} target="_blank" rel="noreferrer" className="chip text-xs">{a.name}</a>)}</div>
          <h3 className="mt-4 text-sm text-muted">{T("Playlists")}</h3>
          <ul className="mt-1 grid gap-1 text-sm sm:grid-cols-2">{spotify.playlists.map((p) => <li key={p.name}><a href={p.url} target="_blank" rel="noreferrer" className="hover:text-accent">{p.name}</a> <span className="text-xs text-muted">{p.tracks} {T("tracks")}</span></li>)}</ul>
        </section>
      )}
      {!sums.length && loaded && (
        <div className="flex flex-wrap gap-2">{DOMAINS.map((d) => <Link key={d.name} className="btn-ghost" href={`/swipe/?d=${d.name}`}>{d.emoji} {T(d.name === "films" ? "Rate" : "Swipe")}{" "}{T(d.short)}</Link>)}</div>
      )}
    </div>
  );
}

function Bars({ items, neg = false }: { items: [string, number][]; neg?: boolean }) {
  const max = Math.max(...items.map(([, v]) => Math.abs(v)), 0.01);
  return (
    <ul className="space-y-1">
      {items.map(([k, v]) => (
        <li key={k} className="grid grid-cols-[1fr_2fr] items-center gap-2 text-xs">
          <span className="truncate">{tagName(k)}</span>
          <span className="h-1.5 rounded-full bg-panel-2"><span className={`block h-full rounded-full ${neg ? "bg-nope" : "bg-like"}`} style={{ width: `${(Math.abs(v) / max) * 100}%` }} /></span>
        </li>
      ))}
    </ul>
  );
}

function DomainCard({ s }: { s: TasteSummary }) {
  const T = useT();
  const cfg = DOMAIN[s.domain];
  return (
    <section className="card space-y-4 p-5">
      <div className="flex items-baseline justify-between">
        <h2 className="font-display text-2xl">{cfg?.emoji} {T(cfg?.label ?? "")}</h2>
        <span className="text-xs text-muted">{T(s.answers === 1 ? "{n} answer" : "{n} answers", { n: s.answers })}{s.accuracy != null ? ` · ${T("right {pct} of the time", { pct: fmtPct(s.accuracy) })}` : ""}</span>
      </div>
      <p className="text-sm text-ink/85">{summaryText(s)}</p>
      {s.axes.some((a) => a.value !== 0) && s.domain === "films" && (
        <div className="space-y-2">
          {s.axes.map((a) => (
            <div key={a.label.join()} className="grid grid-cols-[70px_1fr_70px] items-center gap-2 text-xs text-muted">
              <span>{T(a.label[0])}</span>
              <span className="relative h-1.5 rounded-full bg-panel-2">
                <span className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent" style={{ left: `${50 + a.value * 50}%` }} />
              </span>
              <span className="text-right">{T(a.label[1])}</span>
            </div>
          ))}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {s.likedTags.length > 0 && <div><h3 className="mb-1 text-xs uppercase tracking-wider text-muted">{T("You like")}</h3><Bars items={s.likedTags} /></div>}
        {s.dislikedTags.length > 0 && <div><h3 className="mb-1 text-xs uppercase tracking-wider text-muted">{T("Not for you")}</h3><Bars items={s.dislikedTags} neg /></div>}
        {s.people.length > 0 && <div><h3 className="mb-1 text-xs uppercase tracking-wider text-muted">{T("People")}</h3><Bars items={s.people} /></div>}
        {s.languages.length > 0 && <div><h3 className="mb-1 text-xs uppercase tracking-wider text-muted">{T("Original language")}</h3><Bars items={s.languages} /></div>}
        {s.decades.length > 0 && <div><h3 className="mb-1 text-xs uppercase tracking-wider text-muted">{T("Decades")}</h3><Bars items={s.decades} /></div>}
        {s.learnedSignals.length > 0 && (
          <div>
            <h3 className="mb-1 text-xs uppercase tracking-wider text-muted">{T("What it learned about you")}</h3>
            <ul className="space-y-0.5 text-xs">{s.learnedSignals.map(([f, v]) => <li key={f}>{v > 0 ? "▲" : "▼"} {T(SIGNALS[f] ?? f)}</li>)}</ul>
          </div>
        )}
      </div>
    </section>
  );
}
