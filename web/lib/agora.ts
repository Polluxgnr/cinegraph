"use client";

import { useEffect, useState } from "react";
import { useStore } from "./store";

/** Agora, the review reader running on your PC (the repository's agora/ folder). */
export const AGORA_URL = "http://127.0.0.1:8765";

/** An address this site may reach (see lib/csp.ts): this PC, or one of yours through Tailscale. Anything else would be
 *  blocked by the browser without a word, so it is refused with a reason instead. */
export function agoraAddress(typed: string): string | null {
  const s = typed.trim();
  if (!s) return AGORA_URL;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `${/\.ts\.net/i.test(s) ? "https" : "http"}://${s}`);
    if (u.protocol === "http:" && ["127.0.0.1", "localhost"].includes(u.hostname) && u.port === "8765") return u.origin;
    if (u.protocol === "https:" && u.hostname.endsWith(".ts.net") && !u.port) return u.origin;
  } catch {
    /* not an address */
  }
  return null;
}

/** Is Agora answering, and has it a model to write with? Asked again every few seconds until it is up, so starting it
 *  is enough: no reload. `hint` is Agora's own advice when it has no model yet. */
export function useAgora(): { base: string; up: boolean | null; hint?: string } {
  const base = useStore((s) => s.settings.agoraUrl) || AGORA_URL;
  const [state, setState] = useState<{ up: boolean | null; hint?: string }>({ up: null });
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      if (document.visibilityState === "visible") {
        try {
          // long enough for the browser to ask you whether this site may reach your own PC
          const r = await fetch(`${base}/api/meta`, { signal: AbortSignal.timeout(15_000) });
          const m = (await r.json()) as { hint?: string };
          if (live) setState({ up: r.ok, hint: m.hint });
          if (r.ok && !m.hint) return;
        } catch {
          if (live) setState({ up: false });
        }
      }
      if (live) timer = setTimeout(check, 5000);
    };
    void check();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [base]);
  return { base, ...state };
}
