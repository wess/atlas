import { type AtlasMcpContext, createContext } from "../context/index.ts";
import { resourceMetadataUrl } from "../resource/index.ts";
import type { Tool } from "../tools/index.ts";
import { readBody } from "./body.ts";
import { dispatch, type JsonRpcRequest, rpcError, type ServerInfo } from "./rpc.ts";
import { isSupportedVersion } from "./versions.ts";

export type { ServerInfo } from "./rpc.ts";
export {
  isSupportedVersion,
  LATEST_PROTOCOL_VERSION,
  negotiateVersion,
  PROTOCOL_VERSIONS,
  type ProtocolVersion,
} from "./versions.ts";

/** What an HTTP tool handler receives: the app context plus who is calling and the request they sent. */
export type McpHttpContext<P, C = AtlasMcpContext> = C & {
  readonly principal: P;
  readonly request: Request;
};

export type McpHttpTools<P, C> =
  | readonly Tool<McpHttpContext<P, C>>[]
  | ((
      principal: P,
      request: Request,
    ) => readonly Tool<McpHttpContext<P, C>>[] | Promise<readonly Tool<McpHttpContext<P, C>>[]>);

export type McpHttpOptions<P, C = AtlasMcpContext> = {
  /** A fixed list, or a function of the principal so each caller sees only what it may use. */
  readonly tools: McpHttpTools<P, C>;
  /** Base context merged into every handler's ctx. Default: `createContext()`. */
  readonly ctx?: C;
  /**
   * Resolve the caller from the request, usually by verifying its bearer
   * token. Return null to answer 401. Nothing else runs until this resolves
   * to a principal.
   */
  readonly authorize: (request: Request) => Promise<P | null>;
  /**
   * Absolute URL of this server's RFC 9728 metadata, sent in
   * `WWW-Authenticate`. Default: derived from the request URL, which trusts
   * the Host header; set it in production.
   */
  readonly resourceMetadataUrl?: string;
  /** Origins allowed to call from a browser. A request with any other Origin header gets 403. Default: none. */
  readonly allowedOrigins?: readonly string[];
  readonly serverInfo?: ServerInfo;
  readonly instructions?: string;
  /** Request body cap in bytes. Default 1 MiB. */
  readonly maxBodyBytes?: number;
};

const DEFAULT_MAX_BODY = 1024 * 1024;

const jsonResponse = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });

const rpcFailure = (status: number, code: number, message: string): Response =>
  jsonResponse(rpcError(null, code, message), status);

const bearerOf = (request: Request): string | null => {
  const header = request.headers.get("authorization");
  const match = header ? /^Bearer\s+(.+)$/i.exec(header.trim()) : null;
  return match ? match[1]!.trim() : null;
};

const challenge = (request: Request, metadataUrl: string): Response => {
  const parts = [`resource_metadata="${metadataUrl}"`];
  // a presented-but-rejected token tells the client to refresh or re-authorize rather than start over
  if (bearerOf(request)) parts.push('error="invalid_token"');
  return jsonResponse(rpcError(null, -32001, "Unauthorized"), 401, {
    "www-authenticate": `Bearer ${parts.join(", ")}`,
  });
};

const originAllowed = (origin: string | null, allowed: readonly string[]): boolean => {
  if (origin === null) return true;
  return allowed.some((entry) => entry === origin);
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

const isId = (value: unknown): value is string | number =>
  typeof value === "string" || (typeof value === "number" && Number.isFinite(value));

/**
 * MCP Streamable HTTP endpoint as a fetch handler, stateless: every POST is
 * authorized on its own and no `Mcp-Session-Id` is issued. Requests answer
 * with one JSON body; notifications and client responses get 202. There is
 * no server-initiated stream, so GET answers 405.
 */
export const createMcpHttpHandler = <P, C extends object = AtlasMcpContext>(
  opts: McpHttpOptions<P, C>,
): ((request: Request) => Promise<Response>) => {
  const base = (opts.ctx ?? createContext()) as C;
  const allowed = (opts.allowedOrigins ?? []).map((origin) => origin.replace(/\/+$/, ""));
  const maxBody = opts.maxBodyBytes ?? DEFAULT_MAX_BODY;
  const serverInfo = opts.serverInfo ?? { name: "atlas-mcp", version: "0.0.1" };

  return async (request) => {
    // dns rebinding: a page on another origin must not drive a server it reached through a rebound name
    if (!originAllowed(request.headers.get("origin"), allowed)) {
      return rpcFailure(403, -32000, "Origin not allowed");
    }
    if (request.method !== "POST") {
      return new Response(null, { status: 405, headers: { allow: "POST" } });
    }

    let principal: P | null;
    try {
      principal = await opts.authorize(request);
    } catch {
      return rpcFailure(500, -32603, "Authorization failed");
    }
    if (principal === null || principal === undefined) {
      const url = new URL(request.url);
      return challenge(request, opts.resourceMetadataUrl ?? resourceMetadataUrl(`${url.origin}${url.pathname}`));
    }

    const version = request.headers.get("mcp-protocol-version");
    if (version !== null && !isSupportedVersion(version)) {
      return rpcFailure(400, -32600, `Unsupported MCP-Protocol-Version: ${version}`);
    }
    const contentType = (request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (contentType !== "application/json") {
      return rpcFailure(415, -32600, "Content-Type must be application/json");
    }

    const body = await readBody(request, maxBody);
    if (!body.ok) return rpcFailure(413, -32600, "Request body too large");

    let message: unknown;
    try {
      message = JSON.parse(body.text);
    } catch {
      return rpcFailure(400, -32700, "Parse error");
    }
    if (Array.isArray(message)) return rpcFailure(400, -32600, "Batched messages are not supported");
    if (!isObject(message) || message.jsonrpc !== "2.0") return rpcFailure(400, -32600, "Invalid Request");

    const hasMethod = typeof message.method === "string";
    // notifications and replies to server requests need no answer
    if (hasMethod && message.id === undefined) return new Response(null, { status: 202 });
    if (!hasMethod && isId(message.id) && ("result" in message || "error" in message)) {
      return new Response(null, { status: 202 });
    }
    if (!hasMethod || !isId(message.id)) return rpcFailure(400, -32600, "Invalid Request");

    const ctx = { ...base, principal, request } as McpHttpContext<P, C>;
    let tools: Promise<readonly Tool<McpHttpContext<P, C>>[]> | undefined;
    const resolveTools = () => {
      tools ??= Promise.resolve(typeof opts.tools === "function" ? opts.tools(principal, request) : opts.tools);
      return tools;
    };

    try {
      const response = await dispatch(
        { tools: resolveTools, ctx, serverInfo, instructions: opts.instructions },
        message as JsonRpcRequest,
      );
      return jsonResponse(response);
    } catch {
      return jsonResponse(rpcError(message.id, -32603, "Internal error"));
    }
  };
};
