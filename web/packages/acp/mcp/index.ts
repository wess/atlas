import { isAbsolute } from "node:path";
// tools
import type { AgentTool } from "@atlas/ai";
// transport
import { isId, isRecord, type RpcId, readLines, writeMessage } from "../rpc/index.ts";

export type AcpMcpServer = {
  readonly name: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly env: readonly { readonly name: string; readonly value: string }[];
};

type McpConnection = {
  tools: AgentTool[];
  close: () => void;
};

const supportedVersions = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export const parseMcpServer = (value: unknown): AcpMcpServer | undefined => {
  if (
    !isRecord(value) ||
    (value.type !== undefined && value.type !== "stdio") ||
    typeof value.name !== "string" ||
    !value.name.trim() ||
    typeof value.command !== "string" ||
    !isAbsolute(value.command) ||
    value.command.includes("\0") ||
    !Array.isArray(value.args) ||
    !value.args.every((arg) => typeof arg === "string" && !arg.includes("\0")) ||
    !Array.isArray(value.env)
  )
    return;
  const env: AcpMcpServer["env"][number][] = [];
  for (const entry of value.env) {
    if (
      !isRecord(entry) ||
      typeof entry.name !== "string" ||
      !/^[\w]+$/.test(entry.name) ||
      typeof entry.value !== "string" ||
      entry.value.includes("\0")
    )
      return;
    env.push({ name: entry.name, value: entry.value });
  }
  return { name: value.name, command: value.command, args: value.args, env };
};

const renderResult = (result: unknown): string => {
  if (!isRecord(result) || !Array.isArray(result.content)) throw new Error("Invalid MCP tool result");
  const text =
    result.content
      .filter((block) => isRecord(block) && block.type === "text" && typeof block.text === "string")
      .map((block) => block.text)
      .join("\n") || (result.structuredContent === undefined ? "" : JSON.stringify(result.structuredContent));
  if (result.isError === true) throw new Error(text || "MCP tool execution failed");
  return text || (result.content.length ? "MCP returned non-text content." : "");
};

export const connectMcp = async (
  server: AcpMcpServer,
  cwd: string,
  names: Set<string>,
  signal: AbortSignal,
): Promise<McpConnection> => {
  signal.throwIfAborted();
  const proc = Bun.spawn([server.command, ...server.args], {
    cwd,
    env: Object.fromEntries(server.env.map(({ name, value }) => [name, value])),
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
  });
  const pending = new Map<RpcId, ReturnType<typeof Promise.withResolvers<unknown>>>();
  let nextId = 0;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    proc.kill("SIGKILL");
    for (const { reject } of pending.values()) reject(new Error("MCP server disconnected"));
    pending.clear();
  };
  const send = async (message: object) => {
    await writeMessage(async (line) => {
      proc.stdin.write(line);
      await proc.stdin.flush();
    }, message);
  };
  const read = async () => {
    try {
      for await (const line of readLines(proc.stdout)) {
        const message: unknown = JSON.parse(line);
        if (!isRecord(message) || message.jsonrpc !== "2.0" || !isId(message.id)) continue;
        if (typeof message.method === "string") {
          await send(
            message.method === "ping"
              ? { id: message.id, result: {} }
              : { id: message.id, error: { code: -32601, message: "Method not found" } },
          );
          continue;
        }
        const response = pending.get(message.id);
        if ("error" in message) {
          const reason =
            isRecord(message.error) && typeof message.error.message === "string"
              ? message.error.message
              : "MCP request failed";
          response?.reject(new Error(reason));
        } else if ("result" in message) {
          response?.resolve(message.result);
        } else {
          response?.reject(new Error("Invalid MCP response"));
        }
      }
    } finally {
      close();
    }
  };
  void read().catch(() => {});
  const request = async (method: string, params: object, scope: AbortSignal): Promise<unknown> => {
    const abort = AbortSignal.any([scope, AbortSignal.timeout(30_000)]);
    abort.throwIfAborted();
    if (closed) throw new Error("MCP server disconnected");

    const id = ++nextId;
    const response = Promise.withResolvers<unknown>();
    pending.set(id, response);
    const cancel = () => {
      response.reject(abort.reason);
      if (method !== "initialize" && !closed) {
        void send({ method: "notifications/cancelled", params: { requestId: id } }).catch(close);
      }
    };
    abort.addEventListener("abort", cancel, { once: true });
    try {
      void send({ id, method, params }).catch(response.reject);
      return await response.promise;
    } finally {
      abort.removeEventListener("abort", cancel);
      pending.delete(id);
    }
  };

  try {
    const setup = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
    const initialized = await request(
      "initialize",
      {
        protocolVersion: supportedVersions[0],
        capabilities: {},
        clientInfo: { name: "atlas-acp", version: "0.0.1" },
      },
      setup,
    );
    if (
      !isRecord(initialized) ||
      typeof initialized.protocolVersion !== "string" ||
      !supportedVersions.includes(initialized.protocolVersion) ||
      !isRecord(initialized.capabilities)
    )
      throw new Error("Unsupported MCP server initialization");
    await send({ method: "notifications/initialized" });

    const tools: AgentTool[] = [];
    const cursors = new Set<string>();
    const listed = new Set<string>();
    if (!isRecord(initialized.capabilities.tools)) return { tools, close };
    let cursor: string | undefined;
    do {
      const page = await request("tools/list", cursor ? { cursor } : {}, setup);
      if (!isRecord(page) || !Array.isArray(page.tools)) throw new Error("Invalid MCP tools list");
      for (const entry of page.tools) {
        if (!isRecord(entry) || typeof entry.name !== "string" || !isRecord(entry.inputSchema)) {
          throw new Error("Invalid MCP tool definition");
        }
        const remoteName = entry.name;
        if (listed.has(remoteName)) throw new Error("Duplicate MCP tool name");
        listed.add(remoteName);
        const base = `mcp_${server.name}_${remoteName}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 56);
        let name = base;
        for (let suffix = 2; names.has(name); suffix++) name = `${base}_${suffix}`;
        names.add(name);
        tools.push({
          definition: {
            name,
            description: typeof entry.description === "string" ? entry.description : remoteName,
            parameters: entry.inputSchema,
          },
          handler: async (args, turnSignal = signal) =>
            renderResult(await request("tools/call", { name: remoteName, arguments: args }, turnSignal)),
        });
      }
      cursor = typeof page.nextCursor === "string" && page.nextCursor ? page.nextCursor : undefined;
      if (cursor && cursors.has(cursor)) throw new Error("Repeated MCP tools cursor");
      if (cursor) cursors.add(cursor);
    } while (cursor);
    return { tools, close };
  } catch (error) {
    close();
    throw error;
  }
};
