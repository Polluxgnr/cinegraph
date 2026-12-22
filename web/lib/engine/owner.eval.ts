/**
 * The engine on a real memory (opt-in, local, never in CI):
 *   CINEGRAPH_DATA=<films dir> CINEGRAPH_MEMORY=memory.json CINEGRAPH_OUT=out.json [CINEGRAPH_VARIANTS='{"x":{"cf":1.2,"lr":0.3}}'] \
 *     npx vitest run --config vitest.replay.config.ts owner
 * Walks the answers in order, predicting each from the ones before (liked vs rejected, liked vs "no idea"), then hides
 * one liked title in five and looks for it in the top 50.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "vitest";
import { migrate, type State } from "../store";
import { personalScore } from "./myScore";
import { loadFilmsFromDisk, replayAnswers } from "./replay";
import { FEATURES, FILM_W } from "./score";
import { KNOBS } from "./knobs";

test("owner", () => {
  const path = process.env.CINEGRAPH_MEMORY;
  if (!path) return;
  const mem = migrate(JSON.parse(readFileSync(path, "utf8"))) as State;
  const d = loadFilmsFromDisk(process.env.CINEGRAPH_DATA ?? "public/data/films");
  const variants = JSON.parse(process.env.CINEGRAPH_VARIANTS ?? '{"now":{}}') as Record<string, Record<string, number>>;
  const w0 = [...FILM_W], k0 = { ...KNOBS };
  const history = Object.values(mem.feedback).filter((f) => f.domain === "films").sort((a, b) => a.at - b.at);
  const out: Record<string, unknown> = {};
  for (const [name, set] of Object.entries(variants)) {
    FILM_W.splice(0, FILM_W.length, ...w0);
    Object.assign(KNOBS, k0);
    for (const [k, v] of Object.entries(set)) {
      if (k in KNOBS) (KNOBS as Record<string, number>)[k] = v;
      else FILM_W[FEATURES.indexOf(k as (typeof FEATURES)[number])] = v;
    }
    const r = replayAnswers(d, history);
    let found = 0, hidden = 0, top10 = 0;
    for (let fold = 0; fold < 5; fold++) {
      const p = personalScore(d, mem, {}, fold);
      if (p) { found += p.found.length; hidden += p.hidden; top10 += p.found.filter((x) => x.rank <= 10).length; }
    }
    out[name] = { taste: +r.tasteAUC.toFixed(3), like: +r.posMean.toFixed(2), reject: +r.negMean.toFixed(2), known: +r.knownAUC.toFixed(3), top50: `${found}/${hidden}`, top10 };
  }
  writeFileSync(process.env.CINEGRAPH_OUT ?? "owner-result.json", JSON.stringify(out, null, 1));
}, 600_000);
