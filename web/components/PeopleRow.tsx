"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Face } from "@/components/CastStrip";
import type { FilmData } from "@/lib/data";
import { useT } from "@/lib/i18n";
import { careersOf, mainRole, personHref, personMeta, type PersonMeta, searchPeople, whenPeopleRead } from "@/lib/people";
import { useStore } from "@/lib/store";

/** People matching the search, best known first; each opens their page. */
export default function PeopleRow({ d, q }: { d: FilmData; q: string }) {
  const T = useT();
  const [people, setPeople] = useState<{ i: number; n: number; main: ReturnType<typeof mainRole> }[]>([]);
  useEffect(() => whenPeopleRead(d, () => {
    const found = searchPeople(d, q);
    const careers = careersOf(d, found);
    setPeople(found.map((i) => ({ i, n: careers.get(i)!.length, main: mainRole(careers.get(i)!) })));
  }), [d, q]);
  const following = useStore((s) => s.settings.following ?? {});
  const [metas, setMetas] = useState<Record<number, PersonMeta>>({});
  useEffect(() => {
    let live = true;
    Promise.all(people.map((p) => personMeta(p.i).then((m) => [p.i, m] as const))).then((xs) => live && setMetas(Object.fromEntries(xs)));
    return () => {
      live = false;
    };
  }, [people]);

  if (!people.length) return null;
  return (
    <section className="space-y-2" data-testid="people-results">
      <h2 className="text-[11px] uppercase tracking-[0.18em] text-muted">{T("People")}</h2>
      <div className="no-scrollbar -mx-4 flex gap-4 overflow-x-auto px-4 pb-1">
        {people.map((p) => (
          <Link key={p.i} href={personHref(p.i, d.people[p.i])} className="group w-24 shrink-0 text-center">
            <div className="mx-auto w-fit transition duration-300 group-hover:-translate-y-1"><Face name={d.people[p.i]} meta={metas[p.i]} size={80} /></div>
            <p className="mt-1.5 line-clamp-2 text-xs font-medium leading-tight group-hover:text-accent">{d.people[p.i]}{following[d.people[p.i]] === 1 ? " ★" : ""}</p>
            <p className="text-[10px] text-muted">{T(p.main)} · {p.n}</p>
          </Link>
        ))}
      </div>
    </section>
  );
}
