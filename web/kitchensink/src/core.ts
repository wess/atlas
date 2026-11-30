import { requireAuth } from "@wess/atlas/auth/flows";
import { type Cache, createCache, createMemoryCache } from "@wess/atlas/cache";
import { connect as connectPostgres } from "@wess/atlas/db/postgres";
import type { Connection } from "@wess/atlas/db/query";
import { connect as connectSqlite } from "@wess/atlas/db/sqlite";
import { createEmailer, type Emailer } from "@wess/atlas/email";
import {
  type AuditLogger,
  clientIp,
  createAuditLogger,
  createMemoryRateLimit,
  createSessionStore,
  parseTrustedProxies,
  type RateLimit,
  type SessionStore,
  userAgent,
} from "@wess/atlas/security";
import { type Conn, halt, type PipeFn, pipe, pipeline, unauthorized } from "@wess/atlas/server";
import { createSseChannel, type SseChannel } from "@wess/atlas/server/sse";
import { type Config, config } from "./config.ts";
import type { User } from "./schema.ts";

// What the token carries. createSessionStore adds jti.
export type Claims = { id: number; email: string; name: string; role: string; jti: string };

export type Activity = { kind: string; text: string; at: string };

export type Core = {
  readonly config: Config;
  readonly driver: "sqlite" | "postgres";
  readonly db: Connection;
  readonly cache: Cache;
  readonly cacheKind: "redis" | "memory";
  readonly emailer: Emailer;
  readonly sessions: SessionStore<User>;
  readonly audit: AuditLogger;
  readonly limiter: RateLimit;
  readonly trustedProxies: ReturnType<typeof parseTrustedProxies>;
  // app-wide live feed; anything a feature does worth seeing goes through record()
  readonly activity: SseChannel;
  // wrap a handler so it runs only for a signed-in user with a live session; claims land on c.assigns.auth
  readonly authed: (handler: PipeFn) => PipeFn;
  readonly adminOnly: (handler: PipeFn) => PipeFn;
  readonly record: (c: Conn | null, event: string, text: string, metadata?: Record<string, unknown>) => void;
  readonly ip: (c: Conn) => string;
};

export const claimsOf = (c: Conn): Claims => c.assigns.auth as Claims;

export const createCore = (cfg: Config = config): Core => {
  const driver = cfg.databaseUrl.startsWith("postgres") ? "postgres" : "sqlite";
  const db =
    driver === "postgres" ? connectPostgres({ url: cfg.databaseUrl, pool: 10 }) : connectSqlite({ path: cfg.databasePath });
  const cache = cfg.redisUrl ? createCache({ url: cfg.redisUrl }) : createMemoryCache();
  const emailer = createEmailer({ apiKey: cfg.resendKey || null, from: cfg.mailFrom });
  const sessions = createSessionStore<User>({
    db,
    secret: cfg.secret,
    ttlSeconds: 60 * 60 * 24 * 7,
    payload: (user) => ({ id: user.id, email: user.email, name: user.name, role: user.role }),
  });
  const audit = createAuditLogger({ db });
  const trustedProxies = parseTrustedProxies(cfg.trustedProxies);
  const activity = createSseChannel({ heartbeat: 15_000 });

  const ip = (c: Conn) => clientIp(c.request, { trustedProxies });

  const live = pipe(async (c) => {
    const claims = claimsOf(c);
    const status = await sessions.isActive(claims.jti);
    if (!status.active) throw unauthorized("Your session has ended. Sign in again.");
    sessions.touch(claims.jti);
    return c;
  });
  const authed = pipeline(requireAuth({ secret: cfg.secret }), live);
  const admins = pipe((c) => (claimsOf(c).role === "admin" ? c : halt(c, 403, { error: "Admins only" })));
  const adminOnly = (handler: PipeFn) => authed(pipeline(admins)(handler));

  const record: Core["record"] = (c, event, text, metadata) => {
    const auth = c?.assigns.auth as Claims | undefined;
    audit.log({
      event,
      userId: auth?.id ?? null,
      metadata,
      ip: c ? ip(c) : null,
      userAgent: c ? userAgent(c.request) : null,
    });
    activity.broadcast("activity", { kind: event, text, at: new Date().toISOString() } satisfies Activity);
  };

  return {
    config: cfg,
    driver,
    db,
    cache,
    cacheKind: cfg.redisUrl ? "redis" : "memory",
    emailer,
    sessions,
    audit,
    limiter: createMemoryRateLimit(),
    trustedProxies,
    activity,
    authed,
    adminOnly,
    record,
    ip,
  };
};

export const migrationsDir = (core: Core) => core.config.migrations || `./migrations/${core.driver}`;
