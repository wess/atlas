import { from } from "../../db/query.ts";
import type { Conn, Route } from "../../server/index.ts";
import { json, parseJson, post } from "../../server/index.ts";
import { formatScope, includesScopes, parseScope, shortId } from "../helpers";
import { ctxOf, logAudit, type OAuthConfig, resolveTables } from "../types.ts";

const GRANTS = ["authorization_code", "refresh_token"];
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const MAX_REDIRECTS = 10;
const MAX_NAME = 100;

const fail = (c: Conn, error: string, description: string) => json(c, 400, { error, error_description: description });

/**
 * Whether a redirect URI may be registered without an admin: https anywhere,
 * plain http only on a loopback host (RFC 8252 native apps), never a
 * fragment, credentials, or a custom scheme a hostile app could also claim.
 */
export const isRegistrableRedirect = (uri: unknown): uri is string => {
  if (typeof uri !== "string" || uri.length === 0 || uri.length > 2048 || uri.includes("#")) return false;
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.username || url.password || !url.hostname) return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && LOOPBACK.has(url.hostname);
};

const stringList = (value: unknown, fallback: readonly string[]): readonly string[] | null => {
  if (value === undefined) return fallback;
  if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) return null;
  return value as string[];
};

// control characters would let a client name smuggle layout into the consent screen
const cleanName = (value: unknown, fallback: string): string => {
  const raw = typeof value === "string" ? value.replace(/[\p{Cc}\p{Cf}]/gu, "").trim() : "";
  return (raw || fallback).slice(0, MAX_NAME);
};

/**
 * RFC 7591 dynamic client registration at `POST {basePath}/register`. Mounts
 * nothing unless `cfg.registration.enabled`. Every registered client is
 * public: no secret, PKCE required, authorization_code + refresh_token only.
 */
export const oauthRegistrationRoutes = (cfg: OAuthConfig, basePath = "/oauth"): readonly Route[] => {
  const reg = cfg.registration;
  if (!reg?.enabled) return [];
  const tables = resolveTables(cfg);
  const ctx = ctxOf(cfg);
  const allowedScopes = reg.scopes ?? cfg.scopes;

  return [
    post(`${basePath}/register`, async (conn) => {
      const respond = (c: Conn) => {
        c.respHeaders.set("cache-control", "no-store");
        return c;
      };
      if (reg.rateLimit && !(await reg.rateLimit(conn.request))) {
        return respond(json(conn, 429, { error: "slow_down", error_description: "Too many registrations" }));
      }
      const c = await parseJson(conn);
      const body = c.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return respond(fail(c, "invalid_client_metadata", "Body must be a JSON object"));
      }
      const meta = body as Record<string, unknown>;

      const redirects = stringList(meta.redirect_uris, []);
      if (!redirects || redirects.length === 0 || redirects.length > MAX_REDIRECTS) {
        return respond(fail(c, "invalid_redirect_uri", `redirect_uris must list 1 to ${MAX_REDIRECTS} URIs`));
      }
      for (const uri of redirects) {
        if (!isRegistrableRedirect(uri) || (reg.allowRedirect && !reg.allowRedirect(uri))) {
          return respond(fail(c, "invalid_redirect_uri", `redirect_uri not allowed: ${uri}`));
        }
      }

      const authMethod = meta.token_endpoint_auth_method ?? "none";
      if (authMethod !== "none") {
        return respond(
          fail(c, "invalid_client_metadata", "Only public clients (token_endpoint_auth_method none) can register"),
        );
      }
      const grants = stringList(meta.grant_types, GRANTS);
      if (!grants?.includes("authorization_code") || !includesScopes(GRANTS, grants)) {
        return respond(
          fail(c, "invalid_client_metadata", "grant_types must be authorization_code, optionally with refresh_token"),
        );
      }
      const responses = stringList(meta.response_types, ["code"]);
      if (!responses || responses.length === 0 || responses.some((r) => r !== "code")) {
        return respond(fail(c, "invalid_client_metadata", 'response_types must be ["code"]'));
      }
      if (meta.scope !== undefined && typeof meta.scope !== "string") {
        return respond(fail(c, "invalid_client_metadata", "scope must be a space-separated string"));
      }
      const requested = parseScope(meta.scope as string | undefined);
      const scopes = requested.length === 0 ? allowedScopes : requested;
      if (!includesScopes(allowedScopes, scopes)) {
        return respond(fail(c, "invalid_client_metadata", `scope must be a subset of: ${formatScope(allowedScopes)}`));
      }

      const clientId = shortId();
      const name = cleanName(meta.client_name, new URL(redirects[0]!).hostname);
      await cfg.db.execute(
        from(tables.clients).insert({
          client_id: clientId,
          client_secret_hash: null,
          name,
          description: null,
          // an unvetted logo on the consent screen is a phishing aid, so logo_uri is not stored
          icon_url: null,
          redirect_uris: JSON.stringify(redirects),
          allowed_scopes: JSON.stringify(scopes),
          is_official: false,
          created_by: null,
        }),
      );

      const requestCtx = ctx(c.request);
      logAudit(cfg, {
        userId: null,
        event: "oauth.client_registered",
        metadata: { client_id: clientId, name, redirect_uris: redirects, scopes },
        ip: requestCtx.ip ?? null,
        userAgent: requestCtx.userAgent ?? null,
      });

      return respond(
        json(c, 201, {
          client_id: clientId,
          client_id_issued_at: Math.floor(Date.now() / 1000),
          client_name: name,
          redirect_uris: redirects,
          grant_types: grants,
          response_types: ["code"],
          token_endpoint_auth_method: "none",
          scope: formatScope(scopes),
        }),
      );
    }),
  ];
};
