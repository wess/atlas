#!/usr/bin/env bun
import { addCommand } from "./add/index.ts";
import { cli, command } from "./command/index.ts";
import { docsCommand } from "./docs/index.ts";
import { foreman } from "./foreman/index.ts";
import { initCommand } from "./init/index.ts";
import { checkCommand } from "./libraries/index.ts";
import { migrateCommand } from "./migrate/index.ts";
import { skillsCommand } from "./skills/index.ts";

const devCommand = command("dev", {
  description: "Start development servers from Procfile",
  run: async () => {
    await foreman("Procfile");
  },
});

const mcpCommand = command("mcp", {
  description: "Start MCP server for AI/LLM debugging",
  flags: { stdio: { type: "boolean", description: "Use standard newline-delimited MCP" } },
  run: async ({ flags }) => {
    const entry = Bun.resolveSync("@wess/atlas/mcp/entry", process.cwd());
    if (flags.stdio) {
      await import(entry);
      return;
    }
    const proc = Bun.spawn(["bun", "run", entry], {
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
      env: { ...process.env },
    });
    await proc.exited;
  },
});

cli("atlas", [
  initCommand,
  addCommand,
  checkCommand,
  devCommand,
  migrateCommand,
  mcpCommand,
  docsCommand,
  skillsCommand,
]);
