"use client";

import Link from "next/link";
import { useT } from "@/lib/i18n";

/** A link to something the catalogue no longer has, or never had. */
export default function NotFound() {
  const T = useT();
  return (
    <div className="card space-y-3 p-6 text-center">
      <p className="font-display text-2xl">{T("Not found in the catalogue.")}</p>
      <p className="text-sm text-muted">{T("The link may be old, or the title may go by another name.")}</p>
      <Link href="/discover/" className="btn text-sm">{T("Search for it")}</Link>
    </div>
  );
}
