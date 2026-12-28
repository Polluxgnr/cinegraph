"use client";

import { useT } from "@/lib/i18n";

/** In place of what is loading: a quiet block, or what went wrong and a way to try again. */
export default function Waiting({ load, className = "card h-96" }: { load: { error: string | null; retry: () => void }; className?: string }) {
  const T = useT();
  if (!load.error) return <div className={`${className} animate-pulse`} aria-busy="true" />;
  return (
    <div role="alert" className="card flex flex-wrap items-center gap-3 p-4 text-sm" data-testid="load-error">
      <p className="min-w-48 flex-1">{T("This page couldn't load. Check your connection, then try again.")}</p>
      <button className="btn text-sm" onClick={load.retry}>{T("Try again")}</button>
    </div>
  );
}
