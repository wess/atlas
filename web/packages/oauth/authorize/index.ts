import { from } from "../../db/query.ts";
import type { Route } from "../../server/index.ts";
import { get, json, parseJson, pipeline, post } from "../../server/index.ts";
import { findClient } from "../clients";
import {
  AUTH_CODE_TTL_SECONDS,
  formatScope,
  includesScopes,
  isAllowedRedirect,
  parseScope,
  randomId,
} from "../helpers";
import { matchResource } from "../resource";
import { authIdOf, type ClientRow, ctxOf, logAudit, type OAuthConfig, resolveTables } from "../types.ts";

type AuthorizeParams = {
  response_type?: string;
  client_id?: string;
  redirect_uri?: string;
  scope?: string;
  state?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  /** OIDC: opaque value the RP wants echoed back inside id_token. */
  nonce?: string;
  /** RFC 8707 target the token is meant for; checked against `cfg.resources`. */
  resource?: string;
};

type ValidationResult =
  | {
      ok: true;
      client: ClientRow;
      redirect_uri: string;
      scopes: string[];
      state?: string;
      code_challenge: string;
      nonce?: string;
      resource?: string;
    }
  | { ok: false; status: number; error: string; description?: string };

const validateAuthorize = async (
  cfg: OAuthConfig,
  table: string,
  params: AuthorizeParams,
): Promise<ValidationResult> => {
  if (params.response_type !== "code") {
    return {
      ok: false,
      status: 400,
      error: "unsupported_response_type",
      description: "Only response_type=code is supported",
    };
  }
  if (!params.client_id) {
    return { ok: false, status: 400, error: "invalid_request", description: "client_id is required" };
  }
  const client = await findClient(cfg.db, table, params.client_id);
  if (!client || client.revoked_at) {
    return { ok: false, status: 400, error: "invalid_client", description: "Unknown or revoked client" };
  }
  if (!params.redirect_uri) {
    return { ok: false, status: 400, error: "invalid_request", description: "redirect_uri is required" };
  }
  const allowedRedirects = JSON.parse(client.redirect_uris) as string[];
  if (!isAllowedRedirect(params.redirect_uri, allowedRedirects)) {
    return {
      ok: false,
      status: 400,
      error: "invalid_request",
      description: "redirect_uri does not match a registered URI for this client",
    };
  }
  if (params.code_challenge_method && params.code_challenge_method !== "S256") {
    return {
      ok: false,
      status: 400,
      error: "invalid_request",
      description: "Only code_challenge_method=S256 is supported",
    };
  }
  if (!params.code_challenge) {
    return {
      ok: false,
      status: 400,
      error: "invalid_request",
      description: "code_challenge is required (PKCE is mandatory)",
    };
  }
  const target = matchResource(cfg, params.resource);
  if (!target.ok) return { ok: false, status: 400, error: "invalid_target", description: target.description };
  const allowedScopes = JSON.parse(client.allowed_scopes) as string[];
  const requestedScopes = parseScope(params.scope); // empty list = grant all allowed
  const finalScopes = requestedScopes.length === 0 ? allowedScopes : [...requestedScopes];
  if (!includesScopes(allowedScopes, finalScopes)) {
    return {
      ok: false,
      status: 400,
      error: "invalid_scope",
      description: `Requested scopes must be a subset of: ${allowedScopes.join(" ")}`,
    };
  }
  return {
    ok: true,
    client,
    redirect_uri: params.redirect_uri,
    scopes: finalScopes,
    state: params.state,
    code_challenge: params.code_challenge,
    nonce: params.nonce,
    resource: target.resource,
  };
};

const buildErrorRedirect = (redirectUri: string, error: string, description?: string, state?: string): string => {
  const url = new URL(redirectUri);
  url.searchParams.set("error", error);
  if (description) url.searchParams.set("error_description", description);
  if (state) url.searchParams.set("state", state);
  return url.toString();
};

const buildSuccessRedirect = (redirectUri: string, code: string, state?: string): string => {
  const url = new URL(redirectUri);
  url.searchParams.set("code", code);
  if (state) url.searchParams.set("state", state);
  return url.toString();
};

/**
 * `/oauth/authorize/info`, `/approve`, `/deny` — the SPA-driven consent dance.
 * The library does not render HTML; your frontend calls these endpoints to
 * paint the consent screen, then POSTs approve/deny. PKCE is mandatory.
 */
export const oauthAuthorizeRoutes = (cfg: OAuthConfig, basePath = "/oauth"): readonly Route[] => {
  const tables = resolveTables(cfg);
  const authId = authIdOf(cfg);
  const ctx = ctxOf(cfg);
  const guard = pipeline(cfg.requireUser);
  const authed = pipeline(cfg.requireUser, parseJson);

  return [
    get(
      `${basePath}/authorize/info`,
      guard(async (c) => {
        const url = new URL(c.request.url);
        const params: AuthorizeParams = {
          response_type: url.searchParams.get("response_type") ?? undefined,
          client_id: url.searchParams.get("client_id") ?? undefined,
          redirect_uri: url.searchParams.get("redirect_uri") ?? undefined,
          scope: url.searchParams.get("scope") ?? undefined,
          state: url.searchParams.get("state") ?? undefined,
          code_challenge: url.searchParams.get("code_challenge") ?? undefined,
          code_challenge_method: url.searchParams.get("code_challenge_method") ?? "S256",
          nonce: url.searchParams.get("nonce") ?? undefined,
          resource: url.searchParams.get("resource") ?? undefined,
        };
        const v = await validateAuthorize(cfg, tables.clients, params);
        if (!v.ok) return json(c, v.status, { error: v.error, error_description: v.description });
        return json(c, 200, {
          client: {
            client_id: v.client.client_id,
            name: v.client.name,
            description: v.client.description,
            icon_url: v.client.icon_url,
            is_official: v.client.is_official,
          },
          scopes: v.scopes,
          redirect_uri: v.redirect_uri,
          state: v.state ?? null,
          resource: v.resource ?? null,
        });
      }),
    ),

    post(
      `${basePath}/authorize/approve`,
      authed(async (c) => {
        const userId = authId(c);
        const body = c.body as AuthorizeParams;
        const v = await validateAuthorize(cfg, tables.clients, body);
        if (!v.ok) return json(c, v.status, { error: v.error, error_description: v.description });

        const code = randomId(32);
        const expiresAt = new Date(Date.now() + AUTH_CODE_TTL_SECONDS * 1000).toISOString();

        const authTime = Math.floor(Date.now() / 1000);
        await cfg.db.execute(
          from(tables.authorizationCodes).insert({
            code,
            client_id: v.client.client_id,
            user_id: userId,
            redirect_uri: v.redirect_uri,
            code_challenge: v.code_challenge,
            code_challenge_method: "S256",
            scope: formatScope(v.scopes),
            expires_at: expiresAt,
            nonce: v.nonce ?? null,
            auth_time: authTime,
          }),
        );

        const requestCtx = ctx(c.request);
        logAudit(cfg, {
          userId,
          event: "oauth.authorize",
          metadata: { client_id: v.client.client_id, scopes: v.scopes },
          ip: requestCtx.ip ?? null,
          userAgent: requestCtx.userAgent ?? null,
        });

        return json(c, 200, {
          redirect_url: buildSuccessRedirect(v.redirect_uri, code, v.state),
        });
      }),
    ),

    post(
      `${basePath}/authorize/deny`,
      authed(async (c) => {
        const body = c.body as AuthorizeParams;
        const v = await validateAuthorize(cfg, tables.clients, body);
        if (!v.ok) return json(c, v.status, { error: v.error, error_description: v.description });
        const requestCtx = ctx(c.request);
        logAudit(cfg, {
          userId: authId(c),
          event: "oauth.deny",
          metadata: { client_id: v.client.client_id },
          ip: requestCtx.ip ?? null,
          userAgent: requestCtx.userAgent ?? null,
        });
        return json(c, 200, {
          redirect_url: buildErrorRedirect(
            v.redirect_uri,
            "access_denied",
            "User denied the authorization request",
            v.state,
          ),
        });
      }),
    ),
  ];
};
