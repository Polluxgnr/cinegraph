"use client";

import Link from "next/link";
import Waiting from "@/components/Waiting";
import { rangeName } from "@/lib/format";
import { dateLocale, languageName, useT, tagName } from "@/lib/i18n";

import { useDeferredValue, useEffect, useMemo, useRef } from "react";
import RecCard from "@/components/RecCard";
import WebLookup from "@/components/WebLookup";
import PeopleRow from "@/components/PeopleRow";
import PieceFromLink from "@/components/PieceFromLink";
import MyCards from "@/components/MyCards";
import StyleFilters, { useStyleFilter } from "@/components/StyleFilters";
import SubGenrePicker from "@/components/SubGenrePicker";
import { GROUPS, groupTest, isAnimation, isAnime } from "@/lib/groups";
import { subGenreTest } from "@/lib/subgenres";
import { cuisineOf, dietOf, type Diet, driveOf, engineOf, ENGINES, hpOf, MAINS, mainsOf, POWER, seatsOf, VIDEO_THEMES, videoThemes } from "@/lib/facets";
import type { FilmData } from "@/lib/data";
import { DOMAIN } from "@/lib/domains";
import { decadeOf, decadesIn, FAMILIES, type Family, familyCounts, familyOf, inRange, isFamily, type Kind, KINDS, kindOf, makerOf, makersIn, SPEC_FILTERS } from "@/lib/garage";
import { fits, isPiece } from "@/lib/pieces";
import { minutesOf, normTitle } from "@/lib/text";
import { useKept, useDomain, useQueryParam, useSpace } from "@/lib/hooks";
import type { Entity } from "@/lib/types";
import type { Sort } from "@/lib/browse";
import { describes } from "@/lib/engine/query";
import { warmSearch } from "@/lib/search";
import { useBrowse } from "@/lib/useBrowse";
import Described from "@/components/Described";
import WideResults from "@/components/WideTitles";
import { channelOf, useSubs } from "@/components/VideoHub";
import { ALLERGEN_ICON, type Allergen, allergensOf, type Effort, effortOf, fridgeMatch, fridgeTerms } from "@/lib/recipe";

export default function Discover() {
  const T = useT();
  const domain = useSpace();
  const load = useDomain(domain);
  const d = load.data;
  const [kind, setKind] = useKept<"any" | "movie" | "tv">("kind", "any");
  const [tag, setTag] = useKept<string | null>("tag", null);
  const [lang, setLang] = useKept<string | null>("lang", null);
  const [decade, setDecade] = useKept<number | null>("decade", null);
  const [maxRt, setMaxRt] = useKept<number | null>("maxRt", null);
  const [sort, setSort] = useKept<Sort>("sort", "match");
  const [showAnswered, setShowAnswered] = useKept("showAnswered", false);
  const [q, setQ] = useKept("q", "");
  const [more, setMore] = useKept("more", false); // films: the "More filters" panel
  const [theme, setTheme] = useKept<string | null>("theme", null); // videos
  const [vLen, setVLen] = useKept<string | null>("vLen", null);
  const [vLang, setVLang] = useKept<string | null>("vLang", null);
  const [vSubs, setVSubs] = useKept("vSubs", false);
  const mySubs = useSubs();
  const [cuisine, setCuisine] = useKept<string | null>("cuisine", null); // recipes
  const [main, setMain] = useKept<string | null>("main", null);
  const [diet, setDiet] = useKept<Diet | null>("diet", null);
  const [free, setFree] = useKept<Allergen[]>("free", []); // recipes: free from
  const [effort, setEffort] = useKept<Effort | null>("effort", null);
  const [fridge, setFridge] = useKept("fridge", false); // the search box lists what you have
  const terms = useMemo(() => (fridge ? fridgeTerms(q) : []), [fridge, q]);
  const [group, setGroup] = useKept<string | null>("group", null); // films: studio / auteur / new releases
  const [anim, setAnim] = useKept<"no-anime" | "none" | "only" | null>("anim", null);
  const [subParam, setSubParam] = useQueryParam("sub"); // sub-genres, in the URL so a title page or the Home can link to one
  const sub = useMemo(() => (subParam ? subParam.split(",").filter(Boolean) : []), [subParam]);
  const setSub = (ids: string[]) => setSubParam(ids.length ? ids.join(",") : null);
  const [country, setCountry] = useKept<string | null>("country", null); // destinations
  const [engine, setEngine] = useKept<string | null>("engine", null); // dream garage
  const [power, setPower] = useKept<string | null>("power", null);
  const [seats, setSeats] = useKept<number | null>("seats", null);
  const [drive, setDrive] = useKept<string | null>("drive", null);
  // garage: cars, motorbikes, aircraft... kept in the URL (?f=moto) so the garage's Home can link to one
  const [fParam, setFParam] = useQueryParam("f");
  const family: Family | null = isFamily(fParam) ? fParam : null;
  const [specs, setSpecs] = useKept<Record<string, string>>("specs", {}); // garage: spec key -> range label
  const [maker, setMaker] = useKept<string | null>("maker", null);
  const [gKind, setGKind] = useKept<Kind | null>("gKind", null);
  const setFamily = (f: Family | null) => { setFParam(f); setSpecs({}); setMaker(null); setEngine(null); setPower(null); setSeats(null); setDrive(null); setTag(null); };
  const style = useStyleFilter(); // Style: pieces or brands, by brand, type and price
  const typed = useDeferredValue(q); // the box stays quick, the list follows
  const words = useMemo(() => (fridge && domain === "recipes" ? [] : normTitle(typed).split(" ").filter((w) => w.length > 1)), [typed, fridge, domain]);
  useEffect(() => (d ? warmSearch(d) : undefined), [d]);
  const box = useRef<HTMLInputElement>(null);
  // straight to typing with a mouse; on a phone the keyboard would hide the page
  useEffect(() => { if (window.matchMedia("(pointer: fine)").matches) box.current?.focus({ preventScroll: true }); }, []);

  const facets = useMemo(() => {
    if (!d) return { tags: [] as string[], langs: [] as string[], cuisines: [] as string[], countries: [] as string[] };
    const tc = new Map<string, number>();
    const lc = new Map<string, number>();
    for (const e of d.entities) {
      if (family && d.name === "cars" && familyOf(e) !== family) continue;
      if (d.name === "brands" && isPiece(e)) continue; // pieces have filters of their own
      // places: the kind of place (city, island...) only; their country has its own picker
      for (const t of e.film ? e.film.g ?? [] : e.domain === "places" ? e.tags.filter((x) => x === "capital" || x === e.tags[0]) : e.tags.slice(0, 3)) tc.set(t, (tc.get(t) ?? 0) + 1);
      if (e.film?.lang) lc.set(e.film.lang, (lc.get(e.film.lang) ?? 0) + 1);
    }
    const top = (mp: Map<string, number>, n: number) => [...mp.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k);
    const cc = new Map<string, number>();
    if (d.name === "recipes") for (const e of d.entities) { const c = cuisineOf(e); if (c) cc.set(c, (cc.get(c) ?? 0) + 1); }
    const co = new Map<string, number>();
    if (d.name === "places") for (const e of d.entities) { const c = e.item?.meta?.country; if (typeof c === "string" && c) co.set(c, (co.get(c) ?? 0) + 1); }
    return { tags: top(tc, 24), langs: top(lc, 12), cuisines: [...cc.keys()].sort(), countries: [...co.keys()].sort((a, b) => a.localeCompare(b)) };
  }, [d, family]);
  const garage = useMemo(() => {
    if (!d || d.name !== "cars") return null;
    return { counts: familyCounts(d.entities), makers: makersIn(d.entities, family), decades: decadesIn(d.entities, family) };
  }, [d, family]);

  const inGroup = group && d && "films" in d ? groupTest(d as FilmData, group) : null;
  const inSub = useMemo(() => (d && "films" in d ? subGenreTest(d as FilmData, sub) : undefined), [d, sub]);
  const accept = (e: Entity) => {
    const f = e.film;
    if (f) {
      if (kind !== "any" && f.k !== kind) return false;
      if (lang && f.lang !== lang) return false;
      if (decade && (!f.y || Math.floor(f.y / 10) * 10 !== decade)) return false;
      if (maxRt && f.rt && f.rt > maxRt) return false;
      if (tag && !(f.g ?? []).includes(tag)) return false;
      if (inSub && !inSub(f)) return false;
      if (anim === "none" && isAnimation(f)) return false;
      if (anim === "no-anime" && isAnime(f)) return false;
      if (anim === "only" && !isAnimation(f)) return false;
      if (inGroup && !inGroup(f)) return false;
    } else if (tag && !e.tags.includes(tag)) return false;
    if (theme && !videoThemes(e).includes(theme)) return false;
    if (e.domain === "youtube") {
      if (vLen) {
        const [, lo, hi] = VIDEO_LENGTHS.find(([n]) => n === vLen)!;
        const m = minutesOf(e);
        if (!m || m < lo || m >= hi) return false;
      }
      if (vLang && e.item?.meta?.lang !== vLang) return false;
      if (vSubs && !mySubs.has(channelOf(e).toLowerCase())) return false;
    }
    if (engine && !engineOf(e).includes(engine)) return false;
    if (power) {
      const [, lo, hi] = POWER.find(([n]) => n === power)!;
      const hp = hpOf(e);
      if (hp == null || hp < lo || hp >= hi) return false;
    }
    if (seats && (seatsOf(e) ?? 0) < seats) return false;
    if (drive && !(driveOf(e) ?? "").includes(drive)) return false;
    if (e.domain === "cars") {
      if (family && familyOf(e) !== family) return false;
      if (gKind && kindOf(e) !== gKind) return false;
      if (maker && makerOf(e) !== maker) return false;
      if (decade && decadeOf(e) !== decade) return false;
      for (const sf of family ? SPEC_FILTERS[family] : []) if (specs[sf.key] && !inRange(e, sf, specs[sf.key])) return false;
    }
    if (e.domain === "brands" && (style.brands ? isPiece(e) : !fits(e, style.f))) return false;
    if (country && e.item?.meta?.country !== country && e.title !== country) return false;
    if (cuisine && cuisineOf(e) !== cuisine) return false;
    if (main && !mainsOf(e).includes(main)) return false;
    if (diet && !(dietOf(e) === diet || (diet === "vegetarian" && dietOf(e) === "vegan"))) return false;
    if (e.domain === "recipes") {
      if (free.length && allergensOf(e).some((a) => free.includes(a))) return false;
      if (effort && effortOf(e) !== effort) return false;
      if (terms.length && !fridgeMatch(e, terms).have.length) return false;
    }
    return true;
  };
  const key = [domain, kind, tag, lang, decade, maxRt, showAnswered, country, theme, vLen, vLang, vSubs, vSubs ? mySubs.size : 0, cuisine, main, diet, free.join(","), effort, terms.join(","), group, anim, sub.join(","), engine, power, seats, drive, family, gKind, maker, JSON.stringify(specs), style.brands, JSON.stringify(style.f), words.join(" ")].join("|");
  // fridge: most of your ingredients used first, then fewest still to buy
  const order = terms.length ? (a: Entity, b: Entity) => {
    const [x, y] = [fridgeMatch(a, terms), fridgeMatch(b, terms)];
    return y.have.length - x.have.length || x.missing.length - y.missing.length;
  } : undefined;
  const { found, busy, more: showMore } = useBrowse(d, { accept, words, sort, includeAnswered: showAnswered, order }, `${key}|${sort}`);
  const recs = found?.recs;
  const hasLengths = useMemo(() => domain === "youtube" && !!d?.entities.some((e) => minutesOf(e)), [d, domain]);
  const isFilm = domain === "films";

  return (
    <div key={domain} className="rise space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] uppercase tracking-[0.18em] text-muted">{T(DOMAIN[domain]?.label ?? "")}</p>
          <h1 className="font-display text-4xl md:text-5xl">{T("Search")}</h1>
        </div>
        <label className="flex items-center gap-2 text-sm text-muted">
          {T("Sort")}<select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="rounded-lg border border-line bg-panel px-2 py-1 text-ink">
            <option value="match">{T("Best match")}</option>
            <option value="date">{T("Newest first")}</option>
            <option value="popular">{T("Most popular")}</option>
            {isFilm && <option value="rating">{T("Community rating")}</option>}
            {(isFilm || hasLengths) && <option value="length">{T("Shortest first")}</option>}
            {domain === "recipes" && <option value="length">{T("Quickest first")}</option>}
            {domain === "youtube" && <option value="liked">{T("Best rated by viewers")}</option>}
            {(domain === "cars" || domain === "brands") && <option value="price-up">{T("Price: low to high")}</option>}
            {(domain === "cars" || domain === "brands") && <option value="price-down">{T("Price: high to low")}</option>}
          </select>
        </label>
      </header>
      <input ref={box} value={q} onChange={(e) => setQ(e.target.value)} type="search" aria-label={T("Search")}
             placeholder={domain === "films" ? T("Search a title, a director, an actor, a theme…") : domain === "cars" ? T("A model, a maker, a nickname: Monster, Brompton, 747, Vespa…") : domain === "recipes" && fridge ? T("chicken, lemon, rice…") : domain === "recipes" ? T("A dish, an ingredient (chicken, lentils…), a cuisine…") : T("Search…")}
             className="w-full rounded-xl border border-line bg-panel px-4 py-3 outline-none placeholder:text-muted/70 focus:border-accent" />
      {isFilm && words.length > 0 && d ? <PeopleRow d={d as FilmData} q={typed} /> : null}
      {isFilm && (
        <FilmFilters
          T={T} kind={kind} setKind={setKind} tags={facets.tags} tag={tag} setTag={setTag} d={d as FilmData | null} sub={sub} setSub={setSub}
          more={more} setMore={setMore} langs={facets.langs}
          v={{ maxRt, decade, lang, group, anim }}
          set={{ maxRt: setMaxRt, decade: setDecade, lang: setLang, group: setGroup, anim: setAnim }}
          reset={() => { setKind("any"); setTag(null); setSub([]); setMaxRt(null); setDecade(null); setLang(null); setGroup(null); setAnim(null); }}
        />
      )}
      <div className="space-y-2">
        {domain === "youtube" && (
          <div className="flex flex-wrap gap-1.5" aria-label={T("Themes")}>
            <button className="chip" data-on={!theme} aria-pressed={!theme} onClick={() => setTheme(null)}>{T("All themes")}</button>
            {VIDEO_THEMES.map(([n]) => <button key={n} className="chip" data-on={theme === n} aria-pressed={theme === n} onClick={() => setTheme(theme === n ? null : n)}>{T(n)}</button>)}
          </div>
        )}
        {domain === "youtube" && (
          <div className="flex flex-wrap items-center gap-1.5" data-testid="video-filters">
            {hasLengths && VIDEO_LENGTHS.map(([n]) => <button key={n} className="chip text-xs" data-on={vLen === n} aria-pressed={vLen === n} onClick={() => setVLen(vLen === n ? null : n)}>{T(n)}</button>)}
            {hasLengths && <span className="mx-1 w-px self-stretch bg-line" />}
            {(["fr", "en"] as const).map((l) => <button key={l} className="chip text-xs" data-on={vLang === l} aria-pressed={vLang === l} onClick={() => setVLang(vLang === l ? null : l)}>{`${l === "fr" ? "🇫🇷" : "🇬🇧"} ${languageName(l)}`}</button>)}
            <span className="mx-1 w-px self-stretch bg-line" />
            <button className="chip text-xs" data-on={vSubs} aria-pressed={vSubs} onClick={() => setVSubs(!vSubs)} disabled={!mySubs.size} title={mySubs.size ? undefined : T("Subscribe to channels on the Videos Home first")}>★ {T("My subscriptions")}{mySubs.size ? ` · ${mySubs.size}` : ""}</button>
          </div>
        )}
        {domain === "cars" && garage && (
          <GarageFilters
            T={T} counts={garage.counts} family={family} setFamily={setFamily} makers={garage.makers} decades={garage.decades}
            maker={maker} setMaker={setMaker} decade={decade} setDecade={setDecade} kind={gKind} setKind={setGKind}
            specs={specs} setSpec={(k, v) => setSpecs((o) => { const n = { ...o }; if (v) n[k] = v; else delete n[k]; return n; })}
            car={{ engine, setEngine, power, setPower, seats, setSeats, drive, setDrive }}
          />
        )}
        {domain === "brands" && d && <StyleFilters d={d} s={style} words={words} />}
        {domain === "places" && facets.countries.length > 0 && (
          <select value={country ?? ""} onChange={(e) => setCountry(e.target.value || null)} className="chip bg-transparent" aria-label={T("Country")} data-testid="country">
            <option value="">{T("Every country")}</option>
            {facets.countries.map((c) => <option key={c} value={c}>{tagName(c, T.lang)}</option>)}
          </select>
        )}
        {domain === "recipes" && (
          <div className="flex flex-wrap gap-1.5">
            <button className="chip" data-on={!main && !diet} aria-pressed={!main && !diet} onClick={() => { setMain(null); setDiet(null); }}>{T("Anything")}</button>
            {MAINS.map(([n]) => <button key={n} className="chip" data-on={main === n} aria-pressed={main === n} onClick={() => { setMain(main === n ? null : n); setDiet(null); }}>{T(n)}</button>)}
            <span className="mx-1 w-px bg-line" />
            {(["vegetarian", "vegan"] as const).map((x) => <button key={x} className="chip" data-on={diet === x} aria-pressed={diet === x} onClick={() => { setDiet(diet === x ? null : x); setMain(null); }}>{x === "vegetarian" ? T("🌱 Vegetarian") : T("🌿 Vegan")}</button>)}
            <span className="mx-1 w-px bg-line" />
            <select value={cuisine ?? ""} onChange={(e) => setCuisine(e.target.value || null)} className="chip bg-transparent" aria-label={T("Cuisine")}>
              <option value="">{T("Every cuisine")}</option>
              {facets.cuisines.map((c) => <option key={c} value={c}>{T(c)}</option>)}
            </select>
            <span className="mx-1 w-px bg-line" />
            {(["Easy", "Medium", "Involved"] as const).map((x) => <button key={x} className="chip text-xs" data-on={effort === x} aria-pressed={effort === x} onClick={() => setEffort(effort === x ? null : x)}>{T(x)}</button>)}
            <div className="flex w-full flex-wrap items-center gap-1.5">
              <span className="text-[11px] uppercase tracking-[0.14em] text-muted">{T("Free from")}</span>
              {(["gluten", "dairy", "eggs", "nuts", "peanuts", "fish", "shellfish", "sesame", "soy"] as const).map((a) => (
                <button key={a} className="chip text-xs" data-on={free.includes(a)} aria-pressed={free.includes(a)} onClick={() => setFree(free.includes(a) ? free.filter((x) => x !== a) : [...free, a])}>{ALLERGEN_ICON[a]} {T(a)}</button>
              ))}
              <span className="mx-1 w-px self-stretch bg-line" />
              <button className="chip text-xs" data-on={fridge} aria-pressed={fridge} onClick={() => setFridge(!fridge)} data-testid="fridge">🧊 {T("What's in my fridge")}</button>
            </div>
            {fridge && <p className="w-full text-xs text-muted">{T("List what you have in the search box, separated by commas (chicken, lemon, rice): recipes using most of it come first, with what's left to buy.")}</p>}
          </div>
        )}
        {!isFilm && (domain !== "brands" || style.brands) && (
          <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4">
            <button className="chip shrink-0" data-on={!tag} aria-pressed={!tag} onClick={() => setTag(null)}>{T("All")}</button>
            {facets.tags.map((t) => <button key={t} className="chip shrink-0" data-on={tag === t} aria-pressed={tag === t} onClick={() => setTag(tag === t ? null : t)}>{tagName(t, T.lang)}</button>)}
          </div>
        )}
        <label className="flex items-center gap-2 text-xs text-muted">
          <input type="checkbox" checked={showAnswered} onChange={(e) => setShowAnswered(e.target.checked)} /> {T("include things I already answered")}</label>
      </div>
      {domain === "recipes" && words.length > 0 && <MyCards q={typed} />}
      {domain === "brands" && words.length > 0 && recs && recs.length < 6 && <WebLookup key={q.trim()} query={q.trim()} />}
      {found && found.total > 0 && <p className="text-sm text-muted" role="status" data-testid="results">{T(found.total === 1 ? "{n} result" : "{n} results", { n: found.total.toLocaleString(dateLocale()) })}</p>}
      {isFilm && d && found && found.total < 3 && describes(typed) && <Described d={d as FilmData} q={typed} />}
      {load.error && !d ? <Waiting load={load} /> : <div className={`grid grid-cols-2 gap-3 transition-opacity sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6 ${busy && recs ? "opacity-60" : ""}`}>
        {recs ? recs.map((r) => terms.length ? (
          <div key={r.entity.key} className="space-y-1">
            <RecCard r={r} />
            <FridgeLine e={r.entity} terms={terms} />
          </div>
        ) : <RecCard key={r.entity.key} r={r} />) : Array.from({ length: 12 }).map((_, i) => <div key={i} className="card aspect-[2/3] animate-pulse" />)}
      </div>}
      {found && found.total > found.recs.length && <button className="btn-ghost w-full" onClick={showMore}>{T("Show more ({n} left)", { n: (found.total - found.recs.length).toLocaleString(dateLocale()) })}</button>}
      {recs && !recs.length && <p className="text-muted">{T(isFilm && words.length ? "Nothing in the main catalogue." : "Nothing matches these filters.")}</p>}
      {domain === "brands" && <PieceFromLink d={d} />}
      {isFilm && words.length > 0 && <WideResults d={d} q={typed} kind={kind} />}
    </div>
  );
}

function FridgeLine({ e, terms }: { e: Entity; terms: string[] }) {
  const T = useT();
  const m = fridgeMatch(e, terms);
  return (
    <p className="px-1 text-[11px] leading-snug text-muted" data-testid="fridge-line">
      <b className="text-accent">{m.have.length}/{terms.length}</b> {T("of yours")}
      {m.missing.length > 0 && <> · {T("to buy")}: {m.missing.slice(0, 3).map((x) => x.replace(/^[\d\s/½¼¾.,]+(g|kg|ml|l|tsp|tbsp|tablespoons?|teaspoons?|cups?|cloves?)?\s*/i, "")).join(", ")}{m.missing.length > 3 ? ` +${m.missing.length - 3}` : ""}</>}
    </p>
  );
}

type Tr = ReturnType<typeof useT>;
type Anim = "no-anime" | "none" | "only" | null;
const LENGTHS: [number, string][] = [[100, "≤ 1h40"], [120, "≤ 2h"], [150, "≤ 2h30"]];
const DECADES = [2020, 2010, 2000, 1990, 1980, 1970, 1960, 1950];
const ANIM: [Exclude<Anim, null>, string][] = [["no-anime", "No anime / manga"], ["none", "No animation"], ["only", "Animation only"]];

/** One labelled line of choices inside "More filters". */
function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5 sm:grid-cols-[9rem_1fr] sm:items-baseline">
      <p className="text-[11px] uppercase tracking-[0.14em] text-muted">{label}</p>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

/**
 * Films & series: the type and the genre are always visible (with the genre's subgenres underneath); everything else
 * waits in "More filters". Whatever is on shows as a chip you can remove, so nothing filters silently.
 */
function FilmFilters({ T, kind, setKind, tags, tag, setTag, d, sub, setSub, more, setMore, langs, v, set, reset }: {
  T: Tr; kind: "any" | "movie" | "tv"; setKind: (k: "any" | "movie" | "tv") => void; tags: string[]; tag: string | null; setTag: (t: string | null) => void;
  d: FilmData | null; sub: string[]; setSub: (ids: string[]) => void; more: boolean; setMore: (b: boolean) => void; langs: string[];
  v: { maxRt: number | null; decade: number | null; lang: string | null; group: string | null; anim: Anim };
  set: { maxRt: (x: number | null) => void; decade: (x: number | null) => void; lang: (x: string | null) => void; group: (x: string | null) => void; anim: (x: Anim) => void };
  reset: () => void;
}) {
  const active: [string, () => void][] = [
    ...(kind !== "any" ? [[kind === "movie" ? T("Films") : T("TV series"), () => setKind("any")] as [string, () => void]] : []),
    ...(tag ? [[T(tag), () => setTag(null)] as [string, () => void]] : []),
    ...sub.map((id) => [T(d?.subgenres.find((s) => s.id === id)?.label ?? id), () => setSub(sub.filter((x) => x !== id))] as [string, () => void]),
    ...(v.maxRt ? [[LENGTHS.find(([m]) => m === v.maxRt)?.[1] ?? "", () => set.maxRt(null)] as [string, () => void]] : []),
    ...(v.decade ? [[T("{n}s", { n: v.decade }), () => set.decade(null)] as [string, () => void]] : []),
    ...(v.lang ? [[`VO ${languageName(v.lang)}`, () => set.lang(null)] as [string, () => void]] : []),
    ...(v.group ? [[T(GROUPS.find((g) => g.id === v.group)?.label ?? v.group), () => set.group(null)] as [string, () => void]] : []),
    ...(v.anim ? [[T(ANIM.find(([a]) => a === v.anim)![1]), () => set.anim(null)] as [string, () => void]] : []),
  ];
  const hidden = [v.maxRt, v.decade, v.lang, v.group, v.anim].filter(Boolean).length;
  return (
    <div className="space-y-3" data-testid="film-filters">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex rounded-full border border-line bg-panel p-0.5 text-sm" role="radiogroup" aria-label={T("Type")}>
          {(["any", "movie", "tv"] as const).map((k) => (
            <button key={k} role="radio" aria-checked={kind === k} onClick={() => setKind(k)}
                    className={`rounded-full px-3 py-1 transition ${kind === k ? "bg-accent text-bg" : "text-muted hover:text-ink"}`}>
              {k === "any" ? T("Both") : k === "movie" ? T("Films") : T("TV series")}
            </button>
          ))}
        </div>
        <button className="chip" data-on={more || hidden > 0} onClick={() => setMore(!more)} aria-expanded={more} data-testid="more-filters">
          ⚙ {T("More filters")}{hidden ? ` · ${hidden}` : ""} {more ? "▴" : "▾"}
        </button>
        {active.length > 0 && <button className="text-xs text-muted underline-offset-2 hover:text-ink hover:underline" onClick={reset}>{T("Reset")}</button>}
      </div>

      <div>
        <p className="mb-1.5 text-[11px] uppercase tracking-[0.14em] text-muted">{T("Genre")}</p>
        <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4">
          <button className="chip shrink-0" data-on={!tag} aria-pressed={!tag} onClick={() => setTag(null)}>{T("All")}</button>
          {tags.map((t) => <button key={t} className="chip shrink-0" data-on={tag === t} aria-pressed={tag === t} onClick={() => setTag(tag === t ? null : t)}>{tagName(t, T.lang)}</button>)}
        </div>
        {d && <div className="mt-2"><SubGenrePicker key={tag ?? "all"} d={d} value={sub} onChange={setSub} within={tag} /></div>}
      </div>

      {more && (
        <div className="card space-y-3 p-4" data-testid="more-panel">
          <Line label={T("Length")}>
            <button className="chip text-xs" data-on={!v.maxRt} aria-pressed={!v.maxRt} onClick={() => set.maxRt(null)}>{T("Any length")}</button>
            {LENGTHS.map(([m, l]) => <button key={m} className="chip text-xs" data-on={v.maxRt === m} aria-pressed={v.maxRt === m} onClick={() => set.maxRt(v.maxRt === m ? null : m)}>{l}</button>)}
          </Line>
          <Line label={T("Decade")}>
            <button className="chip text-xs" data-on={!v.decade} aria-pressed={!v.decade} onClick={() => set.decade(null)}>{T("Any decade")}</button>
            {DECADES.map((x) => <button key={x} className="chip text-xs" data-on={v.decade === x} aria-pressed={v.decade === x} onClick={() => set.decade(v.decade === x ? null : x)}>{T("{n}s", { n: x })}</button>)}
          </Line>
          <Line label={T("Original language")}>
            <button className="chip text-xs" data-on={!v.lang} aria-pressed={!v.lang} onClick={() => set.lang(null)}>{T("Any")}</button>
            {langs.map((l) => <button key={l} className="chip text-xs" data-on={v.lang === l} aria-pressed={v.lang === l} onClick={() => set.lang(v.lang === l ? null : l)}>{languageName(l)}</button>)}
          </Line>
          <Line label={T("Collections")}>
            {GROUPS.map((g) => <button key={g.id} className="chip text-xs" data-on={v.group === g.id} aria-pressed={v.group === g.id} onClick={() => set.group(v.group === g.id ? null : g.id)}>{g.id === "new" ? "✨ " : ""}{T(g.label)}</button>)}
          </Line>
          <Line label={T("Animation")}>
            <button className="chip text-xs" data-on={!v.anim} aria-pressed={!v.anim} onClick={() => set.anim(null)}>{T("Everything")}</button>
            {ANIM.map(([a, l]) => <button key={a} className="chip text-xs" data-on={v.anim === a} aria-pressed={v.anim === a} onClick={() => set.anim(v.anim === a ? null : a)}>{T(l)}</button>)}
          </Line>
        </div>
      )}

      {active.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" data-testid="active-filters">
          <span className="text-[11px] text-muted">{T("Showing")}:</span>
          {active.map(([l, clear]) => (
            <button key={l} onClick={clear} className="flex items-center gap-1 rounded-full bg-accent/15 px-2.5 py-0.5 text-xs text-accent hover:bg-accent/25" aria-label={`${T("Remove")} ${l}`}>
              {l} <span aria-hidden>×</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Video length buckets, in minutes: [label, from, to). */
const VIDEO_LENGTHS: [string, number, number][] = [["Under 10 min", 0, 10], ["10–30 min", 10, 30], ["30–60 min", 30, 60], ["Over an hour", 60, 1e9]];

type CarChips = {
  engine: string | null; setEngine: (x: string | null) => void; power: string | null; setPower: (x: string | null) => void;
  seats: number | null; setSeats: (x: number | null) => void; drive: string | null; setDrive: (x: string | null) => void;
};

/**
 * Dream garage: the family first (cars, motorbikes, bicycles, aircraft...), then what that family is judged by —
 * power and weight for motorbikes, seats and wingspan for aircraft — plus maker, decade and models / kinds / makers.
 */
function GarageFilters({ T, counts, family, setFamily, makers, decades, maker, setMaker, decade, setDecade, kind, setKind, specs, setSpec, car }: {
  T: Tr; counts: Map<Family, number>; family: Family | null; setFamily: (f: Family | null) => void; makers: string[]; decades: number[];
  maker: string | null; setMaker: (m: string | null) => void; decade: number | null; setDecade: (d: number | null) => void;
  kind: Kind | null; setKind: (k: Kind | null) => void; specs: Record<string, string>; setSpec: (k: string, v: string | null) => void; car: CarChips;
}) {
  const filters = family ? SPEC_FILTERS[family] : [];
  return (
    <div className="space-y-2" data-testid="garage-filters">
      <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4" role="radiogroup" aria-label={T("Vehicle family")} data-testid="families">
        <button className="chip shrink-0" role="radio" aria-checked={!family} data-on={!family} onClick={() => setFamily(null)}>{T("Everything")}</button>
        {FAMILIES.filter((f) => counts.has(f.id)).map((f) => (
          <button key={f.id} className="chip shrink-0" role="radio" aria-checked={family === f.id} data-on={family === f.id} data-family={f.id} onClick={() => setFamily(family === f.id ? null : f.id)}>
            {f.icon} {T(f.label)} <span className="text-[10px] text-muted">{counts.get(f.id)}</span>
          </button>
        ))}
      </div>
      {family === "car" && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap gap-1.5" aria-label={T("Engine")}>
            <button className="chip text-xs" data-on={!car.engine} aria-pressed={!car.engine} onClick={() => car.setEngine(null)}>{T("Any engine")}</button>
            {ENGINES.map(([n]) => <button key={n} className="chip text-xs" data-on={car.engine === n} aria-pressed={car.engine === n} onClick={() => car.setEngine(car.engine === n ? null : n)}>{T(n)}</button>)}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {POWER.map(([n]) => <button key={n} className="chip text-xs" data-on={car.power === n} aria-pressed={car.power === n} onClick={() => car.setPower(car.power === n ? null : n)}>{rangeName(n)}</button>)}
            <span className="mx-1 w-px bg-line" />
            {[2, 4, 5].map((n) => <button key={n} className="chip text-xs" data-on={car.seats === n} aria-pressed={car.seats === n} onClick={() => car.setSeats(car.seats === n ? null : n)}>{n === 2 ? T("2 seats +") : T("{n} seats +", { n })}</button>)}
            <span className="mx-1 w-px bg-line" />
            {["RWD", "AWD", "4WD"].map((x) => <button key={x} className="chip text-xs" data-on={car.drive === x} aria-pressed={car.drive === x} onClick={() => car.setDrive(car.drive === x ? null : x)}>{x}</button>)}
          </div>
        </div>
      )}
      {filters.map((f) => (
        <div key={f.key} className="flex flex-wrap items-center gap-1.5" aria-label={T(f.label)} data-testid={`spec-${f.key}`}>
          <span className="w-20 shrink-0 text-[11px] uppercase tracking-[0.14em] text-muted">{T(f.label)}</span>
          {f.ranges.map(([n]) => <button key={n} className="chip text-xs" data-on={specs[f.key] === n} aria-pressed={specs[f.key] === n} onClick={() => setSpec(f.key, specs[f.key] === n ? null : n)}>{rangeName(n)}</button>)}
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-1.5">
        {KINDS.map(([k, l]) => <button key={k} className="chip text-xs" data-on={kind === k} aria-pressed={kind === k} onClick={() => setKind(kind === k ? null : k)}>{T(l)}</button>)}
        <span className="mx-1 w-px self-stretch bg-line" />
        <select value={maker ?? ""} onChange={(e) => setMaker(e.target.value || null)} className="chip bg-transparent text-xs" aria-label={T("Maker")} data-testid="maker">
          <option value="">{T("Every maker")}</option>
          {makers.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <select value={decade ?? ""} onChange={(e) => setDecade(e.target.value ? Number(e.target.value) : null)} className="chip bg-transparent text-xs" aria-label={T("Decade")} data-testid="decade">
          <option value="">{T("Any decade")}</option>
          {decades.map((x) => <option key={x} value={x}>{T("{n}s", { n: x })}</option>)}
        </select>
        {(!family || family === "car" || filters.length > 0) && <Link href={family ? `/compare/?f=${family}` : "/compare/"} className="chip text-xs">⚖️ {T("Compare")}</Link>}
      </div>
      {(family === "car" || filters.length > 0) && <p className="text-[11px] text-muted">{T("Specs come from Wikidata and the spec sheet; filtering by one shows only the models where it is known.")}</p>}
    </div>
  );
}
