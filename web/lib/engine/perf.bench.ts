// Times what a phone does before the first screen, on a real exported catalogue: `CINEGRAPH_DATA=<folder with films/> npm run perf`.
import { readFileSync } from "node:fs";
import { it } from "vitest";
import { decodeCols, expandFilm, type FilmData, filmEntity, fromColumns, norms, QMatrix } from "../data";
import { likelySeen } from "../library";
import { searchPeople } from "../people";
import { emptyState, type State } from "../store";
import { recommend, scoreOne } from "./recommend";

const dir = `${process.env.CINEGRAPH_DATA ?? "public/data"}/films/`;
const read = (f: string) => JSON.parse(readFileSync(dir + f, "utf-8"));
function matrix(p: string) {
  const q = new Int8Array(readFileSync(`${dir}${p}.i8`).buffer.slice(0));
  const s = new Float32Array(readFileSync(`${dir}${p}.scale.f32`).buffer.slice(0));
  return new QMatrix(q, s, q.length / s.length);
}

it("times the first screen", () => {
  const t = <T,>(label: string, fn: () => T): T => {
    const a = performance.now();
    const out = fn();
    process.stderr.write(`PERF ${label.padEnd(34)} ${Math.round(performance.now() - a)} ms\n`);
    return out;
  };
  const text = readFileSync(`${dir}catalog.core.json`, "utf-8");
  const raw = t("parse the catalogue", () => JSON.parse(text));
  const films = t("columns to films", () => fromColumns(decodeCols(raw)));
  t("poster addresses and links", () => films.forEach(expandFilm));
  const entities = t("films to entities", () => films.map((f) => filmEntity(f)));
  const [emb, cf, taste, collections] = [matrix("emb"), matrix("taste"), read("taste.json"), read("collections.json")];
  const d: FilmData = {
    name: "films", label: "Films", entities, index: new Map(entities.map((e, i) => [e.key, i])), emb, norms: t("vector lengths", () => norms(emb)), films, people: read("people.json"),
    collections, collectionOf: new Map(collections.map((c: { key: string }) => [c.key, c])), cf, cfIndex: new Map(taste.ids.map((id: number, i: number) => [id, i])), cfReal: taste.real, subgenres: read("subgenres.json"),
    ...(taste.gram ? { gram: taste.gram } : {}),
  };
  const known = films.map((f, i) => [i, f.vc ?? 0]).sort((a, b) => b[1] - a[1]).slice(0, 1200).map(([i]) => i);
  const memory = (n: number): State => {
    const s = emptyState();
    for (let i = 0; i < n; i++) {
      const key = entities[known[(i * 37) % known.length]].key;
      s.feedback[key] = { key, domain: "films", action: i % 4 ? "liked" : "disliked", at: Date.now() - i * 36e5 };
    }
    return s;
  };
  for (const n of [0, 5, 300]) {
    const s = memory(n);
    const first = t(`${n} answers: first ranking`, () => recommend(d, s, { n: 16 }));
    t(`${n} answers: nine more rows`, () => { for (let i = 0; i < 9; i++) recommend(d, s, { n: 14, filter: (e) => !!e.film?.g?.includes(["Drama", "Comedy", "Action"][i % 3]) }); });
    t(`${n} answers: 50 match scores`, () => { for (let i = 0; i < 50; i++) scoreOne(d, s, i * 11); });
    t(`${n} answers: poster wall`, () => likelySeen(d, s));
    process.stderr.write(`TOP ${first.slice(0, 8).map((r) => `${r.entity.title} ${Math.round(r.p * 100)}`).join(", ")}\n`);
  }
  for (const q of ["v", "vi", "vil", "vill", "villeneuve", "vilneuve denis"]) t(`people: "${q}"`, () => searchPeople(d, q));
}, 120_000);
