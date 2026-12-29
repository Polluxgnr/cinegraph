"use client";

import { useMemo, useState } from "react";
import { EventCard } from "@/components/PlaceTravel";
import { eventDate, eventTiming, EVENT_KINDS, monthName, useEvents } from "@/lib/events";
import { fmtNum } from "@/lib/format";
import { useQueryParam } from "@/lib/hooks";
import { countryName, useT } from "@/lib/i18n";

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Events and festivals worldwide, filterable: "in March", "music festivals", upcoming or past, one country. */
export default function Events() {
  const T = useT();
  const all = useEvents();
  const [month, setMonth] = useQueryParam("m");
  const [kind, setKind] = useQueryParam("kind");
  const [when, setWhen] = useQueryParam("when");
  const [cc, setCc] = useQueryParam("cc");
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(60);
  const tab = when ?? "upcoming";

  const list = useMemo(() => {
    if (!all) return [];
    const f = fold(q.trim());
    const m = month == null ? null : Number(month);
    return all.filter((e) =>
      (m == null || e.months?.includes(m)) && (!kind || e.kind === kind) && (!cc || e.cc?.includes(cc)) &&
      (!f || fold(`${e.name} ${e.fr ?? ""} ${e.where ?? ""}`).includes(f)) &&
      (tab === "all" || eventTiming(e) === tab || (tab === "upcoming" && eventTiming(e) === "recurring" && m != null)),
    ).sort((a, b) => tab === "past" ? (eventDate(b) ?? "").localeCompare(eventDate(a) ?? "")
      : tab === "upcoming" ? (eventDate(a) ?? "9").localeCompare(eventDate(b) ?? "9") || b.pop - a.pop : b.pop - a.pop);
  }, [all, month, kind, cc, q, tab]);

  return (
    <div className="space-y-5">
      <header>
        <h1 className="font-display text-4xl md:text-5xl">{T("Events & festivals")}</h1>
        <p className="text-sm text-muted">{T("Festivals, carnivals, celebrations and big events around the world, to plan a trip around one (Wikidata, CC0).")}</p>
      </header>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={T("When")}>
        {([["upcoming", "Upcoming"], ["recurring", "Every year"], ["past", "Past"], ["all", "All"]] as const).map(([k, label]) => (
          <button key={k} aria-pressed={tab === k} className="chip text-sm" data-on={tab === k} onClick={() => setWhen(k === "upcoming" ? null : k)}>{T(label)}</button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select value={month ?? ""} onChange={(e) => setMonth(e.target.value || null)} className="chip bg-transparent text-sm capitalize" aria-label={T("Month")} data-testid="event-month">
          <option value="">{T("Any month")}</option>
          {Array.from({ length: 12 }, (_, m) => <option key={m} value={m}>{monthName(m, T.lang)}</option>)}
        </select>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={T("Search an event or a city…")} aria-label={T("Search an event or a city…")} type="search"
               className="min-w-0 flex-1 rounded-xl border border-line bg-panel px-3 py-1.5 text-sm outline-none focus:border-accent" />
        {cc && <button className="chip text-xs" data-on onClick={() => setCc(null)}>{countryName(cc)} ✕</button>}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {EVENT_KINDS.map(([k, label, emoji]) => (
          <button key={k} className="chip text-xs" data-on={kind === k} aria-pressed={kind === k} onClick={() => setKind(kind === k ? null : k)}>{emoji} {T(label)}</button>
        ))}
      </div>
      {!all ? <div className="card h-40 animate-pulse" /> : (
        <>
          <p className="text-sm text-muted" data-testid="event-count">{T("{n} events", { n: list.length })}</p>
          <ul className="grid gap-2 md:grid-cols-2">
            {list.slice(0, shown).map((e) => <EventCard key={e.id} ev={e} />)}
          </ul>
          {list.length > shown && <button className="btn-ghost w-full" onClick={() => setShown(shown + 60)}>{T("Show more ({n} left)", { n: fmtNum(list.length - shown) })}</button>}
          {all.length > 0 && !list.length && (
            <div className="card flex flex-wrap items-center justify-between gap-3 p-4 text-sm text-muted" data-testid="events-empty">
              {T("No event matches these filters.")}
              <button className="btn-ghost text-sm" onClick={() => { setMonth(null); setKind(null); setCc(null); setQ(""); setWhen("all"); }}>{T("Show every event")}</button>
            </div>
          )}
          {all.length === 0 && <p className="card p-4 text-sm text-muted">{T("The event list comes with the weekly catalogue update.")}</p>}
        </>
      )}
    </div>
  );
}
