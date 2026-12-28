"use client";

import { useRouter } from "next/navigation";
import { useT } from "@/lib/i18n";

/** Installed on a phone, the app has no browser bar: pages opened from a card need their own way back. */
export default function BackLink() {
  const T = useT();
  const router = useRouter();
  return (
    <button onClick={() => (window.history.length > 1 ? router.back() : router.push("/"))} data-testid="back"
            className="relative z-10 -ml-2 inline-flex min-h-10 items-center rounded-lg px-2 text-sm text-ink/80 hover:text-ink">
      ← {T("Back")}
    </button>
  );
}
