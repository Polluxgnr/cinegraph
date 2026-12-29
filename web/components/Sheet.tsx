"use client";

import { useEffect, useRef } from "react";

/**
 * Anything that opens over the page. The browser's own dialog does the work: the rest of the page can't be reached
 * meanwhile, Escape closes it, and the focus goes back to the button that opened it.
 * "bottom" slides from the foot of a phone, "center" is a card, "wide" is for a video, "full" covers the screen.
 */
export default function Sheet({ label, onClose, place = "center", className = "", children }: {
  label: string; onClose: () => void; place?: "center" | "bottom" | "full" | "wide"; className?: string; children: React.ReactNode;
}) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = box.current;
    if (d && !d.open) d.showModal();
    return () => d?.close();
  }, []);
  return (
    <dialog ref={box} aria-label={label} className={`sheet sheet-${place}`}
            onCancel={(ev) => { ev.preventDefault(); onClose(); }}
            onPointerDown={(ev) => ev.stopPropagation()}
            onClick={(ev) => { ev.stopPropagation(); if (ev.target === ev.currentTarget) onClose(); }}>
      <div className={className}>{children}</div>
    </dialog>
  );
}
