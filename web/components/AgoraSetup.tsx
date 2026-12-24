"use client";

import { useT } from "@/lib/i18n";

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
