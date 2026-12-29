"use client";

import { useEffect, useRef, useState } from "react";
import { type Clip, clipBookmark, readClip, useAgora } from "@/lib/agora";
import { asset } from "@/lib/data";
import { useT } from "@/lib/i18n";

/** Instagram, TikTok or a private group: only you can read them. You copy the post, Agora searches it with the rest. */
export default function SendToAgora() {
  const T = useT();
  const { base, up } = useAgora();
  const [clip, setClip] = useState<Clip>({ url: "", title: "", text: "" });
  const [state, setState] = useState<{ ok?: string; bad?: string }>({});
  const box = useRef<HTMLElement>(null);
  const mark = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    // React refuses to write a javascript: link itself; this one is ours and runs on the page you use it on
    mark.current?.setAttribute("href", clipBookmark(`${window.location.origin}${asset("/ask/")}`));
    const take = () => {
      const c = readClip(window.location.hash);
      if (!c) return;
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      setClip(c);
      setState({});
      box.current?.scrollIntoView({ block: "center" });
    };
    take();
    window.addEventListener("hashchange", take);
    return () => window.removeEventListener("hashchange", take);
  }, []);

  const send = async () => {
    setState({});
    try {
      const r = await fetch(`${base}/api/clips`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(clip) });
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `Agora: ${r.status}`);
      setClip({ url: "", title: "", text: "" });
      setState({ ok: T("Kept on your PC. Your next questions will search it.") });
    } catch (e) {
      setState({ bad: e instanceof TypeError ? T("Agora doesn't answer. Your text is still here: try again when your PC is on.") : (e as Error).message });
    }
  };

  const field = "w-full rounded-xl border border-line bg-panel px-3 py-2 text-sm outline-none focus:border-accent";
  return (
    <section ref={box} className="card space-y-3 p-4" data-testid="send-to-agora">
      <h2 className="font-display text-2xl">{T("Send a post to Agora")}</h2>
      <p className="max-w-2xl text-sm text-muted">{T("Instagram, TikTok and private groups let no program read them. Copy the posts worth keeping: they stay on your PC, and Agora searches them with the rest.")}</p>
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <input required type="url" pattern="https?://.+" value={clip.url} onChange={(e) => setClip({ ...clip, url: e.target.value })} placeholder="https://" aria-label={T("Link to the post")} className={field} />
        <textarea required rows={4} value={clip.text} onChange={(e) => setClip({ ...clip, text: e.target.value })} placeholder={T("Its text and the comments worth keeping")} aria-label={T("Its text and the comments worth keeping")} className={field} />
        <div className="flex flex-wrap items-center gap-3">
          <button className="btn px-3 py-1.5 text-sm" disabled={!up}>{T("Send to Agora")}</button>
          <p className={`text-xs ${state.bad ? "text-nope" : "text-muted"}`} role="status">{state.bad ?? state.ok}</p>
        </div>
      </form>
      <p className="hidden text-xs text-muted md:block">
        {T("On a computer, drag this button to your bookmarks bar, then click it on any post to fill this form:")}{" "}
        <a ref={mark} className="chip ml-1 text-xs" draggable onClick={(e) => e.preventDefault()}>{T("Send to Agora")}</a>
      </p>
    </section>
  );
}
