import { describe, expect, it } from "vitest";
import { AGORA_URL, agoraAddress, agoraPlaces, clipBookmark, newRun, readClip, readEvents, step } from "./agora";
import { CSP } from "./csp";
import { mergeSettings } from "./merge";
import type { Settings } from "./store";

describe("Agora's address", () => {
  it("takes this PC and a Tailscale name, however it is typed", () => {
    expect(agoraAddress("")).toBe(AGORA_URL);
    expect(agoraAddress("localhost:8765/")).toBe("http://localhost:8765");
    expect(agoraAddress("my-pc.net.ts.net")).toBe("https://my-pc.net.ts.net");
    expect(agoraAddress("https://my-pc.net.ts.net/ask")).toBe("https://my-pc.net.ts.net");
  });
  it.each(["http://127.0.0.1:9000", "http://my-pc.net.ts.net", "https://my-pc.net.ts.net:8443", "https://evil.example", "https://ts.net.evil.example", "javascript:alert(1)", "::"])("refuses %s", (x) => {
    expect(agoraAddress(x)).toBeNull();
  });
  it("only accepts what the security policy lets through", () => {
    const connect = CSP.split("; ").find((x) => x.startsWith("connect-src"))!;
    expect(connect).toContain("https://*.ts.net");
    expect(connect).toContain(AGORA_URL);
  });
});

describe("finding Agora", () => {
  const agoraPc = { url: "https://my-pc.net.ts.net" };
  it("looks on this device first where it has answered, on the known PC first elsewhere", () => {
    expect(agoraPlaces({})).toEqual([AGORA_URL]);
    expect(agoraPlaces({ agoraPc })).toEqual([agoraPc.url, AGORA_URL]);
    expect(agoraPlaces({ agoraPc, agoraHere: true })).toEqual([AGORA_URL, agoraPc.url]);
    expect(agoraPlaces({ agoraPc, agoraUrl: "https://other.net.ts.net" })).toEqual(["https://other.net.ts.net"]);
  });
  it("ignores an address the site may not reach, whoever synced it", () => {
    expect(agoraPlaces({ agoraPc: { url: "https://evil.example" } })).toEqual([AGORA_URL]);
  });
  it("syncs the PC's address without touching the other settings", () => {
    const phone = { homeAirport: "NCE", tasteAt: 9 } as Settings, pc = { homeAirport: "CDG", tasteAt: 1, agoraHere: true, agoraPc: { url: agoraPc.url, at: 50 } } as Settings;
    expect(mergeSettings(phone, pc)).toMatchObject({ homeAirport: "NCE", agoraPc: { at: 50 } });
    expect(mergeSettings(phone, pc).agoraHere).toBeUndefined();
    expect(mergeSettings(pc, phone)).toMatchObject({ homeAirport: "NCE", agoraPc: { at: 50 }, agoraHere: true });
  });
});

describe("a search, event by event", () => {
  const body = (chunks: string[]) => new Response(new ReadableStream({ start(c) { chunks.forEach((x) => c.enqueue(new TextEncoder().encode(x))); c.close(); } }));
  it("reads lines cut anywhere, and the last one without its line break", async () => {
    let run = newRun("Q");
    await readEvents(body(['{"type":"job","id":"1","question":"Q?","created":5}\n{"type":"pl', 'an"}\n\n{"type":"source","name":"Web","status":"ok","count":3}\n{"type":"source","name":"X","status":"skipped"}\n',
      '{"type":"reading","done":1,"total":4}\n{"type":"sources","items":[{"id":1,"platform":"web","url":"u"}]}\n{"type":"answer","answer":{"tldr":"é"}}']), (e) => { run = step(run, e); });
    expect(run).toMatchObject({ id: "1", question: "Q?", step: "done", reading: [1, 4], found: [{ name: "Web", count: 3 }], answer: { tldr: "é" } });
    expect(run.sources).toHaveLength(1);
  });
  it("says why when Agora refuses", async () => {
    await expect(readEvents(new Response('{"error":"Ask a question"}', { status: 400 }), () => {})).rejects.toThrow("Ask a question");
    await expect(readEvents(new Response("<html>", { status: 502 }), () => {})).rejects.toThrow("Agora: 502");
  });
});

describe("a post sent from the bookmark", () => {
  it("arrives whole, and only from a web page", () => {
    const c = { url: "https://www.instagram.com/p/1/", title: "A & B", text: "50 % #sync=x\nné" };
    expect(readClip(`#clip=${encodeURIComponent(JSON.stringify(c))}`)).toEqual(c);
    expect(readClip(`#clip=${encodeURIComponent(JSON.stringify({ ...c, url: "javascript:alert(1)" }))}`)).toBeNull();
    for (const bad of ["", "#sync=abc", "#clip=%E0%A4%A", "#clip=null", "#clip=3"]) expect(readClip(bad)).toBeNull();
  });
  it("is a script the browser can parse", () => {
    const code = decodeURIComponent(clipBookmark("https://x.test/ask/").slice("javascript:".length));
    expect(() => new Function(code)).not.toThrow();
    expect(code).toContain('"https://x.test/ask/"');
  });
});
