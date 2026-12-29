/**
 * Answering = remembering + learning. The ranker sees the item's features as they were when you
 * answered, takes one SGD step towards your answer, and the tag bandit updates its arms.
 */
import { loadWhole as loadDomain } from "../custom"; // learning from half-loaded features would teach the wrong lesson
import type { DomainData } from "../data";
import { ACTION_VALUE, type Action, emptyState, type Feedback, getState, recordFeedback, type State, update } from "../store";
import { scoreOne } from "./recommend";
import { ENGINE, FEATURES, outdated, sgdStep, weights } from "./score";

/** The bandit has one arm per tag; a title feeds its three main ones. */
const armTags = (d: DomainData, row: number) => d.entities[row].tags.slice(0, 3).map((x) => x.toLowerCase());

/** Learning may wait for a download; your answer doesn't: after this long it is saved alone. */
const PATIENCE = 800;

export async function answer(
  key: string,
  domain: string,
  action: Action,
  extra: { chips?: string[]; rating?: number; source?: string } = {},
) {
  const at = Date.now();
  const loading = loadDomain(domain, [key]).catch(() => null);
  const ready = await Promise.race([loading, new Promise<null>((r) => setTimeout(() => r(null), PATIENCE))]);
  const before = getState();
  const learned = ready && lesson(ready, before, key, domain, action, extra.rating);
  recordFeedback({ key, domain, action, at, predicted: learned?.predicted, ...extra }, learned?.teach);
  if (ready) return;
  const d = await loading;
  const late = d && lesson(d, before, key, domain, action, extra.rating);
  if (late) update((s) => {
    late.teach(s);
    for (const f of [s.feedback[key], ...s.history.slice(-50)]) if (f?.key === key && f.at === at) f.predicted = late.predicted;
  });
}

/** What the engine expected of this answer, from what it knew just before, and what the answer teaches it. */
function lesson(d: DomainData, s: State, key: string, domain: string, action: Action, rating?: number) {
  const row = d.index.get(key);
  if (row == null) return null;
  const rec = scoreOne(d, s, row);
  const v = rating != null ? Math.max(-1, Math.min(1, (rating - 3) / 2)) : ACTION_VALUE[action];
  const teach = (st: State) => {
    if (v == null || action === "ok") return;
    const y = (v + 1) / 2;
    const cur = st.learned.ranker[domain];
    const n = outdated(cur, domain) ? 0 : cur?.n ?? 0;
    st.learned.ranker[domain] = { w: sgdStep(weights(cur, domain), rec.scored.x, y, n, domain), n: n + 1, v: ENGINE };
    const arms = (st.learned.arms[domain] ??= {});
    for (const t of armTags(d, row)) {
      const [a, b] = arms[t] ?? [1, 1];
      arms[t] = [a + y, b + (1 - y)];
    }
  };
  return { predicted: rec.p, teach };
}

/**
 * Rebuild the ranker from scratch by replaying your history: after a model change, or from Settings. Your answers are
 * walked in order, each predicted from the ones before it only: scoring them against today's full memory would let the
 * ranker peek at the answer it is learning from. Answers given meanwhile are walked too.
 */
export async function relearn(domain: string) {
  const d = await loadDomain(domain);
  // the store replaces its objects on every change: an answer is known by what it is, not by reference
  const id = (h: Feedback) => `${h.key}|${h.at}|${h.action}`;
  const seen = new Set<string>();
  let past: State = { ...emptyState(), settings: getState().settings };
  let w = weights(undefined, domain);
  let n = 0;
  const arms: Record<string, [number, number]> = {};
  const next = () => getState().history.filter((h) => h.domain === domain && !seen.has(id(h)));
  for (let todo = next(); todo.length; todo = next()) {
    for (const h of todo) {
      await new Promise((r) => setTimeout(r, 0)); // each step rebuilds a profile: keep the page responsive
      seen.add(id(h));
      const row = d.index.get(h.key);
      const v = h.rating != null ? (h.rating - 3) / 2 : ACTION_VALUE[h.action];
      const before = past;
      past = { ...past, feedback: { ...past.feedback, [h.key]: h }, history: [...past.history, h] };
      if (row == null || v == null || h.action === "ok") continue;
      const y = (v + 1) / 2;
      w = sgdStep(w, scoreOne(d, before, row).scored.x, y, n++, domain);
      for (const tag of armTags(d, row)) {
        const [a, b] = arms[tag] ?? [1, 1];
        arms[tag] = [a + y, b + (1 - y)];
      }
    }
  }
  update((st) => {
    st.learned.ranker[domain] = { w, n, v: ENGINE };
    st.learned.arms[domain] = arms;
  });
  return { examples: n, features: FEATURES.length };
}

const running = new Map<string, Promise<unknown>>();
/** The engine changed since your weights were learned: learn them again from your history, once, in the background. */
export function relearnIfOutdated(domain: string): Promise<unknown> {
  if (!outdated(getState().learned.ranker[domain], domain)) return Promise.resolve();
  if (!running.has(domain)) running.set(domain, relearn(domain).finally(() => running.delete(domain)));
  return running.get(domain)!;
}
