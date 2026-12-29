"use client";

import Markdown, { inline } from "@/components/Markdown";
import type { Answer, Source } from "@/lib/agora";
import { fmtDate } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { addTip, useStore } from "@/lib/store";
import { guessCategory, hasTip, TIP_CAT } from "@/lib/tips";

const web = (url?: string) => (url && /^https?:\/\//.test(url) ? url : undefined);

/** Agora's answer: each [3] opens source 3. Text written by a model from posts, so nothing in it is ever run as HTML. */
export default function AgoraAnswer({ question, answer, sources, onAsk }: { question: string; answer: Answer; sources: Source[]; onAsk: (q: string) => void }) {
  const T = useT();
  const tips = useStore((s) => s.tips);
  const cited = (s: string) => s.replace(/\[(\d+(?:\s*,\s*\d+)*)\](?!\()/g, (_, n: string) => n.split(",").map((x) => `[[${x.trim()}]]`).join(""));
  const card = (n: string) => {
    const src = sources.find((x) => x.id === Number(n));
    const href = web(src?.url);
    return src && href ? { href, title: `${src.label ?? src.platform} · ${src.title ?? ""}` } : null;
  };
  const line = (s: string) => inline(cited(s), card);
  const label = "mb-1 text-xs text-muted";
  return (
    <div className="space-y-4 text-sm leading-relaxed" data-testid="agora-answer">
      {answer.tldr && <p className="text-base">{line(answer.tldr)}</p>}
      {!!answer.warnings?.length && <ul className="space-y-1 rounded-xl border border-nope/40 p-3">{answer.warnings.map((w, i) => <li key={i}>⚠ {line(w)}</li>)}</ul>}
      {!!answer.items?.length && (
        <ul className="space-y-1.5">{answer.items.map((x, i) => (
          <li key={i} className="rounded-xl bg-panel-2 p-2.5"><b>{x.name}</b>{x.verdict && <span className="text-muted"> · {x.verdict}</span>}{x.why && <p className="text-ink/80">{line(x.why)}</p>}</li>
        ))}</ul>
      )}
      {!!answer.places?.length && (
        <div data-testid="agora-places">
          <h3 className={label}>{T("Places")}</h3>
          <ul className="space-y-1.5">
            {answer.places.map((p, i) => {
              const pos = p.lat != null && p.lon != null;
              const saved = pos && tips != null && hasTip(p.name, p.lat!, p.lon!);
              const cat = guessCategory(`${question} ${p.name} ${p.summary ?? ""}`);
              const src = (p.sources ?? []).map((n) => web(sources.find((x) => x.id === n)?.url)).find(Boolean);
              return (
                <li key={i} className="flex items-start gap-2 rounded-xl bg-panel-2 p-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{TIP_CAT[cat].emoji} {p.name}{p.area && <span className="text-xs font-normal text-muted"> · {p.area}</span>}{p.status === "closed" && <span className="text-xs text-nope"> · {T("closed")}</span>}</p>
                    {p.summary && <p className="text-xs text-ink/80">{line(p.summary)}</p>}
                    {p.warnings && <p className="text-xs text-nope">⚠ {line(p.warnings)}</p>}
                  </div>
                  {pos ? (
                    <button className="btn-ghost shrink-0 px-2 py-1 text-xs" disabled={saved}
                            onClick={() => addTip({ title: p.name, category: cat, note: [p.summary?.replace(/\s*\[\d+(?:,\s*\d+)*\]/g, ""), p.warnings ? `⚠ ${p.warnings}` : ""].filter(Boolean).join("\n") || undefined,
                              url: src, lat: p.lat!, lon: p.lon!, where: p.area, source: "agora" })}>
                      {saved ? T("✓ On my map") : T("Save to my map")}
                    </button>
                  ) : <span className="shrink-0 text-[11px] text-muted">{T("no position")}</span>}
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {answer.answer_md && <Markdown text={cited(answer.answer_md).replace(/^#+\s*(.+?)\s*$/gm, (_, h: string) => `\n**${h.replace(/\*\*/g, "")}**\n`)} card={card} />}
      {!!answer.consensus?.length && <div><h3 className={label}>{T("Most people agree")}</h3><ul className="list-disc space-y-1 pl-5">{answer.consensus.map((c, i) => <li key={i}>{line(c)}</li>)}</ul></div>}
      {!!answer.disagreements?.length && (
        <div><h3 className={label}>{T("Where they disagree")}</h3>
          {answer.disagreements.map((d, i) => <p key={i}><b>{d.topic}:</b> {(d.sides ?? []).map((s, k) => <span key={k}>{k ? " / " : ""}{line(s)}</span>)}</p>)}</div>
      )}
      {!!answer.facts_vs_crowd?.length && (
        <div><h3 className={label}>{T("What is said officially, what people report")}</h3>
          {answer.facts_vs_crowd.map((f, i) => <p key={i}>{line(f.official)} / {line(f.crowd)}</p>)}</div>
      )}
      {answer.gaps && <p className="text-muted">{T("Not covered:")} {line(answer.gaps)}</p>}
      {!!answer.followups?.length && <div className="flex flex-wrap gap-1.5">{answer.followups.map((q) => <button key={q} className="chip text-left text-xs" onClick={() => onAsk(q)}>{q}</button>)}</div>}
      {sources.length > 0 && (
        <details data-testid="agora-sources">
          <summary className="cursor-pointer text-xs text-muted">{T("Sources ({n})", { n: sources.length })}</summary>
          <ol className="mt-2 space-y-1 text-xs">
            {sources.map((s) => (
              <li key={s.id}><span className="text-muted">{s.id}. {s.label ?? s.platform}{s.date ? ` · ${fmtDate(s.date)}` : ""} · </span>
                {web(s.url) ? <a href={s.url} target="_blank" rel="noreferrer" className="text-accent hover:underline">{(s.title || s.url).slice(0, 110)}</a> : (s.title ?? T("Your files"))}</li>
            ))}
          </ol>
        </details>
      )}
      {answer.stats && <p className="text-[11px] text-muted">{T("{read} posts read with their comments, {found} found · {s} s · {model}", { read: answer.stats.read, found: answer.stats.found, s: answer.stats.seconds, model: answer.stats.model })}</p>}
    </div>
  );
}
