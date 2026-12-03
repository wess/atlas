import * as jwt from "../../auth/token/index.ts";

export type AccessTokenClaims = jwt.TokenPayload & {
  readonly client_id: string;
  readonly scope: string;
  readonly jti?: string;
  readonly aud?: string | readonly string[];
};

export type VerifyAccessTokenOptions = {
  /** The `cfg.secret` the authorization server signs with. */
  readonly secret: string;
  /**
   * Required audience, usually this resource server's URL from
   * `cfg.resources`. A token with no `aud`, or a different one, is refused.
   * Omit only when the server issues tokens for a single API.
   */
  readonly audience?: string | readonly string[];
  /** Every scope listed must be granted. */
  readonly scopes?: readonly string[];
};

const bearerOf = (request: Request): string | null => {
  const header = request.headers.get("authorization");
  const match = header ? /^Bearer\s+(.+)$/i.exec(header.trim()) : null;
  return match ? match[1]!.trim() : null;
};

const listOf = (value: unknown): readonly string[] =>
  typeof value === "string" ? [value] : Array.isArray(value) ? value.filter((v) => typeof v === "string") : [];

/**
 * Verify an access token this authorization server issued, for a resource
 * server in the same process. Takes the raw token or the request carrying it
 * as a bearer. Resolves the claims, or null for anything that is not a live
 * access token for this audience and scope; it never throws, so the reason
 * can't leak into a response.
 */
export const verifyAccessToken = async (
  input: string | Request,
  opts: VerifyAccessTokenOptions,
): Promise<AccessTokenClaims | null> => {
  const token = typeof input === "string" ? input.trim() : bearerOf(input);
  if (!token) return null;
  try {
    const claims = await jwt.verify(token, opts.secret);
    // a session or reset token signed with the same secret is not an access token
    if (!jwt.isAccessToken(jwt.headerOf(token), claims)) return null;
    if (typeof claims.client_id !== "string" || typeof claims.scope !== "string") return null;
    if (opts.audience !== undefined) {
      const wanted = listOf(opts.audience);
      if (!listOf(claims.aud).some((aud) => wanted.includes(aud))) return null;
    }
    if (opts.scopes?.length) {
      const granted = claims.scope.split(/\s+/);
      if (!opts.scopes.every((s) => granted.includes(s))) return null;
    }
    return claims as AccessTokenClaims;
  } catch {
    return null;
  }
};
