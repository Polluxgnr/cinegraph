"use client";

import Link from "next/link";
import { Fragment, type ReactNode } from "react";

const INLINE = /(\*\*[^*\n]+\*\*|(?<![\w*])\*[^*\n]+\*(?!\w)|\[\[[^\]\n]+\]\]|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g;

/** Bold, italics, web links and [[card]] links; everything else is plain text (no HTML is ever interpreted). */
export function inline(text: string, card?: (slug: string) => { href: string; title: string } | null): ReactNode {
  return text.split(INLINE).map((s, i) => {
    if (i % 2 === 0) return s;
    if (s.startsWith("**")) return <strong key={i}>{s.slice(2, -2)}</strong>;
    if (s.startsWith("[[")) {
      const [slug, label] = s.slice(2, -2).split("|");
      const to = card?.(slug.trim());
      if (to && /^https?:/.test(to.href)) return <a key={i} href={to.href} target="_blank" rel="noreferrer" title={to.title} className="mx-0.5 rounded bg-accent/15 px-1 text-[11px] text-accent">{slug}</a>;
      return to ? <Link key={i} href={to.href} className="text-accent hover:underline">{label ?? to.title}</Link> : <Fragment key={i}>{label ?? slug}</Fragment>;
    }
    if (s.startsWith("*")) return <em key={i}>{s.slice(1, -1)}</em>;
    const [, label, url] = /^\[([^\]]+)\]\((.+)\)$/.exec(s)!;
    return <a key={i} href={url} target="_blank" rel="noreferrer" className="text-accent hover:underline">{label} ↗</a>;
  });
}

const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

/** The small Markdown recipe cards use: paragraphs, lists, check boxes, quotes and tables. */
export default function Markdown({ text, card }: { text: string; card?: Parameters<typeof inline>[1] }) {
  const out: ReactNode[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    const take = (re: RegExp) => {
      const from = i;
      while (i < lines.length && re.test(lines[i])) i++;
      return lines.slice(from, i);
    };
    if (!l.trim()) i++;
    else if (/^\s*\|/.test(l)) {
      const [head, ...body] = take(/^\s*\|/).filter((r) => !/^[\s|:-]+$/.test(r)).map(cells);
      out.push(
        <div key={i} className="overflow-x-auto"><table className="w-full text-left text-sm">
          <thead><tr>{head?.map((c, k) => <th key={k} className="border-b border-line py-1.5 pr-4 font-medium">{inline(c, card)}</th>)}</tr></thead>
          <tbody>{body.map((r, k) => <tr key={k}>{r.map((c, j) => <td key={j} className="border-b border-line/50 py-1.5 pr-4 align-top">{inline(c, card)}</td>)}</tr>)}</tbody>
        </table></div>,
      );
    } else if (/^\s*[-*]\s/.test(l)) {
      out.push(<ul key={i} className="space-y-1.5">{take(/^\s*[-*]\s/).map((x, k) => {
        const t = x.replace(/^\s*[-*]\s+/, "");
        const box = /^\[([ xX])\]\s*/.exec(t);
        const body = box ? t.slice(box[0].length) : t;
        return body.trim() ? <li key={k} className="flex gap-2"><span aria-hidden className="text-muted">{box ? (box[1] === " " ? "☐" : "☑") : "–"}</span><span className="min-w-0">{inline(body, card)}</span></li> : null;
      })}</ul>);
    } else if (/^\s*\d+[.)]\s/.test(l)) {
      out.push(<ol key={i} className="space-y-1.5">{take(/^\s*\d+[.)]\s/).map((x, k) => <li key={k}>{inline(x.trim(), card)}</li>)}</ol>);
    } else if (/^\s*>/.test(l)) out.push(<blockquote key={i} className="italic text-ink/85">{inline(take(/^\s*>/).map((x) => x.replace(/^\s*>\s?/, "")).join(" "), card)}</blockquote>);
    else {
      const from = i++;
      while (i < lines.length && lines[i].trim() && !/^\s*(?:[-*]\s|\d+[.)]\s|>|\|)/.test(lines[i])) i++;
      out.push(<p key={i}>{inline(lines.slice(from, i).join(" ").replace(/^#+\s*|^\\(?=#)/, ""), card)}</p>);
    }
  }
  return <div className="space-y-3 text-sm leading-relaxed">{out}</div>;
}
