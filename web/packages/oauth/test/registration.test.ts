import { expect, test } from "bun:test";
import { isRegistrableRedirect } from "../register";
import { buildServer, postJson } from "./fixture";

const register = async (body: unknown, overrides = {}) => {
  const { app, db } = await buildServer({ registration: { enabled: true }, ...overrides });
  return { res: await postJson(app, "/oauth/register", body), db, app };
};

test("registration is not mounted unless enabled", async () => {
  const { app } = await buildServer();
  const res = await postJson(app, "/oauth/register", { redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] });
  expect(res.status).toBe(404);
});

test("registers a public PKCE client into the clients table", async () => {
  const { res, db } = await register({
    client_name: "Claude",
    redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  });
  expect(res.status).toBe(201);
  expect(res.headers.get("cache-control")).toBe("no-store");
  const body = (await res.json()) as any;
  expect(body.client_id).toMatch(/^cli_/);
  expect(body.client_secret).toBeUndefined();
  expect(body.token_endpoint_auth_method).toBe("none");
  expect(body.grant_types).toEqual(["authorization_code", "refresh_token"]);
  expect(body.redirect_uris).toEqual(["https://claude.ai/api/mcp/auth_callback"]);
  expect(body.scope).toBe("read write");
  expect(typeof body.client_id_issued_at).toBe("number");

  const row = (await db.one({
    text: "SELECT * FROM oauth_clients WHERE client_id = ?",
    values: [body.client_id],
  })) as any;
  expect(row.client_secret_hash).toBeNull();
  expect(row.name).toBe("Claude");
  expect(JSON.parse(row.redirect_uris)).toEqual(["https://claude.ai/api/mcp/auth_callback"]);
  expect(row.is_official).toBe(0);
});

test("loopback http redirects register; defaults fill in", async () => {
  const { res } = await register({ redirect_uris: ["http://localhost:33418/callback", "http://127.0.0.1:9/cb"] });
  expect(res.status).toBe(201);
  const body = (await res.json()) as any;
  expect(body.client_name).toBe("localhost");
  expect(body.response_types).toEqual(["code"]);
});

test("registered client can complete authorize with PKCE", async () => {
  const { res, app } = await register({ redirect_uris: ["https://claude.ai/api/mcp/auth_callback"], scope: "read" });
  const { client_id } = (await res.json()) as any;
  const info = await app(
    new Request(
      `http://localhost/oauth/authorize/info?response_type=code&client_id=${client_id}&redirect_uri=${encodeURIComponent("https://claude.ai/api/mcp/auth_callback")}&code_challenge=abc&code_challenge_method=S256`,
    ),
  );
  expect(info.status).toBe(200);
  expect(((await info.json()) as any).scopes).toEqual(["read"]);
});

test("bad redirect URIs are refused", async () => {
  const bad = [
    "http://example.com/cb",
    "https://example.com/cb#frag",
    "myapp://callback",
    "javascript:alert(1)",
    "https://user:pass@example.com/cb",
    "not a uri",
    "http://localhost.evil.test/cb",
  ];
  for (const uri of bad) {
    expect(isRegistrableRedirect(uri)).toBe(false);
    const { res } = await register({ redirect_uris: [uri] });
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error).toBe("invalid_redirect_uri");
  }
  expect((await register({ redirect_uris: [] })).res.status).toBe(400);
  expect((await register({})).res.status).toBe(400);
});

test("allowRedirect narrows what may register", async () => {
  const registration = { enabled: true, allowRedirect: (uri: string) => new URL(uri).hostname === "claude.ai" };
  const ok = await register({ redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] }, { registration });
  expect(ok.res.status).toBe(201);
  const no = await register({ redirect_uris: ["https://other.test/cb"] }, { registration });
  expect(no.res.status).toBe(400);
});

test("confidential clients, other grants and unknown scopes are refused", async () => {
  const uris = ["https://claude.ai/cb"];
  for (const body of [
    { redirect_uris: uris, token_endpoint_auth_method: "client_secret_post" },
    { redirect_uris: uris, grant_types: ["client_credentials"] },
    { redirect_uris: uris, grant_types: ["refresh_token"] },
    { redirect_uris: uris, response_types: ["token"] },
    { redirect_uris: uris, scope: "admin" },
  ]) {
    const { res } = await register(body);
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error).toBe("invalid_client_metadata");
  }
});

test("rate limit hook answers 429 before anything is stored", async () => {
  const { res, db } = await register(
    { redirect_uris: ["https://claude.ai/cb"] },
    { registration: { enabled: true, rateLimit: () => false } },
  );
  expect(res.status).toBe(429);
  expect(await db.execute({ text: "SELECT * FROM oauth_clients", values: [] })).toHaveLength(0);
});

test("client names lose control characters and are capped", async () => {
  const { res } = await register({ redirect_uris: ["https://a.test/cb"], client_name: `Cl‮aude\n${"x".repeat(200)}` });
  const body = (await res.json()) as any;
  expect(body.client_name.startsWith("Claude")).toBe(true);
  expect(body.client_name.length).toBe(100);
});

test("discovery advertises registration_endpoint only when enabled", async () => {
  const on = await buildServer({ registration: { enabled: true } });
  const meta = (await (
    await on.app(new Request("http://localhost/.well-known/oauth-authorization-server"))
  ).json()) as any;
  expect(meta.registration_endpoint).toBe("https://id.test/oauth/register");
  expect(meta.code_challenge_methods_supported).toEqual(["S256"]);

  const off = await buildServer();
  const plain = (await (
    await off.app(new Request("http://localhost/.well-known/oauth-authorization-server"))
  ).json()) as any;
  expect(plain.registration_endpoint).toBeUndefined();
});
