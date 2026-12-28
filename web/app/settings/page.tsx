"use client";

import { forgetPicks } from "@/lib/lastPicks";
import { useT } from "@/lib/i18n";

import { useState } from "react";
import Connectors from "@/components/Connectors";
import PairDevice from "@/components/PairDevice";
import { HomeAirport } from "@/components/PlaceTravel";
import ProfileSwitcher from "@/components/ProfileSwitcher";
import { DOMAINS, DOMAIN } from "@/lib/domains";
import { relearn } from "@/lib/engine/learn";
import { useManifest } from "@/lib/hooks";
import { asset } from "@/lib/data";
import { backupJSON, exportObsidian, restoreJSON } from "@/lib/io";
import { askYes } from "@/lib/dialog";
import { DEFAULT_PLATFORMS, resetState, setSettings, useStore } from "@/lib/store";
import { pullGist, pushGist } from "@/lib/sync";
import { fmtNum, fmtDate } from "@/lib/format";

const ALL_PLATFORMS = [...DEFAULT_PLATFORMS, "arte.tv", "france.tv"];
const FILTERS: [string, string][] = [["romance", "No romance"], ["musical", "No musicals"], ["laugh-track sitcom", "No laugh-track sitcoms"], ["kids", "No kids' shows"]];

export default function Settings() {
  const T = useT();
  const s = useStore((x) => x.settings);
  const counts = useStore((x) => ({ answers: Object.keys(x.feedback).length, history: x.history.length, vault: x.vault.length, updated: x.updatedAt }));
  const m = useManifest().data;
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(label: string, fn: () => Promise<string | void>) {
    setBusy(true);
    setMsg(`${label}…`);
    try {
      setMsg((await fn()) || T("{what}: done", { what: label }));
    } catch (e) {
      setMsg(`${label}: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="max-w-5xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-display text-4xl md:text-5xl">{T("Settings")}</h1>
        <div className="w-56"><ProfileSwitcher compact /></div>
      </header>
      <p className="-mt-3 text-sm text-muted">{T("Settings, answers and lists belong to the profile above; every profile syncs.")}</p>
      <Section id="appearance" title={T("Appearance and language")}>
        <div className="flex flex-wrap gap-1.5">
          {([["", T("Same as my browser")], ["en", "English"], ["fr", "Français"]] as const).map(([l, label]) => (
            <button key={l} className="chip" data-on={(s.uiLang ?? "") === l} onClick={() => {
              setSettings({ uiLang: (l || undefined) as "en" | "fr" | undefined });
              setTimeout(() => window.location.reload(), 350); // titles and explanations are rebuilt in the new language
            }}>{label}</button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(["dark", "light"] as const).map((t) => (
            <button key={t} className="chip" data-on={(s.theme ?? "dark") === t} onClick={() => setSettings({ theme: t })}>{t === "dark" ? T("Dark (cinema)") : T("Light")}</button>
          ))}
        </div>
      </Section>
      <Connectors />

      <Section title={T("My streaming services")} hint={T("Used by Tonight and the ▶ links (France). Free broadcasters are always included.")}>
        <div className="flex flex-wrap gap-1.5">
          {ALL_PLATFORMS.map((p) => (
            <button key={p} className="chip" data-on={s.platforms.includes(p)}
                    onClick={() => setSettings({ platforms: s.platforms.includes(p) ? s.platforms.filter((x) => x !== p) : [...s.platforms, p] })}>{p}</button>
          ))}
        </div>
      </Section>

      <Section title={T("Hard filters")} hint={T("Never recommended (your own lists are untouched).")}>
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map(([k, l]) => (
            <button key={k} className="chip" data-on={s.blocked.includes(k)}
                    onClick={() => setSettings({ blocked: s.blocked.includes(k) ? s.blocked.filter((x) => x !== k) : [...s.blocked, k] })}>{T(l)}</button>
          ))}
        </div>
      </Section>

      <Section id="sync" title={T("Memory & sync")} hint={T("{answers} answers, {notes} vault items.", { answers: fmtNum(counts.answers), notes: counts.vault })}>
        {s.gistToken ? (
          <p className="rounded-lg border border-like/40 bg-like/10 p-3 text-sm">{T("✓ Sync is on. Every answer is saved to your private Gist a few seconds later and pulled on your other devices when you open the app.")}</p>
        ) : (
          <p className="rounded-lg border border-nope/40 bg-nope/10 p-3 text-sm">{T("Your answers are saved")}{" "}<b>{T("in this browser only")}</b>{T(". Swipes on your iPad or phone stay there until you turn on sync (2 minutes, once).")}</p>
        )}
        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
          <li>{T("Open")}{" "}<a className="text-accent" href="https://github.com/settings/tokens/new?scopes=gist&description=CineGraph%20memory" target="_blank" rel="noreferrer">{T("this GitHub page")}</a> {T("(scope")}{" "}<code>{T("gist")}</code> {T("is already ticked), set “No expiration”, click")}{" "}<b>{T("Generate token")}</b> {T("and copy it.")}</li>
          <li>{T("Paste it below. All profiles on this device use it; each profile gets its own file in one")}{" "}<b>{T("private")}</b> {T("Gist.")}</li>
          <li>{T("On your iPad or phone, open the link from")}{" "}<b>{T("Link another device")}</b>{T(": no second token needed.")}</li>
        </ol>
        <Secret value={s.gistToken} placeholder={T("ghp_…")} onSave={(v) => {
          setSettings({ gistToken: v || undefined });
          if (v) run(T("First sync"), async () => { await pullGist().catch(() => false); await pushGist(); return T("Your memory is synced to your private Gist."); });
        }} />
        {s.gistToken && <PairDevice />}
        <div className="flex flex-wrap gap-2">
          <button className="btn-ghost text-sm" disabled={!s.gistToken || busy} onClick={() => run(T("Sending"), async () => { await pushGist(); return T("Saved to your Gist"); })}>{T("Push now")}</button>
          <button className="btn-ghost text-sm" disabled={!s.gistToken || busy} onClick={() => run(T("Receiving"), async () => ((await pullGist()) ? T("Merged from your Gist") : T("Nothing new in your Gist")))}>{T("Pull now")}</button>
          <button className="btn-ghost text-sm" onClick={backupJSON}>{T("Download backup (.json)")}</button>
          <label className="btn-ghost cursor-pointer text-sm">{T("Restore backup")}<input type="file" accept=".json" className="hidden" onChange={(e) => e.target.files?.[0] && run(T("Restore backup"), async () => T("{n} answers brought back", { n: await restoreJSON(e.target.files![0]) }))} />
          </label>
          <button className="btn-ghost text-sm" onClick={() => run(T("Export to Obsidian"), async () => { await exportObsidian(); })}>{T("Export to Obsidian")}</button>
        </div>
      </Section>

      <Section title={T("Import & connect")} hint={T("YouTube, Spotify, Netflix and Letterboxd history, and backups, on their own page.")}>
        <a href={asset("/import/")} className="btn-ghost text-sm">{T("Open Import & connect →")}</a>
      </Section>

      <Section id="travel" title={T("Travel")} hint={T("Destinations price flights and open flight searches from this airport.")}>
        <label className="flex flex-wrap items-center gap-2 text-sm">{T("Home airport")} <HomeAirport /></label>
      </Section>

      <Section id="ai" title={T("AI (optional)")} hint={T("Your Anthropic API key enables smarter search parsing and a written taste portrait. Stored only in this browser, never synced.")}>
        <Secret value={s.anthropicKey} placeholder={T("sk-ant-…")} onSave={(v) => setSettings({ anthropicKey: v || undefined })} />
      </Section>

      <Section title={T("Models")} hint={m ? T("Catalogue built on {date}.", { date: fmtDate(m.built_at) }) : ""}>
        <div className="flex flex-wrap gap-2">
          {DOMAINS.filter((d) => (d.name === "films" || m?.domains[d.name]?.count)).map((d) => (
            <button key={d.name} className="btn-ghost text-sm" disabled={busy}
                    onClick={() => run(`${T("Relearn")} ${T(d.short)}`, async () => { const r = await relearn(d.name); return T("{space}: relearned from {n} answers", { space: T(d.short), n: r.examples }); })}>
              {T("Relearn")}{" "}{T(d.short)}
            </button>
          ))}
        </div>
        {m && (
          <ul className="grid grid-cols-2 gap-x-6 text-xs text-muted sm:grid-cols-3">
            {Object.entries(m.domains).map(([k, v]) => <li key={k}>{T(DOMAIN[k]?.label ?? v.label)}: {fmtNum(v.count)}{v.images != null ? ` ${T("({n} with a picture)", { n: fmtNum(v.images) })}` : ""}</li>)}
          </ul>
        )}
        <button className="text-xs text-nope" onClick={async () => {
          if (!(await askYes({ title: T("Erase everything?"), text: T("Your answers, lists and notes are erased from this browser, for this profile. A backup file is downloaded first, and what is in your Gist stays there."), yes: T("Erase"), danger: true }))) return;
          backupJSON();
          await resetState();
          forgetPicks();
        }}>{T("Reset everything")}</button>
      </Section>

      {msg && <p className="fixed bottom-24 left-1/2 z-40 max-w-[90vw] -translate-x-1/2 rounded-xl bg-panel-2 px-4 py-2 text-sm shadow-xl md:bottom-6">{msg}</p>}
      <p className="text-xs text-muted">
        {T("Data: TMDB (this product uses the TMDB API but is not endorsed or certified by TMDB), Wikidata & Wikimedia Commons (CC0 / CC BY-SA), Wikipedia (CC BY-SA), GeoNames (CC BY 4.0), Open-Meteo (CC BY 4.0), MovieLens (GroupLens), TheMealDB, Deezer API, YouTube RSS, ESPN's public scores feed. Streaming availability: TMDB / JustWatch.")}</p>
    </div>
  );
}

function Section({ id, title, hint, children }: { id?: string; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="card scroll-mt-20 space-y-3 p-5">
      <div>
        <h2 className="font-display text-2xl">{title}</h2>
        {hint && <p className="text-xs text-muted">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

function Secret({ value, placeholder, onSave, reveal = false }: { value?: string; placeholder: string; onSave: (v: string) => void; reveal?: boolean }) {
  const T = useT();
  const [v, setV] = useState("");
  return (
    <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); onSave(v.trim()); setV(""); }}>
      <input value={v} onChange={(e) => setV(e.target.value)} type={reveal ? "text" : "password"} autoComplete="off"
             placeholder={value ? (reveal ? value : T("•••••••• saved")) : placeholder}
             className="min-w-0 flex-1 rounded-lg border border-line bg-panel px-3 py-2 text-sm outline-none focus:border-accent" />
      <button className="btn-ghost text-sm">{v ? T("Save") : value ? T("Clear") : T("Save")}</button>
    </form>
  );
}
