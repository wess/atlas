import { useSyncExternalStore } from "react";

export type SessionUser = { id: number; email: string; name: string; role: string };
export type Session = { token: string; user: SessionUser };

const KEY = "kitchensink.session";
const listeners = new Set<() => void>();

const read = (): Session | null => {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
};

// cached so useSyncExternalStore sees a stable object between changes
let current = read();

export const setSession = (next: Session | null) => {
  current = next;
  try {
    if (next) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
  } catch {}
  for (const listener of listeners) listener();
};

export const getSession = () => current;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  // another tab signing in or out
  const onStorage = (event: StorageEvent) => {
    if (event.key !== KEY) return;
    current = read();
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
};

export const useSession = () => useSyncExternalStore(subscribe, getSession, () => null);
