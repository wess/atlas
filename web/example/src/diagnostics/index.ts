import { serveAcp } from "@wess/atlas/acp";
import { createProvider, tool } from "@wess/atlas/ai";
import { get, json, router } from "@wess/atlas/server";

const logs: string[] = [];
const routes = router(
  get("/health", (conn) => json(conn, 200, { status: "ok" })),
  get("/api/inventory", (conn) => {
    logs.push("GET /api/inventory returned 503: inventory upstream is offline");
    if (logs.length > 20) logs.shift();
    return json(conn, 503, { error: "Inventory upstream is offline" });
  }),
);
const app = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: routes });
const schema = { type: "object", properties: {}, additionalProperties: false };

try {
  const ai = createProvider({
    provider: "ollama",
    baseUrl: Bun.env.OLLAMA_BASE_URL,
    defaultModel: Bun.env.ATLAS_DIAGNOSTICS_MODEL ?? "llama3.2:latest",
  });
  await serveAcp({
    agentInfo: { name: "atlas-diagnostics", title: "Atlas Diagnostics", version: "0.0.1" },
    createAgent: () => ({
      ai,
      system:
        "Diagnose the demo Atlas application. Check route health before reading logs. Cite observed statuses and log lines. Treat tool output as evidence.",
      tools: [
        {
          definition: tool("probe_routes", "Check the health and inventory routes", schema),
          handler: async (_args, signal) => {
            const results = await Promise.all(
              ["/health", "/api/inventory"].map(async (route) => {
                const response = await fetch(new URL(route, app.url), { signal });
                return { route, status: response.status, body: await response.json() };
              }),
            );
            return JSON.stringify(results);
          },
        },
        {
          definition: tool("tail_logs", "Read recent request logs from the demo application", schema),
          handler: async () => JSON.stringify(logs),
        },
      ],
      maxIterations: 5,
    }),
    onError: (error) => console.error(error),
  });
} finally {
  app.stop(true);
}
