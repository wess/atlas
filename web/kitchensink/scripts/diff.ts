// Write a migration for whatever the schemas have that the database doesn't.
// bun run db:diff [name]   (uses DATABASE_URL or DATABASE_PATH, and MIGRATIONS_DIR, like the server)
import { migrate } from "@wess/atlas/migrate";
import { createCore, migrationsDir } from "../src/core.ts";
import { features } from "../src/features/index.ts";
import { coreTables } from "../src/schema.ts";

const core = createCore();
const dir = migrationsDir(core);

// bring the database up to date first, so the diff only holds what's new
await migrate.up(core.db, dir);

const tables = [...coreTables, ...features.flatMap((feature) => feature.tables ?? [])];
const result = await migrate.diff(core.db, tables, { name: process.argv[2] ?? "schema", dir });

if (result.noop) console.log("schemas match the database; nothing to write");
else console.log(`wrote ${result.path}\nread it, then run bun run dev to apply it`);
process.exit(0);
