# @wess/atlas/mcp

MCP (Model Context Protocol) server exposing Atlas app internals as tools for AI/LLM debugging.

## Architecture

JSON-RPC over stdio. Existing clients use Content-Length framing. Pass `framing: "newline"` or launch `atlas mcp --stdio` for standard MCP stdio. No external dependencies.

`createMcpHttpHandler` serves the same tools over MCP Streamable HTTP for remote clients (the Claude app's custom connectors, Claude Code `--transport http`), behind OAuth bearer auth.

## Key Exports

- `createMcpServer(tools, ctx, { framing? })` — creates an MCP server with stdin/stdout transport
- `createContext(opts?)` — builds an `AtlasMcpContext` from optional service references; `allowWrites` (default false) lets `db.query` write
- `collectTools(ctx)` — returns tools based on what services are available in context
- `defineTool<C>(tool)` — identity helper for defining a tool with type safety; `C` is the handler's ctx type (default `AtlasMcpContext`)
- `describeTool(tool)` — the `tools/list` entry for a tool (name, title, description, inputSchema, annotations)
- `createMcpHttpHandler<P, C>(opts)` — Streamable HTTP fetch handler (below)
- `protectedResourceMetadata(opts)` / `protectedResourceResponse(opts)` — RFC 9728 metadata body / `Response`
- `resourceMetadataUrl(resource)` / `resourceMetadataPaths(resource)` — where that metadata lives
- `PROTOCOL_VERSIONS`, `LATEST_PROTOCOL_VERSION`, `negotiateVersion(requested)` — HTTP protocol revisions

## AtlasMcpContext

Holds optional references: `db`, `cache`, `routes`, `config`, `storage`, `migrationsDir`, `logBuffer`.
Tools auto-register based on which fields are present.

## Built-in Tools

| Tool | Requires | Description |
|------|----------|-------------|
| `db.query` | db | Read-only SQL (SELECT/WITH/EXPLAIN), returns rows as JSON. Postgres runs it as one statement in a `READ ONLY` transaction; SQLite under `PRAGMA query_only`. Writes need `allowWrites` |
| `db.schemas` | db | List tables and columns |
| `migrate.status` | db + migrationsDir | Show applied/pending migrations |
| `migrate.up` | db + migrationsDir | **Writes.** Run pending migrations |
| `migrate.down` | db + migrationsDir | **Writes.** Rollback last migration |
| `cache.get` | cache | Get value by key |
| `cache.set` | cache | **Writes.** Set value with optional TTL |
| `cache.del` | cache | **Writes.** Delete a key |
| `cache.flush` | cache | **Writes.** Flush all entries |
| `routes.list` | routes | List HTTP routes |
| `config.show` | config | Show config (secrets redacted) |
| `storage.list` | storage | List files with optional prefix |
| `storage.presign` | storage | Generate presigned URL |
| `health.check` | (always) | Check service connectivity |
| `docs.list` | (always) | List every package reference, guide including `docs/agents.md`, and root documentation entry point |
| `docs.read` | (always) | Read one package, guide, or root documentation source; only names `docs.list` returns are accepted |
| `logs.tail` | logBuffer | Get recent log lines |

Write tools carry MCP `annotations` (`destructiveHint: true`) and a `WRITES:`
description prefix so clients can require confirmation; read tools carry
`readOnlyHint: true`. `createContext({ allowWrites: true })`, or
`ATLAS_MCP_ALLOW_WRITES=1` for `atlas mcp`, lets `db.query` run writes and registers the `WRITES:` tools (`migrate.up`, `migrate.down`, `cache.set`, `cache.del`, `cache.flush`), which are hidden otherwise.

The `docs.*` tools are always present so an agent connected to an Atlas-built
app can self-introspect the framework — no web fetch required.

## Usage

### Programmatic

```ts
import { createContext, collectTools, createMcpServer } from "@wess/atlas/mcp"

const ctx = createContext({ db, cache, routes })
const tools = collectTools(ctx)
const server = createMcpServer(tools, ctx)
await server.start()
```

### Remote over HTTP

```ts
import { createMcpHttpHandler, defineTool, type McpHttpContext, protectedResourceResponse, resourceMetadataPaths, resourceMetadataUrl } from "@wess/atlas/mcp"
import { verifyAccessToken } from "@wess/atlas/oauth"

const resource = "https://billing.example.com/mcp"
type Ctx = McpHttpContext<{ userId: string; scope: string }>

const invoices = defineTool<Ctx>({
  name: "invoices.list",
  description: "List the caller's invoices",
  annotations: { readOnlyHint: true },
  inputSchema: { type: "object", properties: {} },
  handler: async (_args, ctx) => listInvoices(ctx.principal.userId),
})

const mcp = createMcpHttpHandler({
  authorize: async (req) => {
    const claims = await verifyAccessToken(req, { secret: process.env.OAUTH_SECRET!, audience: resource })
    return claims ? { userId: String(claims.id), scope: claims.scope } : null
  },
  tools: (who) => (who.scope.includes("write") ? [invoices, refund] : [invoices]),
  resourceMetadataUrl: resourceMetadataUrl(resource),
  serverInfo: { name: "billing", version: "1.0.0" },
})
const metadata = protectedResourceResponse({ resource, authorizationServers: ["https://billing.example.com"] })
// serve `mcp` at POST/GET /mcp and `metadata.clone()` at each of resourceMetadataPaths(resource)
```

Behavior:

- Stateless: no `Mcp-Session-Id`; every POST is authorized on its own. One JSON-RPC message per POST (batches → 400). Requests answer `application/json`; notifications and client responses answer 202 with no body; GET (and any other method) answers 405 with `Allow: POST`.
- `initialize` echoes the client's `protocolVersion` when it is one of `2025-11-25`, `2025-06-18`, `2025-03-26`, else offers `2025-11-25`. An unsupported `MCP-Protocol-Version` header is a 400.
- Methods: `initialize`, `ping`, `tools/list`, `tools/call`; notifications are accepted; anything else is -32601. An unknown or unlisted tool is -32602.
- Order of checks: Origin (403 unless absent or in `allowedOrigins`; default allows none, since remote clients send none), method, `authorize` (null → 401, throw → 500), protocol header, `Content-Type: application/json` (415), body cap (413, default 1 MiB, enforced on the stream too). Tools are not listed or run before `authorize` returns a principal.
- 401 carries `WWW-Authenticate: Bearer resource_metadata="<url>"`, plus `error="invalid_token"` when a bearer was sent. `resourceMetadataUrl` defaults to one derived from the request URL, which trusts the Host header; set it in production.
- Handlers get `{ ...ctx, principal, request }`. A string result is sent as text; anything else as pretty JSON. A throw becomes `{ isError: true, content: [{ type: "text", text: error.message }] }` with no stack.
- A plain `Tool` (stdio-style, `ctx: AtlasMcpContext`) is accepted as is.

### CLI

```sh
atlas mcp
```

Or directly:

```sh
bun run packages/mcp/entry.ts
```

Environment variables: `DATABASE_URL`, `DATABASE_PATH`, `REDIS_URL`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_REGION`.

## Types

- `McpServer = { start(): Promise<void>; stop(): void }`
- `AtlasMcpContext = { db?, cache?, routes?, config?, storage?, migrationsDir?, logBuffer? }`
- `Tool<C = AtlasMcpContext> = { name; title?; description; inputSchema; annotations?; handler(input, ctx: C) → Promise<unknown> }`
- `ToolInput` — JSON-schema-shaped input descriptor; property entries pass extra keywords (`items`, `format`, ...) through
- `ToolAnnotations = { title?, readOnlyHint?, destructiveHint?, idempotentHint?, openWorldHint? }`
- `McpHttpContext<P, C = AtlasMcpContext> = C & { principal: P; request: Request }`
- `McpHttpOptions<P, C>` — options for `createMcpHttpHandler`
- `ProtectedResourceOptions = { resource; authorizationServers; scopesSupported?; resourceName? }`

## Dependencies

Sibling packages are *optional* — pass only the services you want exposed:

- `@wess/atlas/db` — enables `db.*` and `migrate.*` tools
- `@wess/atlas/cache` — enables `cache.*` tools
- `@wess/atlas/server` — enables `routes.list`
- `@wess/atlas/config` — enables `config.show` (secrets redacted)
- `@wess/atlas/storage` — enables `storage.*` tools
- `@wess/atlas/migrate` — enables `migrate.up` / `migrate.down`

External: none.

## Testing

```sh
bun test packages/mcp/
```

Stdio framing uses byte lengths and caps headers at 8 KiB and bodies at 1 MiB. Invalid JSON returns a parse error; ambiguous/oversized frames terminate the transport. `stop` cancels a pending stdin read. Configuration redaction covers nested arrays, credential URLs, non-string secrets, and circular objects. Exposing a service in the MCP context grants its tools access to that service, including SQL writes and migrations.
