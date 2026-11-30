# @wess/atlas/acp

Expose an app-defined Atlas agent to a local editor through Agent Client Protocol v1. Add the module with `atlas add acp` in an Atlas app.

## Entry point

```ts
import { serveAcp } from "@wess/atlas/acp"
import { createProvider } from "@wess/atlas/ai"

const ai = createProvider({ provider: "ollama", defaultModel: "llama3.2" })

await serveAcp({
  agentInfo: { name: "project-agent", title: "Project Agent", version: "1.0.0" },
  createAgent: ({ cwd }) => ({
    ai,
    system: `Answer questions about the workspace at ${cwd}.`,
    tools: [],
  }),
  onError: (error) => console.error(error),
})
```

`serveAcp(options, transport?)` uses stdin and stdout by default. Keep logging on stderr. An alternate transport supplies a byte `input` stream and a `write(line)` function that receives newline-terminated JSON. The instance exits on input EOF.

Each `session/new` calls `createAgent({ cwd })` with the editor's absolute workspace path. Each session keeps its own in-memory conversation and accepts one active turn at a time. Prompts accept text and resource references. Resource references enter the model context as URI and name metadata. Tool calls and response chunks stream to the editor. Pass the optional signal through to app tool I/O so cancellation can stop it. Follow-ups retain completed turns, including tool results.

An editor can supply stdio MCP servers at session creation. Set `allowMcpServer(server, cwd)` to explicitly allow the executable, arguments, environment, and workspace. Approved subprocesses receive the specified environment and are owned by the session connection. Their tools are listed at session creation and can return text or structured JSON. Remote tool definitions are namespaced as `mcp_<server>_<tool>`. Use the agent's `approve` callback to apply per-call policy. Atlas's own MCP server accepts standard newline framing with `atlas mcp --stdio`.

The adapter implements local stdio ACP v1, in-memory sessions, and client-supplied stdio MCP tool calls. It advertises the corresponding base capabilities. Editor filesystem, terminal, and persistent session features are optional ACP capabilities.

## Diagnostics example in Zed

The example starts an isolated Atlas HTTP app on loopback. `/health` returns 200 and `/api/inventory` returns 503 and records the failure in the app's log. The agent can probe those two routes and read the recent log. It uses local Ollama with `llama3.2` by default. Set `ATLAS_DIAGNOSTICS_MODEL` to the name of an installed tool-capable model and `OLLAMA_BASE_URL` if Ollama is listening on a different address.

In Zed's external agent settings, add a custom agent using absolute paths to Bun and the entry point. Start the demo in a workspace with no MCP servers enabled for it.

```json
{
  "agent_servers": {
    "Atlas Diagnostics": {
      "type": "custom",
      "command": "/path/to/bun",
      "args": ["/path/to/atlas/web/example/src/diagnostics/index.ts"]
    }
  }
}
```

Ask `Why is /api/inventory failing? Use the health checks and logs.` Follow with `Which upstream was offline?` while staying in the same thread. Use the editor's stop button during a longer answer to cancel the turn.

## Types

- `AcpOptions` — `agentInfo`, `createAgent`, optional `allowMcpServer`, and optional `onError`.
- `AcpMcpServer` — `name`, absolute `command`, `args`, and `env` entries.
- `AcpTransport` — stdin-compatible byte stream and newline message writer.

Dependency: `@wess/atlas/ai`. No external runtime dependencies.
