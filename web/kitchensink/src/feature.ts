import type { Schema, SchemaColumns } from "@wess/atlas/db/query";
import type { Route } from "@wess/atlas/server";
import type { WsConfig } from "@wess/atlas/server/ws";
import type { Core } from "./core.ts";

// "live": talking to the real service. "local": a built-in stand-in (SQLite, memory, console). "off": needs setup.
export type ServiceState = "live" | "local" | "off";

export type ServiceStatus = {
  readonly module: string; // the @wess/atlas/<module> it exercises, e.g. "storage"
  readonly state: ServiceState;
  readonly detail: string; // one line: what is running, or what to set to turn it on
};

// One server-side feature. Each lives in src/features/<name>/ and owns everything in that folder.
export type Feature = {
  readonly name: string;
  // tables this feature owns; scripts/diff.ts turns them into migrations
  readonly tables?: readonly Schema<SchemaColumns>[];
  // API routes under /api/<name>/..., plus anything listed in server.ts's mounted prefixes
  readonly routes: (core: Core) => Route[] | Promise<Route[]>;
  readonly status?: (core: Core) => ServiceStatus[] | Promise<ServiceStatus[]>;
  // channels for the shared /ws socket
  readonly channels?: (core: Core) => NonNullable<WsConfig["channels"]>;
  // runs once after migrations, before the server listens
  readonly start?: (core: Core) => void | Promise<void>;
};
