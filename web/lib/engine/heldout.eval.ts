/**
 * The app's own engine on held-out MovieLens users (run by the weekly pipeline, see .github/workflows/data.yml):
 *   CINEGRAPH_DATA=<export>/films CINEGRAPH_EVAL_USERS=<data>/eval_users.json CINEGRAPH_EVAL_OUT=out.json  *   npx vitest run --config vitest.replay.config.ts lib/engine/heldout.eval.ts
 * "before" = the engine as it was before the last tuning round, "after" = now.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "vitest";
import { heldOut, loadFilmsFromDisk, type HeldOutUser } from "./replay";
import { DEFAULT_W, FEATURES, FILM_W } from "./score";

/** The hand-set weights films used until December 2026, on today's features. */
export const PREVIOUS_W = DEFAULT_W;

test("held-out favourites, app engine", () => {
  const usersPath = process.env.CINEGRAPH_EVAL_USERS;
  if (!usersPath) return;
  expect(PREVIOUS_W).toHaveLength(FEATURES.length);
  const d = loadFilmsFromDisk(process.env.CINEGRAPH_DATA ?? "public/data/films");
  const users = JSON.parse(readFileSync(usersPath, "utf8")) as HeldOutUser[];
  const out = { before: heldOut(d, users, PREVIOUS_W, false), after: heldOut(d, users, FILM_W, true) };
  writeFileSync(process.env.CINEGRAPH_EVAL_OUT ?? "heldout-result.json", JSON.stringify(out, null, 1));
}, 1_800_000);
