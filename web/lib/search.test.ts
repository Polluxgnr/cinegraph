import { expect, test, vi } from "vitest";
import type { DomainData } from "./data";
import { whenFolded } from "./search";
import type { Entity } from "./types";

const catalogue = (n: number) => ({
  name: "music",
  entities: Array.from({ length: n }, (_, i) => ({ key: `music:${i}`, domain: "music", title: `Été ${i}`, subtitle: "", tags: [] }) as unknown as Entity),
}) as unknown as DomainData;

test("a search typed early waits for the index in slices, and a newer one cancels it", async () => {
  let now = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => (now += 10)); // every title takes 10 ms: a slice holds three
  const order: string[] = [];
  const cancel = whenFolded(catalogue(40), () => order.push("cancelled"));
  cancel();
  whenFolded(catalogue(40), () => order.push("found"));
  setTimeout(() => order.push("page"), 0); // what the page has to do meanwhile
  await vi.waitFor(() => expect(order).toContain("found"));
  expect(order).toEqual(["page", "found"]);
  clock.mockRestore();
});
