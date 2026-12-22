/**
 * The ranker's own features for real MovieLens users, written out so the starting weights can be fitted
 * (backend/cinegraph/recsys/fit_ranker.py). Opt-in:
 *   CINEGRAPH_DATA=<films dir> CINEGRAPH_FIT_USERS=users.json CINEGRAPH_FIT_OUT=rows.f32 [CINEGRAPH_FIT_PART=0/4] \
 *     npx vitest run --config vitest.replay.config.ts fit
 * A user: { known: [film id, rating][], rated: [film id, rating][], other: film id[] } (rated = hidden answers,
 * other = popular titles they never rated). One row per candidate: user, kind (1 rated, 0 other), rating, n, prior, ...features.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "vitest";
import { emptyState } from "../store";
import { context } from "./recommend";
import { loadFilmsFromDisk } from "./replay";
import { FEATURES, features, prior } from "./score";

interface FitUser { known: [number, number][]; rated: [number, number][]; other: number[] }

test("features for fitting", () => {
  const path = process.env.CINEGRAPH_FIT_USERS;
  if (!path) return;
  const d = loadFilmsFromDisk(process.env.CINEGRAPH_DATA ?? "public/data/films");
  const [part, parts] = (process.env.CINEGRAPH_FIT_PART ?? "0/1").split("/").map(Number);
  const users = JSON.parse(readFileSync(path, "utf8")) as FitUser[];
  const rows: number[] = [];
  users.forEach((u, ui) => {
    if (ui % parts !== part) return;
    const s = emptyState();
    s.settings.hideBlocked = false;
    for (const [id, r] of u.known) {
      const key = `films:${id}`;
      if (d.index.has(key)) s.feedback[key] = { key, domain: "films", action: r >= 4.5 ? "loved" : r >= 3.5 ? "liked" : r >= 2.5 ? "ok" : "disliked", at: Date.now(), rating: r };
    }
    const c = context(d, s);
    const push = (id: number, kind: number, rating: number) => {
      const row = d.index.get(`films:${id}`);
      if (row != null) rows.push(ui, kind, rating, c.p.n, prior(d, row), ...features(c, row).x);
    };
    u.rated.forEach(([id, r]) => push(id, 1, r));
    u.other.forEach((id) => push(id, 0, 0));
  });
  writeFileSync(process.env.CINEGRAPH_FIT_OUT ?? "fit-rows.f32", Buffer.from(Float32Array.from(rows).buffer));
  writeFileSync(`${process.env.CINEGRAPH_FIT_OUT ?? "fit-rows.f32"}.json`, JSON.stringify({ columns: ["user", "kind", "rating", "n", "prior", ...FEATURES] }));
}, 600_000);
