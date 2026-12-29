"use client";

import { useId, useState } from "react";
import { AGORA_URL, agoraAddress } from "@/lib/agora";
import { useT } from "@/lib/i18n";
import { setSettings, useStore } from "@/lib/store";

/** How to start Agora, in the order it happens on your PC. */
export default function AgoraSetup() {
  const T = useT();
  return (
    <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink/90 marker:text-muted">
      <li>{T("On your PC, open the cinegraph folder, then agora.")}</li>
      <li>{T("Double-click start.cmd and leave its window open. The first time, it installs itself (a few minutes, about 500 MB).")}</li>
      <li>{T("Come back here: this page notices by itself. If the browser asks whether this site may reach your local network, allow it.")}</li>
    </ol>
  );
}

/** Where Agora answers: this PC by default, or another one of yours through Tailscale (from the phone). */
export function AgoraAddress() {
  const T = useT();
  const saved = useStore((s) => s.settings.agoraUrl);
  const id = useId();
  const [typed, setTyped] = useState<string | null>(null);
  const [state, setState] = useState<"ok" | "bad" | null>(null);
  return (
    <form className="space-y-1.5" data-testid="agora-address" onSubmit={(e) => {
      e.preventDefault();
      const url = agoraAddress(typed ?? saved ?? "");
      setState(url ? "ok" : "bad");
      if (!url) return;
      setSettings({ agoraUrl: url === AGORA_URL ? undefined : url });
      setTyped(null);
    }}>
      <label className="block text-xs text-muted" htmlFor={id}>{T("Agora's address")}</label>
      <div className="flex gap-2">
        <input id={id} value={typed ?? saved ?? AGORA_URL} onChange={(e) => { setTyped(e.target.value); setState(null); }} inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false}
               aria-invalid={state === "bad"} className="min-w-0 flex-1 rounded-lg border border-line bg-panel px-3 py-2 text-sm text-ink outline-none focus:border-accent" />
        <button className="btn-ghost px-3 py-1.5 text-sm">{T("Save the address")}</button>
      </div>
      <p className={`text-xs ${state === "bad" ? "text-nope" : "text-muted"}`} role="status">
        {state === "bad" ? T("This site can only reach http://127.0.0.1:8765, or an https address ending in .ts.net.") : state === "ok" ? T("Address saved.") : T("From your phone, use your PC's Tailscale address: https://…ts.net.")}
      </p>
    </form>
  );
}
