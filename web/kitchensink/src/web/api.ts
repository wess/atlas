import { navigate } from "@wess/atlas/ui/headless";
import { getSession, setSession } from "./session.ts";

export type ApiFailure = Error & { status: number; body: unknown };

const failure = (status: number, body: unknown): ApiFailure => {
  const message =
    body && typeof body === "object" && "error" in body ? String((body as { error: unknown }).error) : `Request failed (${status})`;
  return Object.assign(new Error(message), { status, body });
};

export const authHeaders = (): Record<string, string> => {
  const session = getSession();
  return session ? { authorization: `Bearer ${session.token}` } : {};
};

const signedOut = () => {
  setSession(null);
  const here = `${window.location.pathname}${window.location.search}`;
  navigate(`/login?next=${encodeURIComponent(here)}`, { replace: true });
};

type Options = { method?: string; body?: unknown; signal?: AbortSignal; headers?: Record<string, string> };

// JSON in, JSON out, bearer token attached. Throws ApiFailure with the server's error message.
export const api = async <T>(path: string, options: Options = {}): Promise<T> => {
  const isForm = options.body instanceof FormData;
  const res = await fetch(path, {
    method: options.method ?? (options.body === undefined ? "GET" : "POST"),
    headers: {
      ...(options.body === undefined || isForm ? {} : { "content-type": "application/json" }),
      ...authHeaders(),
      ...options.headers,
    },
    body: options.body === undefined ? undefined : isForm ? (options.body as FormData) : JSON.stringify(options.body),
    signal: options.signal,
  });
  const type = res.headers.get("content-type") ?? "";
  const body = type.includes("json") ? await res.json().catch(() => null) : await res.text();
  if (res.status === 401 && getSession()) signedOut();
  if (!res.ok) throw failure(res.status, body);
  return body as T;
};
