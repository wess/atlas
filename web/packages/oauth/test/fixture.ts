import { createHash, randomBytes } from "node:crypto";
import { type Connection, connect } from "../../db/index.ts";
import { assign, type PipeFn, router } from "../../server/index.ts";
import { oauthRoutes } from "..";
import type { OAuthConfig } from "../types";

export const SECRET = "test-secret";

const tables = [
  `CREATE TABLE oauth_clients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id TEXT UNIQUE NOT NULL,
    client_secret_hash TEXT,
    name TEXT NOT NULL,
    description TEXT,
    icon_url TEXT,
    redirect_uris TEXT NOT NULL,
    allowed_scopes TEXT NOT NULL,
    is_official INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER,
    created_at TEXT DEFAULT (datetime('now')),
    revoked_at TEXT
  )`,
  `CREATE TABLE oauth_authorization_codes (
    code TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    redirect_uri TEXT NOT NULL,
    code_challenge TEXT NOT NULL,
    code_challenge_method TEXT NOT NULL,
    scope TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    nonce TEXT,
    auth_time INTEGER
  )`,
  `CREATE TABLE oauth_refresh_tokens (
    token_hash TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    scope TEXT NOT NULL,
    parent_token_hash TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL,
    revoked_at TEXT
  )`,
  `CREATE TABLE oauth_device_codes (
    device_code TEXT PRIMARY KEY,
    user_code TEXT UNIQUE NOT NULL,
    client_id TEXT NOT NULL,
    scope TEXT NOT NULL,
    user_id INTEGER,
    approved_at TEXT,
    denied_at TEXT,
    last_polled_at TEXT,
    expires_at TEXT NOT NULL
  )`,
];

const signedIn =
  (userId: number): PipeFn =>
  (conn) =>
    assign(conn, { auth: { id: userId } });

/** An in-memory SQLite OAuth server with user 1 signed in. */
export const buildServer = async (overrides: Partial<OAuthConfig> = {}) => {
  const db: Connection = connect({ driver: "sqlite", path: ":memory:" });
  for (const text of tables) await db.execute({ text, values: [] });
  const cfg: OAuthConfig = {
    db,
    secret: SECRET,
    issuer: "https://id.test",
    scopes: ["read", "write"],
    loadUser: async (_db, id) => ({ id, email: `u${id}@test` }),
    buildAccessTokenClaims: (user) => ({ id: user.id, email: user.email }),
    requireUser: signedIn(1),
    requireAdmin: signedIn(1),
    ...overrides,
  };
  return { db, cfg, app: router(...oauthRoutes(cfg)) };
};

const b64url = (buf: Buffer): string => buf.toString("base64url");

export const pkcePair = () => {
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
};

export const postJson = (app: (r: Request) => Promise<Response>, path: string, body: unknown) =>
  app(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
