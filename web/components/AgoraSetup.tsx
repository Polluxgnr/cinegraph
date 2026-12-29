"use client";

import { useId, useState } from "react";
import { AGORA_URL, agoraAddress } from "@/lib/agora";
import { useT } from "@/lib/i18n";
import { setSettings, useStore } from "@/lib/store";

/** How to install Agora, once, in the order it happens on your PC. */
export default function AgoraSetup() {
  const T = useT();
  return (
    <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink/90 marker:text-muted">
      <li>{T("On your PC, open the cinegraph folder, then agora.")}</li>
      <li>{T("Double-click start.cmd once. It installs Agora (a few minutes, about 500 MB), which then starts by itself with Windows.")}</li>
      <li>{T("Come back here: this page notices by itself. If the browser asks whether this site may reach your local network, allow it.")}</li>
    </ol>
  );
}

/** What to show while Agora doesn't answer: how to wake it when it worked before, how to install it otherwise. */
export function AgoraDown({ known, children }: { known: boolean; children: React.ReactNode }) {
  const T = useT();
  return (
    <div className="space-y-3 text-sm text-muted">
      {known ? (
        <>
          <p>{T("Your PC doesn't answer. It may be off or asleep, or this device may not be on your Tailscale network. Agora starts by itself with Windows, and this page notices when it is back.")}</p>
          <details><summary className="cursor-pointer">{T("Installation and address")}</summary><div className="mt-3 space-y-3"><AgoraSetup /><AgoraAddress /></div></details>
        </>
      ) : (
        <><p>{children}</p><AgoraSetup /><AgoraAddress /></>
      )}
    </div>
  );
}

/** Ready, busy, or not answering. */
export function AgoraStatus({ up, running }: { up: boolean | null; running: number }) {
  const T = useT();
  return (
    <span className={`text-xs ${up ? "text-like" : "text-muted"}`} role="status">
      {up == null ? "…" : !up ? T("○ Agora doesn't answer") : running ? T("● Agora is reading ({n})", { n: running }) : T("● Agora is ready")}
    </span>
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
        {state === "bad" ? T("This site can only reach http://127.0.0.1:8765, or an https address ending in .ts.net.") : state === "ok" ? T("Address saved.") : T("Found by itself on this PC, and on your phone once sync is on. Type an address only if that fails: https://…ts.net.")}
      </p>
    </form>
  );
}
