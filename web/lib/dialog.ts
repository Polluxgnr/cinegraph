"use client";
/** Questions the app asks in its own words and colours, in place of the browser's prompt() and confirm() boxes. */
import { useSyncExternalStore } from "react";

export interface Question {
  title: string;
  text?: string;
  yes: string;
  no?: string;
  danger?: boolean;
  /** asks for a text, with this one to start from */
  value?: string;
  placeholder?: string;
}
type Asked = Question & { answer: (v: string | null) => void };

let current: Asked | null = null;
const listeners = new Set<() => void>();
function set(q: Asked | null) {
  current = q;
  listeners.forEach((l) => l());
}

function open(q: Question): Promise<string | null> {
  current?.answer(null);
  return new Promise((res) => set({ ...q, answer: (v) => { set(null); res(v); } }));
}

export const askYes = async (q: Question): Promise<boolean> => (await open(q)) !== null;
/** The text typed, or null when it was cancelled or left empty. */
export const askText = async (q: Question & { value: string }): Promise<string | null> => (await open(q))?.trim() || null;

export function useQuestion(): Asked | null {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => current, () => null);
}
