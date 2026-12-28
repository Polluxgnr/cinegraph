/** What the engine reads of your memory, as a short text: the same text, the same recommendations. */
import { listTime } from "./merge";
import type { State } from "./store";

const keys = new WeakMap<State, string>();
export function tasteKey(s: State): string {
  let k = keys.get(s);
  if (k) return k;
  const late = <T,>(x: Record<string, T> | undefined, at: (v: T) => number) => {
    const all = Object.values(x ?? {});
    return `${all.length}@${all.reduce((m, v) => Math.max(m, at(v)), 0)}`;
  };
  const w = Object.entries(s.learned.ranker).map(([d, r]) => `${d}${r.n}/${r.v}/${r.w[0]}`);
  const { blocked, hideBlocked, platforms, uiLang, tasteAt } = s.settings;
  k = JSON.stringify([
    s.history.length, late(s.feedback, (f) => f.at), late(s.lists, listTime), late(s.signals, (x) => x.at), late(s.progress, (p) => p.updated),
    w, s.custom.length, s.custom.at(-1)?.title, blocked, hideBlocked, platforms, uiLang, tasteAt, s.spotify?.connectedAt, late(s.imports, (i) => i.at),
  ]);
  keys.set(s, k);
  return k;
}
