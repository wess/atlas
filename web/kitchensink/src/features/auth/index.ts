import { login, signup } from "@wess/atlas/auth/flows";
import { hash } from "@wess/atlas/auth/password";
import { from } from "@wess/atlas/db/query";
import { addressKey, userAgent } from "@wess/atlas/security";
import { type Conn, get, json, parseJson, pipe, pipeline, post, tooManyRequests } from "@wess/atlas/server";
import { type Core, claimsOf } from "../../core.ts";
import type { Feature } from "../../feature.ts";
import { type User, users } from "../../schema.ts";

const WINDOW = 15 * 60;

// per address and per account, so one client can't lock someone else out
const throttle = (core: Core) =>
  pipe(async (c) => {
    const body = (c.body ?? {}) as { email?: unknown };
    const email = String(body.email ?? "").toLowerCase();
    const byAddress = await core.limiter.check(`auth:ip:${addressKey(core.ip(c))}`, 30, WINDOW);
    const byAccount = email ? await core.limiter.check(`auth:email:${email}`, 10, WINDOW) : { ok: true };
    if (!byAddress.ok || !byAccount.ok)
      throw tooManyRequests("Too many attempts. Try again in a few minutes.", { headers: { "Retry-After": "900" } });
    return c;
  });

// emails are matched lowercased everywhere
const normalize = pipe((c) => {
  const body = (c.body ?? {}) as Record<string, unknown>;
  return typeof body.email === "string" ? { ...c, body: { ...body, email: body.email.trim().toLowerCase() } } : c;
});

export const issue = async (core: Core, c: Conn, row: Record<string, unknown>) => {
  const user = row as User;
  const session = await core.sessions.issue(user, { ip: core.ip(c), userAgent: userAgent(c.request) });
  return { token: session.token, user: { id: user.id, email: user.email, name: user.name, role: user.role } };
};

const ensureAdmin = async (core: Core) => {
  const { adminEmail, adminPassword } = core.config;
  if (!adminEmail || !adminPassword) return;
  const email = adminEmail.toLowerCase();
  const existing = await core.db.one(from(users).where((q) => q("email").equals(email)));
  if (existing) return;
  await core.db.execute(
    from(users).insert({ email, name: "Admin", password: await hash(adminPassword), role: "admin" }),
  );
  console.log(`created admin account ${email}`);
};

export const auth: Feature = {
  name: "auth",
  start: ensureAdmin,
  status: (core) => [
    {
      module: "auth",
      state: "local",
      detail: "Email and password sign-in with Argon2 hashes and signed JWTs",
    },
    {
      module: "security",
      state: "local",
      detail: "Revocable sessions, audit log and rate limits, stored in the app database",
    },
    {
      module: "email",
      state: core.config.resendKey ? "live" : "local",
      detail: core.config.resendKey ? `Sending through Resend as ${core.config.mailFrom}` : "Printing mail to the server console. Set RESEND_API_KEY to send.",
    },
  ],
  routes: (core) => {
    const body = pipeline(parseJson, normalize, throttle(core));
    return [
      post(
        "/api/auth/signup",
        body(
          pipe((c) => {
            const { name, password } = (c.body ?? {}) as { name?: unknown; password?: unknown };
            if (typeof name !== "string" || !name.trim()) return json(c, 422, { error: "Enter your name" });
            if (typeof password !== "string" || password.length < 10)
              return json(c, 422, { error: "Use a password of at least 10 characters" });
            return signup({
              db: core.db,
              table: users,
              fields: ["email", "name", "password"],
              onSuccess: async (conn, row) => {
                core.record(conn, "auth.signup", `${String(row.name)} joined`);
                return json(conn, 201, await issue(core, conn, row));
              },
            })(c);
          }),
        ),
      ),
      post(
        "/api/auth/login",
        body(
          login({
            db: core.db,
            table: users,
            identity: "email",
            password: "password",
            onSuccess: async (conn, row) => {
              core.record({ ...conn, assigns: { ...conn.assigns, auth: row } }, "auth.login", `${String(row.name)} signed in`);
              return json(conn, 200, await issue(core, conn, row));
            },
          }),
        ),
      ),
      post(
        "/api/auth/logout",
        core.authed(
          pipe(async (c) => {
            const claims = claimsOf(c);
            await core.sessions.revoke(claims.jti, claims.id);
            core.record(c, "auth.logout", `${claims.name} signed out`);
            return json(c, 200, { ok: true });
          }),
        ),
      ),
      get(
        "/api/auth/me",
        core.authed(
          pipe((c) => {
            const { id, email, name, role } = claimsOf(c);
            return json(c, 200, { id, email, name, role });
          }),
        ),
      ),
    ];
  },
};
