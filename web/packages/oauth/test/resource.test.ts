import { expect, test } from "bun:test";
import * as jwt from "../../auth/token/index.ts";
import { verifyAccessToken } from "../verify";
import { buildServer, pkcePair, postJson, SECRET } from "./fixture";

const MCP = "https://billing.test/mcp";
const CALLBACK = "https://claude.ai/api/mcp/auth_callback";

// register → approve → exchange, the path a remote MCP client takes
const grant = async (opts: { resources?: string[]; authorizeResource?: string; tokenResource?: string }) => {
  const { app } = await buildServer({ registration: { enabled: true }, resources: opts.resources });
  const reg = (await (await postJson(app, "/oauth/register", { redirect_uris: [CALLBACK] })).json()) as any;
  const { verifier, challenge } = pkcePair();
  const approve = await postJson(app, "/oauth/authorize/approve", {
    response_type: "code",
    client_id: reg.client_id,
    redirect_uri: CALLBACK,
    code_challenge: challenge,
    code_challenge_method: "S256",
    ...(opts.authorizeResource ? { resource: opts.authorizeResource } : {}),
  });
  if (approve.status !== 200) return { app, approve, token: undefined, clientId: reg.client_id };
  const code = new URL(((await approve.json()) as any).redirect_url).searchParams.get("code");
  const token = await app(
    new Request("http://localhost/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: reg.client_id,
        code: code!,
        code_verifier: verifier,
        redirect_uri: CALLBACK,
        ...(opts.tokenResource ? { resource: opts.tokenResource } : {}),
      }),
    }),
  );
  return { app, approve, token, clientId: reg.client_id };
};

test("resource binds the access token audience", async () => {
  const { token } = await grant({ resources: [MCP], authorizeResource: MCP, tokenResource: `${MCP}/` });
  expect(token!.status).toBe(200);
  const body = (await token!.json()) as any;
  const claims = await verifyAccessToken(body.access_token, { secret: SECRET, audience: MCP });
  expect(claims?.aud).toBe(MCP);
  expect(claims?.scope).toBe("read write");
  expect(await verifyAccessToken(body.access_token, { secret: SECRET, audience: "https://other.test" })).toBeNull();
});

test("refresh keeps the audience when resource is resent", async () => {
  const { app, token, clientId } = await grant({ resources: [MCP], authorizeResource: MCP, tokenResource: MCP });
  const { refresh_token } = (await token!.json()) as any;
  const res = await postJson(app, "/oauth/token", {
    grant_type: "refresh_token",
    client_id: clientId,
    refresh_token,
    resource: MCP,
  });
  expect(res.status).toBe(200);
  const claims = await verifyAccessToken(((await res.json()) as any).access_token, { secret: SECRET, audience: MCP });
  expect(claims).not.toBeNull();
});

test("an unknown resource is invalid_target at authorize and token", async () => {
  const atAuthorize = await grant({ resources: [MCP], authorizeResource: "https://evil.test/mcp" });
  expect(atAuthorize.approve.status).toBe(400);
  expect(((await atAuthorize.approve.json()) as any).error).toBe("invalid_target");

  const atToken = await grant({ resources: [MCP], authorizeResource: MCP, tokenResource: "https://evil.test/mcp" });
  expect(atToken.token!.status).toBe(400);
  expect(((await atToken.token!.json()) as any).error).toBe("invalid_target");
});

test("without cfg.resources the parameter is ignored and tokens carry no aud", async () => {
  const { token } = await grant({ authorizeResource: MCP, tokenResource: MCP });
  expect(token!.status).toBe(200);
  const { access_token } = (await token!.json()) as any;
  const claims = await verifyAccessToken(access_token, { secret: SECRET });
  expect(claims).not.toBeNull();
  expect(claims?.aud).toBeUndefined();
  expect(await verifyAccessToken(access_token, { secret: SECRET, audience: MCP })).toBeNull();
});

test("verifyAccessToken reads a bearer request and checks scopes", async () => {
  const { token } = await grant({ resources: [MCP], authorizeResource: MCP, tokenResource: MCP });
  const { access_token } = (await token!.json()) as any;
  const request = new Request(MCP, { headers: { authorization: `Bearer ${access_token}` } });
  expect(await verifyAccessToken(request, { secret: SECRET, audience: MCP, scopes: ["read"] })).not.toBeNull();
  expect(await verifyAccessToken(request, { secret: SECRET, scopes: ["admin"] })).toBeNull();
  expect(await verifyAccessToken(new Request(MCP), { secret: SECRET })).toBeNull();
  expect(await verifyAccessToken(access_token, { secret: "wrong" })).toBeNull();
});

test("verifyAccessToken refuses session tokens signed with the same secret", async () => {
  const session = await jwt.sign({ id: 1 }, SECRET, { expiresIn: 60 });
  expect(await verifyAccessToken(session, { secret: SECRET })).toBeNull();
  const expired = await jwt.sign({ id: 1, client_id: "c", scope: "read" }, SECRET, {
    expiresIn: -1,
    typ: jwt.ACCESS_TOKEN_TYP,
  });
  expect(await verifyAccessToken(expired, { secret: SECRET })).toBeNull();
  expect(await verifyAccessToken("garbage", { secret: SECRET })).toBeNull();
});
