import { expect, test } from "bun:test";
import { createMcpHttpHandler, type McpHttpContext } from "../http/index.ts";
import {
  protectedResourceMetadata,
  protectedResourceResponse,
  resourceMetadataPaths,
  resourceMetadataUrl,
} from "../resource/index.ts";
import { defineTool, type Tool } from "../tools/index.ts";

type User = { readonly id: number; readonly admin: boolean };
type Ctx = McpHttpContext<User>;

const METADATA = "https://billing.test/.well-known/oauth-protected-resource/mcp";

const whoami = defineTool<Ctx>({
  name: "whoami",
  description: "Return the caller",
  annotations: { readOnlyHint: true },
  inputSchema: { type: "object", properties: {} },
  handler: async (_params, ctx) => ({ id: ctx.principal.id }),
});

const refund = defineTool<Ctx>({
  name: "refund",
  description: "Refund a charge",
  annotations: { destructiveHint: true },
  inputSchema: { type: "object", properties: { charge: { type: "string" } }, required: ["charge"] },
  handler: async (params) => {
    if (params.charge === "bad") throw new Error("charge not found");
    return `refunded ${params.charge}`;
  },
});

const tokens: Record<string, User> = {
  admin: { id: 1, admin: true },
  viewer: { id: 2, admin: false },
};

let toolCalls = 0;
const counted: Tool<Ctx> = {
  ...whoami,
  handler: async (p, c) => {
    toolCalls++;
    return whoami.handler(p, c);
  },
};

const handler = createMcpHttpHandler<User>({
  authorize: async (request) => {
    const token = request.headers.get("authorization")?.replace(/^Bearer /, "");
    return (token && tokens[token]) || null;
  },
  tools: (user) => (user.admin ? [counted, refund] : [counted]),
  resourceMetadataUrl: METADATA,
  allowedOrigins: ["https://inspector.test"],
  serverInfo: { name: "billing", version: "1.0.0" },
  instructions: "Billing tools",
  maxBodyBytes: 4096,
});

const post = (body: unknown, opts: { token?: string | null; headers?: Record<string, string> } = {}) => {
  const token = opts.token === undefined ? "admin" : opts.token;
  return handler(
    new Request("https://billing.test/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...opts.headers,
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
};

const rpc = (method: string, params?: unknown, id: number | string = 1) => ({ jsonrpc: "2.0", id, method, params });

test("missing token answers 401 with resource metadata and no error code", async () => {
  const res = await post(rpc("initialize"), { token: null });
  expect(res.status).toBe(401);
  expect(res.headers.get("www-authenticate")).toBe(`Bearer resource_metadata="${METADATA}"`);
});

test("rejected token answers 401 with invalid_token", async () => {
  const res = await post(rpc("tools/list"), { token: "nope" });
  expect(res.status).toBe(401);
  expect(res.headers.get("www-authenticate")).toBe(`Bearer resource_metadata="${METADATA}", error="invalid_token"`);
});

test("no tool runs before authorize succeeds", async () => {
  toolCalls = 0;
  const res = await post(rpc("tools/call", { name: "whoami", arguments: {} }), { token: "nope" });
  expect(res.status).toBe(401);
  expect(toolCalls).toBe(0);
});

test("metadata URL defaults to the RFC 9728 location for the request path", async () => {
  const bare = createMcpHttpHandler({ authorize: async () => null, tools: [] });
  const res = await bare(new Request("https://app.test/mcp", { method: "POST" }));
  expect(res.headers.get("www-authenticate")).toBe(
    'Bearer resource_metadata="https://app.test/.well-known/oauth-protected-resource/mcp"',
  );
});

test("authorize throwing is a 500, not a 401", async () => {
  const broken = createMcpHttpHandler({
    authorize: async () => {
      throw new Error("db down");
    },
    tools: [],
  });
  const res = await broken(new Request("https://app.test/mcp", { method: "POST" }));
  expect(res.status).toBe(500);
  expect(await res.text()).not.toContain("db down");
});

test("foreign Origin is refused with 403 before auth", async () => {
  const res = await post(rpc("ping"), { headers: { origin: "https://evil.test" } });
  expect(res.status).toBe(403);
  const ok = await post(rpc("ping"), { headers: { origin: "https://inspector.test" } });
  expect(ok.status).toBe(200);
});

test("GET answers 405", async () => {
  const res = await handler(new Request("https://billing.test/mcp", { headers: { authorization: "Bearer admin" } }));
  expect(res.status).toBe(405);
  expect(res.headers.get("allow")).toBe("POST");
});

test("initialize echoes each supported protocol version", async () => {
  for (const version of ["2025-03-26", "2025-06-18", "2025-11-25"]) {
    const res = await post(
      rpc("initialize", { protocolVersion: version, capabilities: {}, clientInfo: { name: "t" } }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json");
    const body = (await res.json()) as any;
    expect(body.result.protocolVersion).toBe(version);
    expect(body.result.serverInfo).toEqual({ name: "billing", version: "1.0.0" });
    expect(body.result.capabilities.tools).toBeDefined();
    expect(body.result.instructions).toBe("Billing tools");
  }
});

test("initialize offers the newest version when the client's is unknown", async () => {
  const body = (await (await post(rpc("initialize", { protocolVersion: "2099-01-01" }))).json()) as any;
  expect(body.result.protocolVersion).toBe("2025-11-25");
});

test("unsupported MCP-Protocol-Version header is a 400", async () => {
  const res = await post(rpc("ping"), { headers: { "mcp-protocol-version": "1999-01-01" } });
  expect(res.status).toBe(400);
  const ok = await post(rpc("ping"), { headers: { "mcp-protocol-version": "2025-06-18" } });
  expect(ok.status).toBe(200);
});

test("tools/list depends on the principal and keeps annotations", async () => {
  const admin = (await (await post(rpc("tools/list"))).json()) as any;
  expect(admin.result.tools.map((t: any) => t.name)).toEqual(["whoami", "refund"]);
  expect(admin.result.tools[0].annotations).toEqual({ readOnlyHint: true });
  expect(admin.result.tools[1].annotations).toEqual({ destructiveHint: true });
  expect(admin.result.tools[1].handler).toBeUndefined();

  const viewer = (await (await post(rpc("tools/list"), { token: "viewer" })).json()) as any;
  expect(viewer.result.tools.map((t: any) => t.name)).toEqual(["whoami"]);
});

test("tools/call passes the principal to the handler", async () => {
  const body = (await (
    await post(rpc("tools/call", { name: "whoami", arguments: {} }), { token: "viewer" })
  ).json()) as any;
  expect(body.id).toBe(1);
  expect(JSON.parse(body.result.content[0].text)).toEqual({ id: 2 });
  expect(body.result.isError).toBeUndefined();
});

test("tools/call returns string results as-is", async () => {
  const body = (await (await post(rpc("tools/call", { name: "refund", arguments: { charge: "ch_1" } }))).json()) as any;
  expect(body.result.content[0].text).toBe("refunded ch_1");
});

test("a throwing tool becomes isError with only its message", async () => {
  const body = (await (await post(rpc("tools/call", { name: "refund", arguments: { charge: "bad" } }))).json()) as any;
  expect(body.error).toBeUndefined();
  expect(body.result.isError).toBe(true);
  expect(body.result.content).toEqual([{ type: "text", text: "charge not found" }]);
});

test("tools the principal can't see can't be called", async () => {
  const body = (await (
    await post(rpc("tools/call", { name: "refund", arguments: { charge: "x" } }), { token: "viewer" })
  ).json()) as any;
  expect(body.error.code).toBe(-32602);
});

test("tools/call rejects non-object arguments", async () => {
  const body = (await (await post(rpc("tools/call", { name: "whoami", arguments: [1] }))).json()) as any;
  expect(body.error.code).toBe(-32602);
});

test("notifications and client responses get 202 with no body", async () => {
  const note = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
  expect(note.status).toBe(202);
  expect(await note.text()).toBe("");
  const reply = await post({ jsonrpc: "2.0", id: 9, result: {} });
  expect(reply.status).toBe(202);
});

test("ping and unknown methods", async () => {
  const ping = (await (await post(rpc("ping", undefined, "p"))).json()) as any;
  expect(ping).toEqual({ jsonrpc: "2.0", id: "p", result: {} });
  const unknown = (await (await post(rpc("resources/list"))).json()) as any;
  expect(unknown.error.code).toBe(-32601);
});

test("body over the cap is a 413, by header or by stream", async () => {
  const big = JSON.stringify(rpc("tools/call", { name: "whoami", arguments: { pad: "x".repeat(5000) } }));
  expect((await post(big)).status).toBe(413);

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(big));
      controller.close();
    },
  });
  const res = await handler(
    new Request("https://billing.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer admin" },
      body: stream,
    }),
  );
  expect(res.status).toBe(413);
});

test("wrong content type, bad JSON and batches are rejected", async () => {
  expect((await post(rpc("ping"), { headers: { "content-type": "text/plain" } })).status).toBe(415);
  const parse = await post("{nope");
  expect(parse.status).toBe(400);
  expect(((await parse.json()) as any).error.code).toBe(-32700);
  expect((await post([rpc("ping")])).status).toBe(400);
  expect((await post({ jsonrpc: "1.0", id: 1, method: "ping" })).status).toBe(400);
});

test("stdio-style tools run unchanged over HTTP", async () => {
  const plain = defineTool({
    name: "plain",
    description: "No principal needed",
    inputSchema: { type: "object", properties: {} },
    handler: async (_p, ctx) => ({ logs: Array.isArray(ctx.logBuffer) }),
  });
  const h = createMcpHttpHandler({ authorize: async () => ({}), tools: [plain] });
  const res = await h(
    new Request("https://a.test/mcp", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(rpc("tools/call", { name: "plain" })),
    }),
  );
  expect(JSON.parse(((await res.json()) as any).result.content[0].text)).toEqual({ logs: true });
});

test("protected resource metadata follows RFC 9728", async () => {
  const opts = {
    resource: "https://billing.test/mcp",
    authorizationServers: ["https://billing.test"],
    scopesSupported: ["billing"],
    resourceName: "Billing",
  };
  expect(protectedResourceMetadata(opts)).toEqual({
    resource: "https://billing.test/mcp",
    authorization_servers: ["https://billing.test"],
    bearer_methods_supported: ["header"],
    scopes_supported: ["billing"],
    resource_name: "Billing",
  });
  const res = protectedResourceResponse(opts);
  expect(res.headers.get("content-type")).toContain("application/json");
  expect(((await res.json()) as any).resource).toBe("https://billing.test/mcp");
  expect(resourceMetadataUrl("https://billing.test/mcp")).toBe(METADATA);
  expect(resourceMetadataUrl("https://billing.test/")).toBe(
    "https://billing.test/.well-known/oauth-protected-resource",
  );
  expect(resourceMetadataPaths("https://billing.test/mcp")).toEqual([
    "/.well-known/oauth-protected-resource/mcp",
    "/.well-known/oauth-protected-resource",
  ]);
});
