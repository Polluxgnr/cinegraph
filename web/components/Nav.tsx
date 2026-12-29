"use client";

import { useT } from "@/lib/i18n";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { BASE } from "@/lib/data";
import { DOMAIN, DOMAINS } from "@/lib/domains";
import { useDismiss, useManifest, useTitle } from "@/lib/hooks";
import Sheet from "@/components/Sheet";
import SyncBadge from "@/components/SyncBadge";
import ProfileSwitcher from "@/components/ProfileSwitcher";
import { ACTION_VALUE, setSpace, useProfiles, useStore } from "@/lib/store";

type NavLink = { href: string; label: string };

/** Sports isn't a catalogue you rate: it's a live space of its own (scores, tables, teams, athletes). */
const SPORTS_SPACE = { label: "Sports", short: "Sport", emoji: "⚽" };

/** The four destinations of every space (docs/NAVIGATION.md). */
export const MAIN: NavLink[] = [
  { href: "/", label: "Home" },
  { href: "/swipe/", label: "Swipe" },
  { href: "/discover/", label: "Search" },
  { href: "/lists/", label: "My list" },
];

/** Films and series are rated on a wall of posters, the other spaces one card at a time. */
export const mainTabs = (space: string): NavLink[] => (space === "films" ? MAIN.map((t) => (t.href === "/swipe/" ? { ...t, label: "Rate" } : t)) : MAIN);

/** Space tools that live under "More" (rarely used, still one tap away). */
export function moreTabs(space: string): NavLink[] {
  const taste = { href: "/me/", label: "My taste" };
  if (space === "films") return [{ href: "/people/", label: "People I follow" }, taste, { href: "/graph/", label: "Taste graph" }];
  if (space === "music") return [taste, { href: "/playlists/", label: "Playlists" }, { href: "/add/", label: "+ Add" }];
  if (space === "recipes") return [{ href: "/my-recipes/", label: "My recipes" }, taste, { href: "/add/", label: "+ Add" }];
  if (space === "places") return [taste, { href: "/map/", label: "My map" }, { href: "/events/", label: "Events & festivals" }, { href: "/trips/", label: "Trips" }, { href: "/add/", label: "+ Add" }];
  return [taste, { href: "/add/", label: "+ Add" }];
}

/** Everything reachable from a space, for "stay on the same tab when switching space". */
export const spaceTabs = (space: string): NavLink[] => [...mainTabs(space), ...moreTabs(space)];

const GLOBAL = [
  { href: "/together/", label: "Pick together", icon: "M8 11a3 3 0 100-6 3 3 0 000 6zm8 0a3 3 0 100-6 3 3 0 000 6zM2 20a6 6 0 0112 0M10 20a6 6 0 0112 0" },
  { href: "/ask/", label: "Ask people (Agora)", icon: "M4 5h16v11H8l-4 4zM8 9h8M8 12h5" },
  { href: "/saves/", label: "Instagram saves", icon: "M5 3h14a1 1 0 011 1v17l-8-4-8 4V4a1 1 0 011-1z" },
  { href: "/vault/", label: "Second brain", icon: "M9 3a3 3 0 00-3 3v.5A3.5 3.5 0 004 13a3 3 0 002 5.2V18a3 3 0 006 0V5a2 2 0 00-3-2zm6 0a3 3 0 013 3v.5a3.5 3.5 0 012 6.5 3 3 0 01-2 5.2V18a3 3 0 01-6 0" },
  { href: "/import/", label: "Import & connect", icon: "M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2" },
  { href: "/settings/", label: "Settings", icon: "M12 15a3 3 0 100-6 3 3 0 000 6zm7.4-3a7.4 7.4 0 00-.1-1.2l2-1.6-2-3.4-2.4 1a7.5 7.5 0 00-2-1.2L14.5 3h-5l-.4 2.6a7.5 7.5 0 00-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 000 2.4l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 002 1.2l.4 2.6h5l.4-2.6a7.5 7.5 0 002-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z" },
];

function useCounts() {
  return useStore((s) => {
    const c: Record<string, number> = {};
    for (const f of Object.values(s.feedback)) if (ACTION_VALUE[f.action] != null) c[f.domain] = (c[f.domain] ?? 0) + 1;
    return c;
  });
}

export default function Nav() {
  const raw = usePathname();
  const path = raw.startsWith(BASE) ? raw.slice(BASE.length) || "/" : raw;
  const space = useStore((s) => s.settings.space);
  const m = useManifest().data;
  const counts = useCounts();
  const [sheet, setSheet] = useState(false);
  const [more, setMore] = useState(false);
  const [moreSheet, setMoreSheet] = useState(false);
  const tr = useT();
  const menu = useDismiss(more, () => setMore(false));
  const spaces = DOMAINS.filter((d) => !m || d.name === "films" || m.domains[d.name]?.count);
  const active = (href: string) => (href === "/" ? path === "/" : path.startsWith(href.replace(/\/$/, "")));
  const onSports = path.startsWith("/sports");
  const cfg = onSports ? SPORTS_SPACE : DOMAIN[space] ?? DOMAINS[0];
  const moreActive = [...moreTabs(space), ...GLOBAL].some((t) => active(t.href));
  const here = [...mainTabs(space), ...moreTabs(space), ...DOMAINS.flatMap((d) => moreTabs(d.name)), ...GLOBAL, { href: "/compare/", label: "Compare" }, { href: "/sports/", label: "Sports" }].find((t) => t.href !== "/" && active(t.href));
  useTitle(/^\/(item|person)/.test(path) ? undefined : here ? tr(here.label.replace(/^\+ /, "")) : ""); // those two carry a name of their own
  const profiles = useProfiles();
  const me = profiles.list.find((p) => p.id === profiles.active) ?? profiles.list[0];

  // each space has its own accent colour
  const theme = useStore((s) => s.settings.theme ?? "dark");
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.space = space;
    root.dataset.theme = theme;
    root.lang = tr.lang;
    // the phone's own bars take the colour of the page
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", getComputedStyle(root).getPropertyValue("--bg").trim());
    try {
      localStorage.setItem("cinegraph:look", JSON.stringify({ space, theme, lang: tr.lang }));
    } catch {
      /* private mode: the next page starts dark, then takes its colours */
    }
  }, [space, theme, tr.lang]);

  return (
    <>
      {/* desktop: left sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-line/60 bg-bg/95 px-3 py-5 backdrop-blur md:flex">
        <Link href="/" className="mb-4 px-3 font-display text-3xl tracking-wide">
          Cine<span className="text-accent">Graph</span>
        </Link>
        <ProfileSwitcher />
        <p className="mb-2 px-3 text-xs text-muted">{tr("Spaces")}</p>
        <SpaceList spaces={spaces} space={space} counts={counts} path={path} />
        <div className="mt-auto space-y-0.5 border-t border-line/60 pt-3">
          <SyncBadge />
          {GLOBAL.filter((g) => g.href === "/settings/").map((g) => (
            <Link key={g.href} href={g.href} aria-current={active(g.href) ? "page" : undefined} className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm ${active(g.href) ? "bg-panel-2 text-ink" : "text-muted hover:text-ink"}`}>
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={g.icon} /></svg>
              {tr(g.label)}
            </Link>
          ))}
        </div>
      </aside>

      {/* desktop: tabs of the current space */}
      <nav aria-label={tr("Pages of this space")} className="fixed left-64 right-0 top-0 z-20 hidden h-14 items-center gap-1 border-b border-line/60 bg-bg/85 px-6 backdrop-blur md:flex">
        <span className="mr-3 text-sm text-muted">{cfg.emoji} {tr(cfg.label)}</span>
        {!onSports && mainTabs(space).map((t) => (
          <Link key={t.href} href={t.href} aria-current={active(t.href) ? "page" : undefined} className={`rounded-lg px-3 py-1.5 text-sm transition ${active(t.href) ? "bg-panel-2 text-ink" : "text-muted hover:text-ink"}`}>
            {tr(t.label)}
          </Link>
        ))}
        <div className="relative" ref={menu}>
          <button onClick={() => setMore(!more)} aria-expanded={more} className={`rounded-lg px-3 py-1.5 text-sm transition ${more || moreActive ? "bg-panel-2 text-ink" : "text-muted hover:text-ink"}`}>{tr("More")} ▾</button>
          {more && (
            <div className="absolute left-0 top-full mt-2 w-60 rounded-2xl border border-line bg-bg/95 p-2 shadow-2xl backdrop-blur">
              <MoreLinks space={space} active={active} onPick={() => setMore(false)} />
            </div>
          )}
        </div>
      </nav>

      {/* mobile: space switcher on top */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-line/60 bg-bg/90 px-4 py-2.5 backdrop-blur md:hidden">
        <Link href="/" className="font-display text-2xl">Cine<span className="text-accent">Graph</span></Link>
        <div className="flex items-center gap-2">
          <button onClick={() => setSheet(true)} aria-label={`${tr("Profile")}: ${tr(me.name)}`} className="grid h-10 w-10 place-items-center rounded-full border border-line bg-panel text-lg">{me.emoji}</button>
          <button onClick={() => setSheet(true)} className="flex items-center gap-2 min-h-10 rounded-full border border-line bg-panel px-3 py-1.5 text-sm">
            {cfg.emoji} {tr(cfg.short)} <span className="text-muted">▾</span>
          </button>
        </div>
      </header>
      {sheet && (
        <Sheet label={tr("Spaces")} place="bottom" className="p-4 pb-8" onClose={() => setSheet(false)}>
          <div className="mb-3"><ProfileSwitcher compact /></div>
          <div className="mb-2"><SyncBadge /></div>
          <p className="mb-2 px-3 text-sm text-muted">{tr("Spaces")}</p>
          <SpaceList spaces={spaces} space={space} counts={counts} path={path} onPick={() => setSheet(false)} />
        </Sheet>
      )}
      {moreSheet && (
        <Sheet label={tr("More")} place="bottom" className="p-4 pb-8" onClose={() => setMoreSheet(false)}>
          <MoreLinks space={space} active={active} onPick={() => setMoreSheet(false)} />
        </Sheet>
      )}

      {/* mobile: bottom tabs of the current space */}
      <nav aria-label={tr("Pages of this space")} className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-bg/95 backdrop-blur md:hidden" style={{ paddingBottom: "env(safe-area-inset-bottom)" }}>
        <div className="grid grid-cols-5">
          {mainTabs(space).map((t, i) => (
            <Link key={t.href} href={t.href} aria-current={active(t.href) ? "page" : undefined} className={`flex flex-col items-center gap-1 py-2.5 text-[11px] ${active(t.href) ? "text-accent" : "text-muted"}`}>
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d={MOBILE_ICONS[i]} />
              </svg>
              {tr(t.label)}
            </Link>
          ))}
          <button onClick={() => setMoreSheet(true)} aria-haspopup="dialog" className={`flex flex-col items-center gap-1 py-2.5 text-[11px] ${moreActive ? "text-accent" : "text-muted"}`}>
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth={3} />
            </svg>
            {tr("More")}
          </button>
        </div>
      </nav>
    </>
  );
}

/** "More": this space's tools, then app-wide pages. */
function MoreLinks({ space, active, onPick }: { space: string; active: (href: string) => boolean; onPick: () => void }) {
  const t = useT();
  return (
    <div className="space-y-3">
      <div>
        <p className="mb-1 px-2 text-xs text-muted">{t(DOMAIN[space]?.short ?? "Space")}</p>
        {moreTabs(space).map((l) => (
          <Link key={l.href} href={l.href} onClick={onPick} aria-current={active(l.href) ? "page" : undefined} className={`block rounded-xl px-3 py-2 text-sm ${active(l.href) ? "bg-panel-2 text-ink" : "text-muted hover:bg-panel hover:text-ink"}`}>{t(l.label)}</Link>
        ))}
      </div>
      <div className="border-t border-line pt-2">
        {GLOBAL.map((g) => (
          <Link key={g.href} href={g.href} onClick={onPick} aria-current={active(g.href) ? "page" : undefined} className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm ${active(g.href) ? "bg-panel-2 text-ink" : "text-muted hover:bg-panel hover:text-ink"}`}>
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={g.icon} /></svg>
            {t(g.label)}
          </Link>
        ))}
      </div>
    </div>
  );
}

function SpaceList({ spaces, space, counts, path, onPick }: {
  spaces: typeof DOMAINS; space: string; counts: Record<string, number>; path: string; onPick?: () => void;
}) {
  const t = useT();
  const active = (href: string) => (href === "/" ? path === "/" : path.startsWith(href.replace(/\/$/, "")));
  // stay on the same tab when switching space (Swipe stays Swipe), else go to the space home
  const target = (name: string) => {
    const t = spaceTabs(name).find((x) => x.href !== "/" && active(x.href));
    return t ? t.href : "/";
  };
  return (
    <ul className="space-y-0.5">
      {spaces.map((d) => {
        const n = counts[d.name] ?? 0;
        return (
          <li key={d.name}>
            <Link
              href={target(d.name)}
              onClick={() => {
                setSpace(d.name);
                onPick?.();
              }}
              data-space={d.name}
              aria-current={d.name === space && !path.startsWith("/sports") ? "true" : undefined}
              className={`group flex items-center gap-3 rounded-xl px-3 py-2 text-sm transition ${d.name === space && !path.startsWith("/sports") ? "bg-panel-2 text-ink" : "text-muted hover:bg-panel hover:text-ink"}`}
            >
              <span className="text-lg">{d.emoji}</span>
              <span className="flex-1">
                <span className="block leading-tight">{t(d.label)}</span>
                <span className="mt-1 block h-1 overflow-hidden rounded-full bg-line/60">
                  <span className="block h-full rounded-full bg-[var(--space-accent)]" style={{ width: `${Math.min(100, Math.sqrt(n / 60) * 100)}%` }} />
                </span>
              </span>
              <span className="text-[11px] tabular-nums text-muted">{n || ""}</span>
            </Link>
          </li>
        );
      })}
      <li>
        <Link href="/sports/" onClick={() => onPick?.()} data-space="sports"
              className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm transition ${path.startsWith("/sports") ? "bg-panel-2 text-ink" : "text-muted hover:bg-panel hover:text-ink"}`}>
          <span className="text-lg">{SPORTS_SPACE.emoji}</span>
          <span className="flex-1 leading-tight">{t(SPORTS_SPACE.label)}</span>
          <span className="text-[11px] text-muted">{t("live")}</span>
        </Link>
      </li>
    </ul>
  );
}

const MOBILE_ICONS = [
  "M3 11l9-8 9 8v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z",
  "M7 4h10a2 2 0 012 2v12a2 2 0 01-2 2H7a2 2 0 01-2-2V6a2 2 0 012-2zm-3 3v10M20 7v10",
  "M12 3a9 9 0 100 18 9 9 0 000-18zm3.5 5.5l-2 5-5 2 2-5z",
  "M6 3h12v18l-6-4-6 4z",
  "M12 12a4 4 0 100-8 4 4 0 000 8zm-7 9a7 7 0 0114 0",
];
