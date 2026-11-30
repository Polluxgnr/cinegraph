"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useMemo, useState } from "react";
import { eventDate, eventDesc, eventName, eventsFor, eventTiming, fmtDate, kindEmoji, monthName, type PlaceEvent, useEvents } from "@/lib/events";
import { useT } from "@/lib/i18n";
import { coordOf } from "@/lib/spots";
import { setSettings, useStore } from "@/lib/store";
import { tipCat, tipsNear } from "@/lib/tips";
import { AIRPORTS, airport, dayCost, flightEstimate, flightLinks, nearestAirport, priceLevel } from "@/lib/travel";
import type { Entity } from "@/lib/types";

const SpotMap = dynamic(() => import("@/components/SpotMap"), { ssr: false, loading: () => <div className="h-56 animate-pulse rounded-2xl bg-panel" /> });

/** Your home airport (synced): flights in Destinations are priced and searched from there. */
export function HomeAirport({ className = "" }: { className?: string }) {
  const T = useT();
  const code = useStore((s) => s.settings.homeAirport) ?? "CDG";
  const sorted = useMemo(() => [...AIRPORTS].sort((a, b) => a.city.localeCompare(b.city)), []);
  return (
    <select value={code} onChange={(e) => setSettings({ homeAirport: e.target.value })} aria-label={T("Home airport")} data-testid="home-airport"
            className={`rounded-lg border border-line bg-panel px-2 py-1 text-sm ${className}`}>
      {sorted.map((a) => <option key={a.code} value={a.code}>{a.city} ({a.code})</option>)}
    </select>
  );
}

const eur = (n: number, lang: string) => n.toLocaleString(lang === "fr" ? "fr-FR" : "en-GB", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });

/** Getting there (flight estimate + searches) and living there (cost of a day), side by side. */
export function PlaceBudget({ e }: { e: Entity }) {
  const T = useT();
  const lang = T.lang;
  const home = airport(useStore((s) => s.settings.homeAirport));
  const at = coordOf(e);
  const cost = dayCost(e);
  const plr = priceLevel(e);
  const dest = at && !e.tags.includes("country") ? nearestAirport(at) : null;
  const est = at ? flightEstimate(home, at) : null;
  const links = flightLinks(home, { name: e.item?.title ?? e.title, airport: dest }, lang);
  if (!at && !cost) return null;
  return (
    <section className="card grid gap-5 p-5 md:grid-cols-2" data-testid="budget">
      <div className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-2xl">✈️ {T("Getting there")}</h2>
          <label className="flex items-center gap-1.5 text-xs text-muted">{T("from")} <HomeAirport /></label>
        </div>
        {est ? (
          <>
            <p className="font-display text-3xl tabular-nums" data-testid="flight-estimate">{eur(est.low, lang)} – {eur(est.high, lang)}</p>
            <p className="text-xs text-muted">{T("Estimated return economy fare · {km} km · about {h} h of flight", { km: est.km.toLocaleString(lang === "fr" ? "fr-FR" : "en-GB"), h: est.hours })}</p>
          </>
        ) : at && <p className="text-sm text-muted">{T("Close to home: the train or the car is probably better.")}</p>}
        <div className="flex flex-wrap gap-2 pt-1">
          {links.map((l) => <a key={l.name} href={l.url} target="_blank" rel="noreferrer" className="btn-ghost px-3 py-1.5 text-xs">{l.name} ↗</a>)}
        </div>
        <p className="text-[11px] text-muted">{T("An estimate from the distance (no free source of real fares exists); the links open real prices{to}.", { to: dest ? ` (${home.code} → ${dest.code})` : "" })}</p>
      </div>
      {cost && (
        <div className="space-y-2">
          <h2 className="font-display text-2xl">💶 {T("A day there")}</h2>
          <div className="grid grid-cols-3 gap-2 text-center" data-testid="day-cost">
            {([["Budget", cost[0]], ["Mid-range", cost[1]], ["Comfort", cost[2]]] as const).map(([k, v]) => (
              <div key={k} className="rounded-xl bg-panel-2 px-2 py-3">
                <p className="text-[11px] uppercase tracking-[0.14em] text-muted">{T(k)}</p>
                <p className="font-display text-2xl tabular-nums">{eur(v, lang)}</p>
              </div>
            ))}
          </div>
          {plr != null && <p className="text-xs text-ink/80">{plr < 0.95 ? T("Prices about {n}% lower than in France", { n: Math.round((1 - plr) * 100) }) : plr > 1.05 ? T("Prices about {n}% higher than in France", { n: Math.round((plr - 1) * 100) }) : T("Prices about the same as in France")}</p>}
          <p className="text-[11px] text-muted">{T("Per person and per day, flights excluded: a bed, three meals, local transport and one visit. Scaled from a day in France (60 / 130 / 280 €) by the World Bank price level ratio (CC BY 4.0).")}</p>
        </div>
      )}
    </section>
  );
}

/** Your tips around this destination, on a small map, with a shortcut to add one here. */
export function PlaceTips({ e }: { e: Entity }) {
  const T = useT();
  const tips = useStore((s) => s.tips ?? []);
  const at = coordOf(e);
  const near = useMemo(() => tipsNear(e, tips, at), [e, tips, at?.lat, at?.lon]); // eslint-disable-line react-hooks/exhaustive-deps
  const points = useMemo(() => near.map((t) => ({ id: t.id, lat: t.lat, lon: t.lon, label: `${tipCat(t.category).emoji} ${t.title}`, color: tipCat(t.category).color })), [near]);
  if (!at) return null;
  const addHref = `/map/?at=${at.lat},${at.lon}&where=${encodeURIComponent(e.title)}`;
  return (
    <section className="card space-y-3 p-5" data-testid="place-tips">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-2xl">📍 {T("My tips here")}</h2>
        <div className="flex gap-2">
          <Link href={addHref} className="btn-ghost px-3 py-1.5 text-xs">{T("+ Add a tip")}</Link>
          {near.length > 0 && <Link href="/map/" className="btn-ghost px-3 py-1.5 text-xs">{T("My map")} →</Link>}
        </div>
      </div>
      {near.length ? (
        <>
          <SpotMap points={points} className="h-56" />
          <ul className="grid gap-2 sm:grid-cols-2">
            {near.map((t) => (
              <li key={t.id} className="rounded-xl bg-panel-2 p-2.5 text-sm">
                <p className="font-medium">{tipCat(t.category).emoji} {t.title}</p>
                {t.note && <p className="line-clamp-2 text-xs text-ink/80">{t.note}</p>}
                {t.url && <a href={t.url} target="_blank" rel="noreferrer" className="text-xs text-accent">{T("Open link ↗")}</a>}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="text-sm text-muted">{T("No tips around here yet: cliff-diving spots, good deals, restaurants you were told about… Add them, or save places from an Agora answer.")}</p>
      )}
    </section>
  );
}

export function EventCard({ ev, compact = false }: { ev: PlaceEvent; compact?: boolean }) {
  const T = useT();
  const lang = T.lang;
  const timing = eventTiming(ev);
  const when = eventDate(ev);
  return (
    <li className="card flex gap-3 overflow-hidden p-0" data-testid="event">
      {/* eslint-disable-next-line @next/next/no-img-element -- Wikimedia Commons */}
      {!compact && <div className="w-24 shrink-0 bg-panel-2">{ev.img && <img src={ev.img} alt="" className="h-full w-full object-cover" loading="lazy" />}</div>}
      <div className={`min-w-0 flex-1 space-y-0.5 ${compact ? "p-2.5" : "py-2.5 pr-3"}`}>
        <p className="font-medium leading-snug">{kindEmoji(ev.kind)} {eventName(ev, lang)}</p>
        <p className="text-xs text-muted">
          {[ev.where, ev.months?.length ? ev.months.map((m) => monthName(m, lang)).join(", ") : null].filter(Boolean).join(" · ")}
        </p>
        {when && <p className={`text-xs ${timing === "upcoming" ? "text-like" : "text-muted"}`}>{timing === "upcoming" ? T("Next: {d}", { d: fmtDate(when, lang) }) : T("Took place {d}", { d: fmtDate(when, lang) })}</p>}
        {!compact && eventDesc(ev, lang) && <p className="line-clamp-2 text-xs text-ink/75">{eventDesc(ev, lang)}</p>}
        <a href={`https://www.wikidata.org/wiki/${ev.id}`} target="_blank" rel="noreferrer" className="text-[11px] text-muted hover:text-ink">Wikidata ↗</a>
      </div>
    </li>
  );
}

/** Events and festivals at this destination: a 12-month strip, then upcoming, recurring and past ones. */
export function PlaceEvents({ e }: { e: Entity }) {
  const T = useT();
  const lang = T.lang;
  const all = useEvents();
  const at = coordOf(e);
  const evs = useMemo(() => (all ? eventsFor(e, at, all) : []), [all, e, at?.lat, at?.lon]); // eslint-disable-line react-hooks/exhaustive-deps
  const [month, setMonth] = useState<number | null>(null);
  const [past, setPast] = useState(false);
  if (!all || !evs.length) return null;
  const byMonth = Array.from({ length: 12 }, (_, m) => evs.filter((x) => x.months?.includes(m)).length);
  const inMonth = month == null ? evs : evs.filter((x) => x.months?.includes(month));
  const upcoming = inMonth.filter((x) => eventTiming(x) === "upcoming").sort((a, b) => (eventDate(a) ?? "").localeCompare(eventDate(b) ?? ""));
  const recurring = inMonth.filter((x) => eventTiming(x) === "recurring");
  const gone = inMonth.filter((x) => eventTiming(x) === "past").sort((a, b) => (eventDate(b) ?? "").localeCompare(eventDate(a) ?? ""));
  const max = Math.max(1, ...byMonth);
  return (
    <section className="card space-y-4 p-5" data-testid="place-events">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-2xl">🎉 {T("Events & festivals")}</h2>
        <Link href={`/events/${e.tags.includes("country") && e.item?.meta?.cc ? `?cc=${e.item.meta.cc}` : ""}`} className="text-xs text-accent">{T("All events →")}</Link>
      </div>
      <div className="grid grid-cols-12 gap-1" role="group" aria-label={T("Events by month")}>
        {byMonth.map((n, m) => (
          <button key={m} onClick={() => setMonth(month === m ? null : m)} className={`flex h-16 flex-col items-center justify-end rounded-lg pb-1 ${month === m ? "bg-accent/20" : "hover:bg-panel-2"}`}
                  aria-label={`${monthName(m, lang)}: ${n}`} aria-pressed={month === m}>
            <span className="w-2.5 rounded-full bg-accent" style={{ height: `${(n / max) * 32}px`, opacity: n ? 1 : 0.15, minHeight: 3 }} />
            <span className="text-[11px] capitalize text-muted">{monthName(m, lang).slice(0, 3)}</span>
          </button>
        ))}
      </div>
      {month != null && <p className="text-sm">{T("In {m}", { m: monthName(month, lang) })}: <b>{inMonth.length}</b></p>}
      {upcoming.length > 0 && <div><p className="mb-1.5 text-[11px] uppercase tracking-[0.14em] text-muted">{T("Upcoming")}</p><ul className="grid gap-2 md:grid-cols-2">{upcoming.slice(0, 8).map((x) => <EventCard key={x.id} ev={x} />)}</ul></div>}
      {recurring.length > 0 && <div><p className="mb-1.5 text-[11px] uppercase tracking-[0.14em] text-muted">{T("Every year")}</p><ul className="grid gap-2 md:grid-cols-2">{recurring.slice(0, 10).map((x) => <EventCard key={x.id} ev={x} />)}</ul></div>}
      {gone.length > 0 && (
        <div>
          <button className="text-[11px] uppercase tracking-[0.14em] text-muted hover:text-ink" onClick={() => setPast(!past)}>{T("Past")} ({gone.length}) {past ? "▾" : "▸"}</button>
          {past && <ul className="mt-1.5 grid gap-2 md:grid-cols-2">{gone.slice(0, 10).map((x) => <EventCard key={x.id} ev={x} compact />)}</ul>}
        </div>
      )}
      {inMonth.length === 0 && <p className="text-sm text-muted">{T("Nothing known that month.")}</p>}
      <p className="text-[11px] text-muted">{T("From Wikidata (CC0): recurring festivals with their usual month and next date when known.")}</p>
    </section>
  );
}

/** One line for the climate card: what's on in a given month. */
export function MonthEvents({ e, month }: { e: Entity; month: number }) {
  const T = useT();
  const all = useEvents();
  const at = coordOf(e);
  const evs = useMemo(() => (all ? eventsFor(e, at, all).filter((x) => x.months?.includes(month)) : []), [all, e, month, at?.lat, at?.lon]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!evs.length) return null;
  return <p className="text-xs" data-testid="month-events">🎉 {evs.slice(0, 3).map((x) => eventName(x, T.lang)).join(", ")}{evs.length > 3 ? ` ${T("+{n} more", { n: evs.length - 3 })}` : ""}</p>;
}
