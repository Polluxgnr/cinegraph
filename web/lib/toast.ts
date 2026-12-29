"use client";
/** A short word at the foot of the screen, with a way back when something can be undone. Shown by components/AppShell.tsx. */
import { useSyncExternalStore } from "react";

export interface Toast { text: string; action?: { label: string; run: () => void } }

let current: Toast | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
function set(t: Toast | null) {
  current = t;
  listeners.forEach((l) => l());
}

export function toast(text: string, action?: Toast["action"]) {
  clearTimeout(timer);
  set({ text, action });
  timer = setTimeout(() => set(null), action ? 7000 : 3000);
}
export function closeToast() {
  clearTimeout(timer);
  set(null);
}
export const useToast = (): Toast | null =>
  useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => current, () => null);
