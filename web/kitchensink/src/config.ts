import { defineConfig, env } from "@wess/atlas/config";

const secret = (name: string) =>
  env(name, {
    parse: (value) => {
      if (value.length < 32) throw new Error(`${name} must contain at least 32 random characters. Run bun run setup.`);
      return value;
    },
  });

// Settings every feature shares. A feature with its own service keys reads them in its own config.ts.
export const config = defineConfig({
  port: env("PORT", { parse: Number, default: "3000" }),
  origin: env("PUBLIC_ORIGIN", { default: "http://localhost:3000" }),
  production: env("NODE_ENV", { parse: (value) => value === "production", default: "development" }),
  secret: secret("SECRET"),
  // SQLite unless DATABASE_URL points at Postgres
  databaseUrl: env("DATABASE_URL", { default: "" }),
  databasePath: env("DATABASE_PATH", { default: "./data/kitchensink.db" }),
  migrations: env("MIGRATIONS_DIR", { default: "" }),
  // in-memory cache unless REDIS_URL is set
  redisUrl: env("REDIS_URL", { default: "" }),
  resendKey: env("RESEND_API_KEY", { default: "" }),
  mailFrom: env("MAIL_FROM", { default: "Kitchen Sink <kitchensink@localhost>" }),
  adminEmail: env("ADMIN_EMAIL", { default: "" }),
  adminPassword: env("ADMIN_PASSWORD", { default: "" }),
  trustedProxies: env("TRUSTED_PROXIES", { default: "" }),
});

export type Config = typeof config;
