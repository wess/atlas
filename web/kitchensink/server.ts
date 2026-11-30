import { migrate } from "@wess/atlas/migrate";
import { withSecurityHeaders } from "@wess/atlas/security";
import { get, json, pipe, type Route, router } from "@wess/atlas/server";
import { ws } from "@wess/atlas/server/ws";
import { createCore, migrationsDir } from "./src/core.ts";
import type { ServiceStatus } from "./src/feature.ts";
import { features } from "./src/features/index.ts";
import shell from "./src/web/index.html";

const core = createCore();

await migrate.up(core.db, migrationsDir(core));
for (const feature of features) await feature.start?.(core);

const statusRoute = get(
  "/api/status",
  core.authed(
    pipe(async (c) => {
      const all: ServiceStatus[] = [
        {
          module: "db",
          state: core.driver === "postgres" ? "live" : "local",
          detail: core.driver === "postgres" ? "Postgres through DATABASE_URL" : `SQLite at ${core.config.databasePath}`,
        },
        {
          module: "cache",
          state: core.cacheKind === "redis" ? "live" : "local",
          detail: core.cacheKind === "redis" ? "Redis through REDIS_URL" : "In-process memory. Set REDIS_URL for Redis.",
        },
      ];
      for (const feature of features) all.push(...((await feature.status?.(core)) ?? []));
      return json(c, 200, { services: all });
    }),
  ),
);

const routes: Route[] = [get("/api/health", pipe((c) => json(c, 200, { ok: true }))), statusRoute];
for (const feature of features) routes.push(...(await feature.routes(core)));

const api = withSecurityHeaders(router(...routes), { dev: !core.config.production });

const sockets = ws({
  channels: features.flatMap((feature) => feature.channels?.(core) ?? []),
  // the token travels in the first message, not the URL, so it stays out of logs
  upgradeData: () => ({}),
});

// clientIp from @wess/atlas/security reads the socket address from here
const handle = (req: Request, server: Bun.Server<unknown>) => {
  const peer = server.requestIP(req);
  if (peer) (req as Request & { peerIp?: string }).peerIp = peer.address;
  return api(req);
};

const server = Bun.serve({
  port: core.config.port,
  development: core.config.production ? false : { hmr: true, console: true },
  routes: {
    "/api/*": handle,
    "/admin": handle,
    "/admin/*": handle,
    "/oauth/*": handle,
    "/sso/*": handle,
    "/.well-known/*": handle,
    "/ws": async (req, server) =>
      (await sockets.upgradeFrom(req, server)) ? undefined : new Response("Expected a WebSocket", { status: 426 }),
    // every other path is a screen in the app
    "/*": shell,
  },
  websocket: sockets.websocket,
});

console.log(`Kitchen Sink running on ${server.url}`);
