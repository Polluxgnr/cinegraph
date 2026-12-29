import { describe, expect, it } from "vitest";
import { AGORA_URL, agoraAddress } from "./agora";
import { CSP } from "./csp";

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
