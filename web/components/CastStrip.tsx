"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { FilmData } from "@/lib/data";
import { useT } from "@/lib/i18n";
import { type Credit, type Credits, fullCredits, personHref, personIndex, personMeta, personName, photoUrl, type PersonMeta } from "@/lib/people";
import { useStore } from "@/lib/store";
import type { Film } from "@/lib/types";

/** Portrait (TMDB photo, else initials). */
export function Face({ name, meta, size = 96 }: { name: string; meta?: PersonMeta; size?: number }) {
  const src = photoUrl(meta?.img);
  const initials = name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  return (
    <div className="relative shrink-0 overflow-hidden rounded-full bg-panel-2 ring-1 ring-line" style={{ width: size, height: size }}>
      {src
        // eslint-disable-next-line @next/next/no-img-element -- TMDB profile photo
        ? <img src={src} alt={name} loading="lazy" className="h-full w-full object-cover" />
        : <span className={`absolute inset-0 grid place-items-center font-display text-muted ${size < 60 ? "text-sm" : "text-xl"}`}>{initials}</span>}
    </div>
  );
}

const FIRST = 14;

/** What the catalogue itself knows (main cast, key crew): shown at once, and for catalogues without full credits. */
function mainCredits(d: FilmData, f: Film, metas: Record<number, PersonMeta>): Credits {
  const row = (i: number, what: string): Credit => [metas[i]?.tm ?? 0, personName(d, i, metas[i]), what, metas[i]?.img ?? null];
  const crew = new Map<number, string[]>();
  const add = (ids: number[] | undefined, job: string) => ids?.forEach((i) => crew.set(i, [...(crew.get(i) ?? []), job]));
  add(f.dir, "Director");
  add(f.cre, "Creator");
  add(f.wri, "Writer");
  add(f.mus, "Music");
  return {
    cast: (f.cast ?? []).map((i, k) => row(i, f.chr?.[k] ?? "")).filter((c) => c[1]),
    crew: [...crew].map(([i, jobs]) => row(i, jobs.join(", "))).filter((c) => c[1]),
  };
}

/** Who is in it (billing order, with their character), then who made it (by job). Each opens the person's page. */
export default function CastStrip({ d, f }: { d: FilmData; f: Film }) {
  const T = useT();
  const [full, setFull] = useState<Credits | null>(null);
  const [metas, setMetas] = useState<Record<number, PersonMeta>>({});
  const [all, setAll] = useState(false);
  useEffect(() => {
    let live = true;
    fullCredits(f.id).then((c) => {
      if (!live) return;
      if (c) return setFull(c);
      const ids = [...new Set([...(f.dir ?? []), ...(f.cre ?? []), ...(f.wri ?? []), ...(f.mus ?? []), ...(f.cast ?? [])])];
      return Promise.all(ids.map((i) => personMeta(i).then((m) => [i, m] as const))).then((xs) => { if (live) setMetas(Object.fromEntries(xs)); });
    }).catch(() => {});
    return () => {
      live = false;
    };
  }, [f.id, f.cast?.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const { cast, crew } = useMemo(() => full ?? mainCredits(d, f, metas), [full, d, f, metas]);
  // one line per job, in the order the credits give them
  const jobs = useMemo(() => {
    const by = new Map<string, Credit[]>();
    for (const c of crew) for (const j of c[2].split(", ")) by.set(j, [...(by.get(j) ?? []), c]);
    const order = [...new Set(crew.flatMap((c) => c[2].split(", ").slice(0, 1)))];
    return [...by].sort((a, b) => rank(order, a[0]) - rank(order, b[0]));
  }, [crew]);

  if (!cast.length && !crew.length) return null;
  const shown = all ? cast : cast.slice(0, FIRST);
  return (
    <div className="space-y-8">
      {cast.length > 0 && (
        <section className="space-y-3" data-testid="cast">
          <h2 className="font-display text-2xl">{T("Cast")} <span className="text-base text-muted">{cast.length}</span></h2>
          <ul className={all ? "grid grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-5 lg:grid-cols-8" : "-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 md:mx-0 md:px-0"}>
            {shown.map((c) => <li key={`${c[0]}-${c[1]}`} className={all ? "min-w-0" : "w-28 shrink-0 snap-start"}><Person d={d} f={f} c={c} /></li>)}
          </ul>
          {cast.length > FIRST && (
            <button className="btn-ghost px-3 py-1.5 text-sm" onClick={() => setAll(!all)} aria-expanded={all}>
              {all ? T("Show the main cast only") : T("Show the whole cast ({n})", { n: cast.length })}
            </button>
          )}
        </section>
      )}
      {crew.length > 0 && (
        <section className="space-y-3" data-testid="crew">
          <h2 className="font-display text-2xl">{T("Crew")}</h2>
          <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
            {jobs.map(([job, people]) => (
              <div key={job} className="min-w-0">
                <dt className="mb-1.5 text-xs text-muted">{T(job)}</dt>
                <dd><Names d={d} f={f} people={people} /></dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </div>
  );
}

const rank = (order: string[], job: string) => (order.includes(job) ? order.indexOf(job) : order.length);

const hrefOf = (d: FilmData, f: Film, c: Credit) => personHref(personIndex(d, c[1]), c[1], { from: `films:${f.id}`, tm: c[0], img: c[3] });

function Person({ d, f, c }: { d: FilmData; f: Film; c: Credit }) {
  const followed = useStore((s) => s.settings.following?.[c[1]] === 1);
  return (
    <Link href={hrefOf(d, f, c)} className="group block text-center">
      <div className="mx-auto w-fit transition duration-300 group-hover:-translate-y-1"><Face name={c[1]} meta={{ img: c[3] ?? undefined }} /></div>
      <p className="mt-2 line-clamp-2 text-sm font-medium leading-tight group-hover:text-accent">{c[1]}{followed ? " ★" : ""}</p>
      {c[2] && <p className="mt-0.5 line-clamp-2 text-[11px] leading-tight text-muted">{c[2]}</p>}
    </Link>
  );
}

/** The people of one job: faces for the first ones, the rest behind a button. */
function Names({ d, f, people }: { d: FilmData; f: Film; people: Credit[] }) {
  const T = useT();
  const [all, setAll] = useState(false);
  const following = useStore((s) => s.settings.following ?? {});
  return (
    <ul className="space-y-1.5">
      {(all ? people : people.slice(0, 3)).map((c) => (
        <li key={c[0] || c[1]}>
          <Link href={hrefOf(d, f, c)} className="group flex items-center gap-2.5">
            <Face name={c[1]} meta={{ img: c[3] ?? undefined }} size={36} />
            <span className="min-w-0 truncate text-sm group-hover:text-accent">{c[1]}{following[c[1]] === 1 ? " ★" : ""}</span>
          </Link>
        </li>
      ))}
      {people.length > 3 && <li><button className="text-xs text-muted hover:text-ink" aria-expanded={all} onClick={() => setAll(!all)}>{all ? T("Show less") : T("{n} more", { n: people.length - 3 })}</button></li>}
    </ul>
  );
}
