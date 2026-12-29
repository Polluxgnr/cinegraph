"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import Waiting from "@/components/Waiting";
import { Face } from "@/components/CastStrip";
import RecCard from "@/components/RecCard";
import { type FilmData, isFilmData } from "@/lib/data";
import { setFollow } from "@/lib/follow";
import { useDomain } from "@/lib/hooks";
import { useT } from "@/lib/i18n";
import { careerInCatalog, mainRole, personHref, personIndex, personMeta, type PersonMeta, type Role, searchPeople, suggestedPeople } from "@/lib/people";
import { ACTION_VALUE, useStore } from "@/lib/store";
import { useRecs } from "@/lib/useRecs";

interface Row { name: string; i?: number; role?: Role; titles: number[] }

/** Everyone you follow (directors, writers, actors...), what of theirs you haven't seen, and who to add. */
export default function PeoplePage() {
  const load = useDomain("films");
  const { data } = load;
  if (!data) return <Waiting load={load} />;
  return isFilmData(data) ? <People d={data} /> : null;
}

const rowOf = (d: FilmData, name: string, i = personIndex(d, name)): Row => {
  if (i == null) return { name, titles: [] };
  const c = careerInCatalog(d, i);
  return { name, i, role: mainRole(c), titles: c.map((x) => x.row) };
};

function People({ d }: { d: FilmData }) {
  const T = useT();
  const [q, setQ] = useState("");
  const [role, setRole] = useState<Role | null>(null);
  const following = useStore((s) => s.settings.following);
  const feedback = useStore((s) => s.feedback);

  const all = useMemo(() => Object.entries(following ?? {}).map(([name, v]) => ({ ...rowOf(d, name), v })).sort((a, b) => a.name.localeCompare(b.name)), [d, following]);
  const followed = all.filter((p) => p.v === 1);
  const avoided = all.filter((p) => p.v === -1);
  const found = useMemo(() => searchPeople(d, q, 12).map((i) => rowOf(d, d.people[i], i)), [d, q]);
  const suggestions = useMemo(() => suggestedPeople(d, feedback, following ?? {}).map((i) => rowOf(d, d.people[i], i)), [d, feedback, following]);
  const roles = [...new Set(followed.flatMap((p) => p.role ?? []))];
  const shown = role ? followed.filter((p) => p.role === role) : followed;

  const keys = useMemo(() => new Set(all.filter((p) => p.v === 1).flatMap((p) => p.titles.map((r) => d.entities[r].key))), [all, d]);
  const recs = useRecs(d, { n: 20, explore: 0, includeListed: true, noCaps: true, filter: (e) => keys.has(e.key) }, `people|${followed.map((p) => p.name).join(",")}`);

  return (
    <div className="space-y-10">
      <header>
        <h1 className="font-display text-4xl md:text-5xl">{T("People I follow")}</h1>
        <p className="mt-1 max-w-2xl text-sm text-muted">{T("Following someone makes their films count like two you loved; avoiding, like two you disliked.")}</p>
      </header>

      <section className="space-y-3">
        <input value={q} onChange={(e) => setQ(e.target.value)} type="search" aria-label={T("Find someone")}
               placeholder={T("Find a director, a writer, an actor: a first name or a last name is enough")}
               className="w-full rounded-xl border border-line bg-panel px-4 py-3 outline-none placeholder:text-muted/70 focus:border-accent" />
        {q.trim().length > 1 && (found.length
          ? <Grid d={d} rows={found} testid="people-found" />
          : <p className="text-sm text-muted">{T("Nobody by that name in the catalogue. Try only the last name.")}</p>)}
      </section>

      {followed.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <h2 className="mr-3 font-display text-2xl md:text-3xl">{T("You follow")} <span className="text-base text-muted">{followed.length}</span></h2>
            {roles.length > 1 && [null, ...roles].map((r) => <button key={r ?? "all"} className="chip text-xs" data-on={role === r} aria-pressed={role === r} onClick={() => setRole(r)}>{T(r ?? "All")}</button>)}
          </div>
          <Grid d={d} rows={shown} testid="people-followed" />
        </section>
      )}

      {followed.length > 0 && !!recs?.length && (
        <section className="space-y-3">
          <h2 className="font-display text-2xl md:text-3xl">{T("Theirs, that you haven't answered")}</h2>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">{recs.map((r) => <RecCard key={r.entity.key} r={r} showWhy={false} />)}</div>
        </section>
      )}

      {suggestions.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-display text-2xl md:text-3xl">{followed.length ? T("You also like their work") : T("Start with people whose work you like")}</h2>
          <Grid d={d} rows={suggestions} testid="people-suggested" />
        </section>
      )}
      {!followed.length && !suggestions.length && <p className="text-sm text-muted">{T("Search for someone above, or rate a few films: the people behind those you like will show here.")}</p>}

      {avoided.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-display text-2xl">{T("Avoided")}</h2>
          <Grid d={d} rows={avoided} testid="people-avoided" />
        </section>
      )}
    </div>
  );
}

function Grid({ d, rows, testid }: { d: FilmData; rows: Row[]; testid: string }) {
  return <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid={testid}>{rows.map((p) => <PersonRow key={p.name} d={d} p={p} />)}</ul>;
}

function PersonRow({ d, p }: { d: FilmData; p: Row }) {
  const T = useT();
  const state = useStore((s) => s.settings.following?.[p.name]);
  const seen = useStore((s) => p.titles.filter((r) => { const f = s.feedback[d.entities[r].key]; return f && ACTION_VALUE[f.action] != null; }).length);
  const [meta, setMeta] = useState<PersonMeta>();
  useEffect(() => {
    let live = true;
    if (p.i != null) personMeta(p.i).then((m) => live && setMeta(m)).catch(() => {});
    return () => {
      live = false;
    };
  }, [p.i]);
  const what = [p.role && T(p.role), p.titles.length && T(p.titles.length === 1 ? "{n} title" : "{n} titles", { n: p.titles.length }), seen && T("{n} rated", { n: seen })].filter(Boolean).join(", ");
  return (
    <li className="card flex min-w-0 items-center gap-3 p-2.5">
      <Link href={personHref(p.i, p.name)} className="group flex min-w-0 flex-1 items-center gap-3">
        <Face name={p.name} meta={meta} size={52} />
        <span className="min-w-0">
          <span className="block truncate font-medium group-hover:text-accent">{p.name}</span>
          <span className="block truncate text-xs text-muted">{what || T("Not in the catalogue right now")}</span>
        </span>
      </Link>
      <button className={`${state === 1 ? "btn" : "btn-ghost"} shrink-0 px-3 py-1.5 text-xs`} aria-pressed={state === 1}
              onClick={() => setFollow(p.name, state ? null : 1)} aria-label={`${state === 1 ? T("Unfollow") : state === -1 ? T("Stop avoiding") : T("Follow")} ${p.name}`}>
        {state === 1 ? T("★ Following") : state === -1 ? T("Stop avoiding") : T("☆ Follow")}
      </button>
    </li>
  );
}
