import type { OAuthConfig } from "../types.ts";

export type ResourceMatch =
  | { readonly ok: true; readonly resource?: string }
  | { readonly ok: false; readonly description: string };

const trimSlash = (value: string): string => value.replace(/\/+$/, "");

/**
 * Check an RFC 8707 `resource` parameter against `cfg.resources`. Returns the
 * configured spelling so the token audience is stable whether or not the
 * client added a trailing slash. Without `cfg.resources` the parameter is
 * ignored, which keeps servers that predate it working unchanged.
 */
export const matchResource = (cfg: Pick<OAuthConfig, "resources">, raw: unknown): ResourceMatch => {
  if (raw === undefined || raw === null || raw === "") return { ok: true };
  if (!cfg.resources) return { ok: true };
  if (typeof raw !== "string") return { ok: false, description: "resource must be a single absolute URI" };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, description: "resource must be an absolute URI" };
  }
  if (url.hash || raw.includes("#")) return { ok: false, description: "resource must not contain a fragment" };
  const found = cfg.resources.find((r) => trimSlash(r) === trimSlash(raw));
  return found ? { ok: true, resource: found } : { ok: false, description: "Unknown resource" };
};
