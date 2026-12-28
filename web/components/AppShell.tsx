"use client";

import { useT } from "@/lib/i18n";

import { useEffect, useRef, useState } from "react";
import { asset } from "@/lib/data";
import { getState, loadState } from "@/lib/store";
import { askYes } from "@/lib/dialog";
import { closeToast, toast, useToast } from "@/lib/toast";
import { accountOf, type DeviceLink, flushSync, linkDevice, pullGist, readDeviceLink, scheduleSync } from "@/lib/sync";
import QuestionBox from "@/components/QuestionBox";

/**
 * Restores your memory and keeps it in step with your other devices: pull when the app opens or comes
 * back to the foreground, push a few seconds after a change and right away when you leave it.
 */
export default function AppShell() {
  const note = useToast();
  const [offline, setOffline] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const t = useT();
  const say = useRef(t);
  useEffect(() => {
    say.current = t;
  });
  useEffect(() => {
    const on = () => setOffline(!navigator.onLine);
    const t = setTimeout(on, 0);
    window.addEventListener("online", on);
    window.addEventListener("offline", on);
    return () => {
      clearTimeout(t);
      window.removeEventListener("online", on);
      window.removeEventListener("offline", on);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let lastPull = 0;
    let warm: ReturnType<typeof setTimeout> | undefined;
    const flash = (m: string) => void (!cancelled && toast(m));
    const pull = async (announce: boolean) => {
      if (!getState().settings.gistToken || Date.now() - lastPull < 30_000) return;
      lastPull = Date.now();
      try {
        if ((await pullGist()) && announce) flash(say.current("Memory synced"));
      } catch (e) {
        flash(say.current("Sync failed: {why}", { why: (e as Error).message }));
      }
    };
    /** The link says where your memory goes: you see whose account it is before anything leaves. */
    const link = async (l: DeviceLink) => {
      const T = say.current;
      const mine = getState().settings.gistToken;
      if (mine === l.token) return pull(true);
      const [account, before] = await Promise.all([accountOf(l.token), mine ? accountOf(mine).catch(() => "?") : undefined]);
      if (before && before !== account && !(await askYes({
        title: T("Replace the account of this device?"), yes: T("Continue"), danger: true,
        text: T("This device already saves your memory to {before}'s GitHub account. This link comes from {account}'s account.", { before, account }),
      }))) return;
      if (!(await askYes({
        title: T("Link this device?"), yes: T("Link"),
        text: T("Your answers, lists and notes will be saved to {account}'s GitHub account and shared with the devices linked to it. Say yes only if this account is yours.", { account }),
      }))) return;
      linkDevice(l);
      lastPull = 0;
      await pull(false);
      flash(T("Linked: memory synced with your other devices"));
    };
    (async () => {
      await loadState();
      const l = readDeviceLink();
      if (l) await link(l).catch((e: Error) => flash(say.current("Sync failed: {why}", { why: e.message })));
      else await pull(true);
    })();
    const onSave = () => {
      setUnsaved(false);
      scheduleSync();
    };
    const onUnsaved = () => setUnsaved(true);
    window.addEventListener("cinegraph:unsaved", onUnsaved);
    const onVisible = () => (document.visibilityState === "visible" ? pull(false) : flushSync());
    window.addEventListener("cinegraph:saved", onSave);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pagehide", flushSync);
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker.register(asset("/sw.js"), { scope: asset("/") }).catch(() => {});
      // the other pages, once this one is quiet
      warm = setTimeout(() => void navigator.serviceWorker.ready.then((r) => r.active?.postMessage("warm")), 6000);
    }
    return () => {
      cancelled = true;
      clearTimeout(warm);
      window.removeEventListener("cinegraph:saved", onSave);
      window.removeEventListener("cinegraph:unsaved", onUnsaved);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pagehide", flushSync);
    };
  }, []);

  const banner = unsaved ? t("This browser isn't saving your answers (private window or full disk). They will be lost when you close it.")
    : offline ? t("Offline · everything you do is saved and will sync when you're back") : null;
  return (
    <>
      <QuestionBox />
      {banner && (
        <div role="status" className={`fixed left-1/2 top-3 z-50 w-max max-w-[92vw] -translate-x-1/2 rounded-2xl border bg-panel-2 px-4 py-1.5 text-center text-xs text-ink shadow-xl md:top-4 ${unsaved ? "border-nope" : "border-line"}`}>{banner}</div>
      )}
      <div role="status" className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex justify-center px-4 md:bottom-6">
        {note && (
          <div className="pointer-events-auto flex items-center gap-3 rounded-2xl border border-line bg-panel-2 px-4 py-2 text-sm text-ink shadow-xl" data-testid="toast">
            {note.text}
            {note.action && <button className="min-h-8 font-medium text-accent hover:underline" onClick={() => { note.action!.run(); closeToast(); }}>{note.action.label}</button>}
          </div>
        )}
      </div>
    </>
  );
}
