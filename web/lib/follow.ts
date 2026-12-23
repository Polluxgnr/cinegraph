import { getState, setSettings } from "./store";

/** Follow (1), avoid (-1) or forget (null) a person. Each change is dated, so devices merge person by person. */
export function setFollow(name: string, v: 1 | -1 | null): void {
  const { following, followAt } = getState().settings;
  const next = { ...(following ?? {}) };
  if (v == null) delete next[name];
  else next[name] = v;
  setSettings({ following: next, followAt: { ...(followAt ?? {}), [name]: Date.now() } });
}
