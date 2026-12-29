"use client";

import { useT } from "@/lib/i18n";

import Link from "next/link";
import { useState } from "react";
import EntityImage from "@/components/EntityImage";
import Match from "@/components/Match";
import { DOMAIN } from "@/lib/domains";
import { answer } from "@/lib/engine/learn";
import type { Pick } from "@/lib/lastPicks";
import { type Action, forgetAnswer, setList, useStore } from "@/lib/store";
import { lineOf } from "@/lib/pieces";
import { fmtRuntime, itemFacts } from "@/lib/text";
import { tilt } from "@/lib/tilt";
import { toast } from "@/lib/toast";
import { streamsOn } from "@/lib/watch";

export function detailHref(key: string) {
  return `/item/?k=${encodeURIComponent(key)}`;
}

export default function RecCard({ r, showWhy = true }: { r: Pick; showWhy?: boolean }) {
  const T = useT();
  const e = r.entity;
  const cfg = DOMAIN[e.domain];
  const listed = useStore((s) => s.lists[e.key]?.status);
  const [why, setWhy] = useState(false);
  const answered = useStore((s) => s.feedback[e.key]?.action);
  const platforms = useStore((s) => s.settings.platforms);
  const f = e.film;
  const meta = f
    ? [f.k === "tv" ? T("Series") : T("Film"), f.y, f.k === "tv" ? (f.ns ? T(f.ns === 1 ? "{n} season" : "{n} seasons", { n: f.ns }) : "") : fmtRuntime(f.rt), f.lang?.toUpperCase()]
    : [lineOf(e), ...itemFacts(e)];
  const streams = f ? streamsOn(f, platforms) : [];

  const list = () => (listed ? setList(e.key, e.domain, null) : answer(e.key, e.domain, "want", { source: "card" }));
  const reject = (a: Action, chip?: string) => {
    void answer(e.key, e.domain, a, { source: "card", chips: chip ? [chip] : undefined });
    setWhy(false);
    toast(T(a === "later" ? "“{title}” is put aside for now" : "“{title}” won't come up again", { title: e.title }), { label: T("Undo"), run: () => forgetAnswer(e.key) });
  };

  if (answered === "never" || answered === "disliked" || answered === "dropped") return null;
  if (f) {
    // Films & series: poster first, text kept to a title and one line
    const pct = Math.round(r.p * 100);
    return (
      <article className="group relative flex flex-col gap-2">
        <div className="relative overflow-hidden rounded-xl ring-1 ring-line/70 transition duration-300 group-hover:ring-accent/70">
          <Link href={detailHref(e.key)} className="block">
            <EntityImage e={e} aspect="2/3" className="transition duration-500 group-hover:scale-[1.04]" />
            <span className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/80 to-transparent" />
            {streams.length > 0 && <span className="absolute bottom-2 left-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[11px] text-white">{streams[0]}</span>}
            {r.explore && <span className="absolute left-2 top-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[11px] text-white">{T("New for you")}</span>}
          </Link>
          <div className="absolute right-1.5 top-1.5 flex gap-1 transition pointer-fine:md:opacity-0 pointer-fine:md:group-hover:opacity-100 pointer-fine:md:group-focus-within:opacity-100">
            <button onClick={list}
                    className={`grid h-8 w-8 place-items-center pointer-coarse:h-10 pointer-coarse:w-10 rounded-full text-sm backdrop-blur ${listed ? "bg-accent text-bg" : "bg-black/60 text-white hover:bg-black/80"}`}
                    aria-label={listed ? T("Remove from my list") : T("Add to my list")} title={listed ? T("On my list") : T("Add to my list")}>{listed ? "✓" : "+"}</button>
            <button onClick={() => setWhy(!why)} aria-expanded={why} aria-label={T("Not for me")} title={T("Not for me")}
                    className="grid h-8 w-8 place-items-center pointer-coarse:h-10 pointer-coarse:w-10 rounded-full bg-black/60 text-sm text-white backdrop-blur hover:bg-black/80">✕</button>
          </div>
        </div>
        <div className="min-w-0 px-0.5">
          <Link href={detailHref(e.key)} className="line-clamp-1 text-sm font-medium hover:text-accent">{e.title}</Link>
          <p className="text-xs text-muted">
            <span className={pct >= 70 ? "text-like" : pct >= 45 ? "text-accent" : ""}>{pct}{T("% match")}</span>
            {f.y ? `  ·  ${f.y}` : ""}{f.k === "tv" ? T("  ·  Series") : f.rt ? `  ·  ${fmtRuntime(f.rt)}` : ""}
          </p>
          {showWhy && <p className="mt-0.5 line-clamp-2 text-xs leading-snug text-muted">{r.why}</p>}
          {why && <NotForMe onPick={reject} film />}
        </div>
      </article>
    );
  }
  return (
    <article className="group card flex flex-col overflow-hidden">
      <Link href={detailHref(e.key)} className="tilt relative block overflow-hidden" {...tilt}>
        <EntityImage e={e} aspect={cfg?.aspect ?? "2/3"} className="transition duration-500 group-hover:scale-[1.03]" />
        {r.explore && <span className="absolute left-2 top-2 rounded-full bg-black/70 px-2 py-0.5 text-[11px] text-white">{T("New for you")}</span>}
        {streams.length > 0 && (
          <span className="absolute bottom-2 left-2 rounded-full bg-black/75 px-2 py-0.5 text-[11px] text-white">{streams.join(" · ")}</span>
        )}
      </Link>
      <div className="flex flex-1 flex-col gap-1.5 p-3">
        <Link href={detailHref(e.key)} className="line-clamp-2 font-semibold leading-snug hover:text-accent">
          {e.title}
        </Link>
        <p className="line-clamp-2 text-xs text-muted">{meta.filter(Boolean).join(" · ")}</p>
        <Match p={r.p} film={r.entity.film} score={typeof e.item?.meta?.score === "number" ? e.item.meta.score : undefined} compact />
        {showWhy && <p className="line-clamp-3 text-[13px] leading-snug text-ink/85">{r.why}</p>}
        <div className="mt-auto flex gap-2 pt-1">
          <button
            onClick={list}
            className="btn-ghost flex-1 whitespace-nowrap px-2 py-1.5 text-xs"
            title={listed ? T("Remove from my list") : T("Add to my list")}
          >
            {listed ? T("✓ Listed") : T("+ List")}
          </button>
          <button onClick={() => setWhy(!why)} className="btn-ghost min-w-10 px-2 py-1.5 text-xs text-muted" title={T("Not for me")} aria-label={T("Not for me")} aria-expanded={why}>
            ✕
          </button>
        </div>
        {why && <NotForMe onPick={reject} film={!!f} />}
      </div>
    </article>
  );
}

/** "Not for me because…": one tap, and the reason teaches the model something specific. */
export const NOT_FOR_ME: [string, Action, string | undefined][] = [
  ["Not my genre", "never", "Not my genre"],
  ["Too long", "never", "Too long"],
  ["Seen it, didn't like it", "disliked", undefined],
  ["Not in the mood", "later", undefined],
  ["Just not for me", "never", undefined],
];

function NotForMe({ onPick, film }: { onPick: (a: Action, chip?: string) => void; film: boolean }) {
  const T = useT();
  return (
    <div className="mt-1 flex flex-wrap gap-1" role="group" aria-label={T("Why not?")}>
      {NOT_FOR_ME.filter(([l]) => film || l !== "Too long").map(([label, a, chip]) => (
        <button key={label} className="chip text-[11px]" onClick={() => onPick(a, chip)}>{T(label)}</button>
      ))}
    </div>
  );
}

export function Progress({ value, label, className = "" }: { value: number; label?: string; className?: string }) {
  const T = useT();
  return (
    <div className={className}>
      {label && <div className="mb-1 flex justify-between text-xs text-muted"><span>{T(label)}</span><span>{Math.round(value * 100)}%</span></div>}
      <div className="h-1.5 overflow-hidden rounded-full bg-panel-2">
        <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${Math.max(2, value * 100)}%` }} />
      </div>
    </div>
  );
}

export function Row({ title, href, onAll, children, hint }: { title: string; href?: string; onAll?: () => void; children: React.ReactNode; hint?: string }) {
  const T = useT();
  return (
    <section>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl md:text-3xl">{T(title)}</h2>
          {hint && <p className="text-xs text-muted">{T(hint)}</p>}
        </div>
        {href && <Link href={href} className="shrink-0 text-sm text-accent">{T("See all →")}</Link>}
        {onAll && <button onClick={onAll} className="shrink-0 text-sm text-accent">{T("See all →")}</button>}
      </div>
      <div className="stagger no-scrollbar -mx-4 flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pb-2 [&>*]:w-40 [&>*]:shrink-0 [&>*]:snap-start sm:[&>*]:w-48">{children}</div>
    </section>
  );
}
