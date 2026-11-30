import { column, defineSchema, type RowOf } from "@wess/atlas/db";

// Tables the core owns. Features keep their tables in their own schema.ts and list them on the feature.

export const users = defineSchema("users", {
  id: column.serial().primaryKey(),
  email: column.text().unique(),
  name: column.text(),
  password: column.text(),
  role: column.text().default("member"),
  created_at: column.timestamp().defaultRaw("CURRENT_TIMESTAMP"),
});

export type User = RowOf<typeof users>;

// the column layout createSessionStore from @wess/atlas/security expects
export const sessions = defineSchema("sessions", {
  id: column.text().primaryKey(),
  user_id: column.integer(),
  ip: column.text().nullable(),
  user_agent: column.text().nullable(),
  created_at: column.timestamp().defaultRaw("CURRENT_TIMESTAMP"),
  last_used_at: column.timestamp().nullable(),
  expires_at: column.timestamp(),
  revoked_at: column.timestamp().nullable(),
});

// the column layout createAuditLogger expects
export const auditEvents = defineSchema("audit_events", {
  id: column.serial().primaryKey(),
  user_id: column.integer().nullable(),
  event: column.text(),
  metadata: column.text().nullable(),
  ip: column.text().nullable(),
  user_agent: column.text().nullable(),
  created_at: column.timestamp().defaultRaw("CURRENT_TIMESTAMP"),
});

export const coreTables = [users, sessions, auditEvents];
