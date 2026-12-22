/**
 * Does taste carry over from one kind of thing to another? (opt-in, local, never in CI)
 *   CINEGRAPH_DATA=<films dir> CINEGRAPH_MEMORY=memory.json CINEGRAPH_OUT=out.json npx vitest run --config vitest.replay.config.ts cross
 * Walks a real memory in order and predicts each film (then each series) twice: from every earlier answer, and from
 * earlier answers of the same kind only. The day there are enough recipe answers, the same comparison applies to them.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "vitest";
import { ACTION_VALUE, emptyState, migrate, type State } from "../store";
import { scoreOne } from "./recommend";
import { auc, loadFilmsFromDisk } from "./replay";

test("films and series, shared or apart", () => {
  const path = process.env.CINEGRAPH_MEMORY;
  if (!path) return;
  const mem = migrate(JSON.parse(readFileSync(path, "utf8"))) as State;
  const d = loadFilmsFromDisk(process.env.CINEGRAPH_DATA ?? "public/data/films");
  const history = Object.values(mem.feedback).filter((f) => f.domain === "films" && d.index.has(f.key)).sort((a, b) => a.at - b.at);
  const out: Record<string, unknown> = {
    answersPerSpace: Object.values(mem.feedback).reduce<Record<string, number>>((n, f) => ({ ...n, [f.domain]: (n[f.domain] ?? 0) + 1 }), {}),
  };
  for (const kind of ["movie", "tv"] as const) {
    for (const shared of [true, false]) {
      let s: State = emptyState();
      s.settings.hideBlocked = false;
      const pos: number[] = [], neg: number[] = [];
      for (const fb of history) {
        const row = d.index.get(fb.key)!;
        const same = d.films[row].k === kind;
        const v = ACTION_VALUE[fb.action];
        if (same && v != null && fb.action !== "ok") (v > 0.4 ? pos : neg).push(scoreOne(d, s, row).p);
        if (same || shared) s = { ...s, feedback: { ...s.feedback, [fb.key]: fb }, history: [...s.history, fb] };
      }
      out[`${kind} from ${shared ? "films and series" : "its own kind only"}`] = { auc: +auc(pos, neg).toFixed(3), liked: pos.length, other: neg.length };
    }
  }
  writeFileSync(process.env.CINEGRAPH_OUT ?? "cross-result.json", JSON.stringify(out, null, 1));
}, 600_000);
