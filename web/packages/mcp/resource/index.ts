const WELL_KNOWN = "/.well-known/oauth-protected-resource";

export type ProtectedResourceOptions = {
  /** The protected resource's identifier, e.g. `https://billing.example.com/mcp`. Tokens are bound to it. */
  readonly resource: string;
  /** Issuer URLs of the authorization servers that mint tokens for this resource. */
  readonly authorizationServers: readonly string[];
  readonly scopesSupported?: readonly string[];
  readonly resourceName?: string;
};

/** RFC 9728 protected-resource metadata body. */
export type ProtectedResourceMetadata = {
  readonly resource: string;
  readonly authorization_servers: readonly string[];
  readonly bearer_methods_supported: readonly string[];
  readonly scopes_supported?: readonly string[];
  readonly resource_name?: string;
};

export const protectedResourceMetadata = (opts: ProtectedResourceOptions): ProtectedResourceMetadata => ({
  resource: opts.resource,
  authorization_servers: opts.authorizationServers,
  // tokens only travel in the Authorization header; query and body tokens leak into logs
  bearer_methods_supported: ["header"],
  ...(opts.scopesSupported ? { scopes_supported: opts.scopesSupported } : {}),
  ...(opts.resourceName ? { resource_name: opts.resourceName } : {}),
});

/** The metadata as a cacheable JSON response, for `/.well-known/oauth-protected-resource[/<path>]`. */
export const protectedResourceResponse = (opts: ProtectedResourceOptions): Response =>
  Response.json(protectedResourceMetadata(opts), {
    headers: { "cache-control": "public, max-age=3600" },
  });

/**
 * Where RFC 9728 says a resource's metadata lives: the well-known segment goes
 * between the origin and the resource path, so `https://a.dev/mcp` maps to
 * `https://a.dev/.well-known/oauth-protected-resource/mcp`.
 */
export const resourceMetadataUrl = (resource: string): string => {
  const url = new URL(resource);
  const path = url.pathname === "/" ? "" : url.pathname.replace(/\/+$/, "");
  return `${url.origin}${WELL_KNOWN}${path}`;
};

/** Paths an app should serve the metadata at: the path-specific one, then the bare origin fallback. */
export const resourceMetadataPaths = (resource: string): readonly string[] => {
  const path = new URL(resourceMetadataUrl(resource)).pathname;
  return path === WELL_KNOWN ? [WELL_KNOWN] : [path, WELL_KNOWN];
};
