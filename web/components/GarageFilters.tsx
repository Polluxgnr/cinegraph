"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef } from "react";
import RecCard, { Row } from "@/components/RecCard";
import type { DomainData } from "@/lib/data";
import { context, scoreOne } from "@/lib/engine/recommend";
import { fmtNum, rangeName } from "@/lib/format";
import { decadesIn, FAMILIES, type Family, familyCounts, familyOf, isFamily, type Kind, KINDS, kindCounts, kindOf, mainKind, makerOf, decadeOf, makersIn, ORDERS, SPEC_FILTERS, topOf } from "@/lib/garage";
import { useKept, useQueryParam } from "@/lib/hooks";
import { useT } from "@/lib/i18n";
import { getState } from "@/lib/store";
import type { Entity } from "@/lib/types";
import { useTaste } from "@/lib/useRecs";

/**
 * What the garage's search is set to. The family lives in the address (?f=moto, ?f=all for everything): each one is a page
 * to link to. Without it you are among the cars, or everywhere as soon as you type a name.
 */
export function useGarageFilter(d: DomainData | null, typing: boolean) {
  const [param, setParam] = useQueryParam("f");
  const family: Family | null = isFamily(param) ? param : param === "all" || typing ? null : "car";
  const [maker, setMaker] = useQueryParam("m");
  const [asked, setKind] = useKept<Kind | null>("gKind", null);
  const [decade, setDecade] = useKept<number | null>("gDecade", null);
  const [specs, setSpecs] = useKept<Record<string, string>>("specs", {}); // filter -> chosen option
  const kinds = useMemo(() => (d?.name === "cars" ? kindCounts(d.entities, family) : new Map<Kind, number>()), [d, family]);
  const kind = asked && kinds.has(asked) ? asked : typing ? null : mainKind(kinds);
  const filters = family ? SPEC_FILTERS[family] : [];
  const clear = () => { setSpecs({}); setMaker(null); setDecade(null); };
  return {
    family, maker, kind, decade, specs, kinds, filters, setMaker, setKind, setDecade, clear,
    setFamily: (f: Family | "all") => { setParam(f); setKind(null); clear(); },
    setSpec: (k: string, v: string | null) => setSpecs((o) => { const n = { ...o }; if (v) n[k] = v; else delete n[k]; return n; }),
    any: !!maker || !!decade || filters.some((f) => specs[f.key]),
    keeps: (e: Entity) => (!family || familyOf(e) === family) && (!kind || kindOf(e) === kind) && (!maker || makerOf(e) === maker)
      && (!decade || decadeOf(e) === decade) && filters.every((f) => !specs[f.key] || f.keeps(e, specs[f.key])),
    key: [family, kind, maker, decade, JSON.stringify(specs)].join("/"),
  };
}
export type GarageFilter = ReturnType<typeof useGarageFilter>;

/** The family first, then one line of menus: maker, price, and the figures that family is judged by. */
export default function GarageFilters({ d, g }: { d: DomainData; g: GarageFilter }) {
  const T = useT();
  const counts = useMemo(() => familyCounts(d.entities), [d]);
  const some = useMemo(() => {
    const inKind = d.entities.filter((e) => !g.kind || kindOf(e) === g.kind);
    const here = inKind.filter((e) => !g.family || familyOf(e) === g.family);
    // a menu only where it has something to choose from, a choice only where it keeps something
    const menus = g.filters.map((f) => ({ f, options: f.options.map((o) => [o, here.filter((e) => f.keeps(e, o)).length] as const).filter(([o, n]) => n || g.specs[f.key] === o) })).filter((x) => x.options.length);
    return { menus, makers: makersIn(inKind, g.family), decades: decadesIn(inKind, g.family) };
  }, [d, g.family, g.kind, g.filters, g.specs]);
  // the chosen family in view, even the last of the line (the page itself doesn't move)
  const chips = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const line = chips.current, on = line?.querySelector<HTMLElement>("[data-on='true']");
    if (line && on) line.scrollTo({ left: on.offsetLeft - line.offsetLeft - (line.clientWidth - on.offsetWidth) / 2 });
  }, [g.family]);
  const menu = "chip max-w-56 shrink-0 bg-transparent";
  return (
    <div className="space-y-3" data-testid="garage-filters">
      <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4" role="radiogroup" aria-label={T("Vehicle family")} data-testid="families" ref={chips}>
        {FAMILIES.filter((f) => counts.has(f.id)).map((f) => (
          <button key={f.id} className="chip shrink-0" role="radio" aria-checked={g.family === f.id} data-on={g.family === f.id} data-family={f.id} onClick={() => g.setFamily(f.id)}>
            {f.icon} {T(f.label)}
          </button>
        ))}
        <button className="chip shrink-0" role="radio" aria-checked={!g.family} data-on={!g.family} data-family="all" onClick={() => g.setFamily("all")}>{T("Everything")}</button>
      </div>
      {g.kinds.size > 1 && (
        <div className="flex w-fit max-w-full overflow-x-auto rounded-full border border-line bg-panel p-0.5 text-sm" role="radiogroup" aria-label={T("Show")} data-testid="kinds">
          {KINDS.filter(([k]) => g.kinds.has(k)).map(([k, l]) => (
            <button key={k} role="radio" aria-checked={g.kind === k} onClick={() => g.setKind(k)}
                    className={`shrink-0 rounded-full px-3 py-1 transition ${g.kind === k ? "bg-accent text-bg" : "text-muted hover:text-ink"}`}>
              {T(l)} <span className="text-[11px] tabular-nums opacity-70">{fmtNum(g.kinds.get(k)!)}</span>
            </button>
          ))}
        </div>
      )}
      <div className="no-scrollbar -mx-4 flex items-center gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
        <select value={g.maker ?? ""} onChange={(e) => g.setMaker(e.target.value || null)} className={menu} data-on={!!g.maker} aria-label={T("Maker")} data-testid="maker">
          <option value="">{T("Every maker")}</option>
          {g.maker && !some.makers.includes(g.maker) && <option value={g.maker}>{g.maker}</option>}
          {some.makers.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        {some.menus.map(({ f, options }) => (
          <select key={f.key} value={g.specs[f.key] ?? ""} onChange={(e) => g.setSpec(f.key, e.target.value || null)} className={menu} data-on={!!g.specs[f.key]} aria-label={T(f.label)} data-testid={`spec-${f.key}`}>
            <option value="">{T(f.label)}</option>
            {options.map(([o, n]) => <option key={o} value={o}>{/\d/.test(o) ? rangeName(o) : T(o)} ({fmtNum(n)})</option>)}
          </select>
        ))}
        {some.decades.length > 1 && (
          <select value={g.decade ?? ""} onChange={(e) => g.setDecade(e.target.value ? Number(e.target.value) : null)} className={menu} data-on={!!g.decade} aria-label={T("Decade")} data-testid="decade">
            <option value="">{T("Any decade")}</option>
            {some.decades.map((x) => <option key={x} value={x}>{T("{n}s", { n: x })}</option>)}
          </select>
        )}
        {g.family && <Link href={`/compare/?f=${g.family}`} className="chip shrink-0">⚖️ {T("Compare")}</Link>}
        {g.any && <button className="shrink-0 text-xs text-muted underline-offset-2 hover:text-ink hover:underline" onClick={g.clear}>{T("Reset")}</button>}
      </div>
      {some.menus.length > 0 && g.any && <p className="text-[11px] text-muted">{T("A filter on a figure shows only the models where it is known.")}</p>}
    </div>
  );
}

/** The best models of a family by what it is judged by: the most powerful, the lightest, the longest range. */
export function GarageBest({ d, family, onAll }: { d: DomainData; family: Family; onAll: (id: string) => void }) {
  const taste = useTaste();
  const rows = useMemo(() => {
    const s = getState();
    const c = context(d, s);
    const models = d.entities.filter((e) => familyOf(e) === family && kindOf(e) === "model" && !s.feedback[e.key]);
    return ORDERS[family].map((o) => ({ o, best: topOf(models, o, 12).map(({ e, v }) => ({ r: scoreOne(d, s, d.index.get(e.key)!, c), v })) })).filter((x) => x.best.length >= 6);
  }, [d, family, taste]); // eslint-disable-line react-hooks/exhaustive-deps
  return rows.map(({ o, best }) => (
    <div key={o.id} data-testid={`best-${o.id}`}>
      <Row title={o.label} onAll={() => onAll(o.id)}>
        {best.map(({ r, v }) => (
          <div key={r.entity.key} className="flex flex-col gap-1.5">
            <p className="font-display text-lg leading-none tabular-nums text-accent">{o.show(v)}</p>
            <RecCard r={r} showWhy={false} />
          </div>
        ))}
      </Row>
    </div>
  ));
}
