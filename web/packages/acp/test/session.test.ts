import { expect, test } from "bun:test";
// agent
import type { AiProvider, StreamChunk } from "@atlas/ai";
// protocol
import { serveAcp } from "../index.ts";
import { readLines } from "../rpc/index.ts";

type Message = {
  id?: number;
  result?: { sessionId?: string; stopReason?: string };
  error?: { code: number; message: string };
  params?: { sessionId: string; update: { sessionUpdate: string; content?: unknown; status?: string } };
};

const client = (write: (line: string) => void | Promise<void>, next: () => Promise<IteratorResult<string>>) => {
  const send = (method: string, params: object, id?: number) =>
    write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  const read = async (): Promise<Message> => {
    const entry = await next();
    if (entry.done) throw new Error("Agent closed its output");
    return JSON.parse(entry.value);
  };
  const reply = async (id: number): Promise<{ response: Message; updates: Message["params"][] }> => {
    const updates: Message["params"][] = [];
    while (true) {
      const message = await read();
      if (message.id === id) return { response: message, updates };
      if (message.id !== undefined) throw new Error(`Unexpected response: ${message.id}`);
      updates.push(message.params);
    }
  };
  return { send, read, reply };
};

const prompt = (sessionId: string, text: string) => ({ sessionId, prompt: [{ type: "text", text }] });

test("the diagnostics entry point streams live routes and logs, keeps history and cancels an active turn", async () => {
  const upstreamCancelled = Promise.withResolvers<void>();
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const { messages, tools, stream } = (await req.json()) as {
        messages: { role: string; content: string; tool_name?: string }[];
        tools: { function: { name: string } }[];
        stream: boolean;
      };
      expect(stream).toBe(true);
      expect(tools.map((tool) => tool.function.name)).toEqual(["probe_routes", "tail_logs"]);
      const user = messages.findLast((message) => message.role === "user");
      const answer = (content: string) => Response.json({ message: { content }, done: true });
      if (user?.content === "cancel this") {
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('{"message":{"content":"Working"}}\n'));
            },
            cancel() {
              upstreamCancelled.resolve();
            },
          }),
        );
      }
      if (user?.content === "what was the issue?") {
        expect(messages.some((message) => message.content === "cancel this")).toBe(false);
        return answer(
          messages.some((message) => message.content.includes("inventory upstream is offline"))
            ? "The earlier log identified the inventory upstream."
            : "History missing",
        );
      }
      const logs = messages.find((message) => message.tool_name === "tail_logs");
      const health = messages.find((message) => message.tool_name === "probe_routes");
      if (health && logs) return answer(`${health.content}\n${logs.content}`);
      const name = health ? "tail_logs" : "probe_routes";
      return Response.json({ message: { tool_calls: [{ function: { name, arguments: {} } }] }, done: true });
    },
  });

  const proc = Bun.spawn([process.execPath, "run", `${import.meta.dir}/../../../example/src/diagnostics/index.ts`], {
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
    env: { ...Bun.env, OLLAMA_BASE_URL: model.url.origin, ATLAS_DIAGNOSTICS_MODEL: "fixture" },
  });
  const lines = readLines(proc.stdout);
  const acp = client(
    async (line) => {
      proc.stdin.write(line);
      await proc.stdin.flush();
    },
    () => lines.next(),
  );

  try {
    await acp.send("initialize", { protocolVersion: 1 }, 1);
    expect((await acp.reply(1)).response.result).toMatchObject({ protocolVersion: 1 });
    await acp.send("session/new", { cwd: import.meta.dir, mcpServers: [] }, 2);
    const sessionId = (await acp.reply(2)).response.result?.sessionId;
    expect(typeof sessionId).toBe("string");
    if (!sessionId) throw new Error("Missing session ID");

    await acp.send("session/prompt", prompt(sessionId, "why is inventory failing?"), 3);
    const first = await acp.reply(3);
    expect(first.response.result?.stopReason).toBe("end_turn");
    expect(first.updates.filter((entry) => entry?.update.status === "completed")).toHaveLength(2);
    expect(JSON.stringify(first.updates)).toContain("GET /api/inventory returned 503");

    await acp.send("session/prompt", prompt(sessionId, "cancel this"), 4);
    expect((await acp.read()).params?.update.content).toEqual({ type: "text", text: "Working" });
    await acp.send("session/prompt", prompt(sessionId, "concurrent in the same session"), 5);
    expect((await acp.reply(5)).response.error?.message).toBe("Session already has an active prompt");
    await acp.send("session/cancel", { sessionId });
    expect((await acp.reply(4)).response.result?.stopReason).toBe("cancelled");
    await upstreamCancelled.promise;

    await acp.send("session/prompt", prompt(sessionId, "what was the issue?"), 6);
    const followUp = await acp.reply(6);
    expect(followUp.response.result?.stopReason).toBe("end_turn");
    expect(JSON.stringify(followUp.updates)).toContain("The earlier log identified the inventory upstream.");

    proc.stdin.end();
    expect(await proc.exited).toBe(0);
  } finally {
    proc.kill();
    model.stop(true);
    await lines.return(undefined);
  }
}, 10_000);

test("ACP only launches allowed MCP servers and calls Atlas MCP over standard stdio", async () => {
  const transport = new TransformStream<Uint8Array>();
  const output = new TransformStream<Uint8Array>();
  const sender = transport.writable.getWriter();
  const receiver = output.writable.getWriter();
  const encoder = new TextEncoder();
  const lines = readLines(output.readable);
  const entry = `${import.meta.dir}/../../mcp/entry.ts`;
  const toolName = "mcp_atlas_docs_list";
  const ai: AiProvider = {
    name: "mock",
    chat: async () => ({ content: "", model: "mock" }),
    async *chatStream({ messages, tools }): AsyncGenerator<StreamChunk> {
      expect(tools?.some((tool) => tool.name === toolName)).toBe(true);
      const toolResult = messages.find((message) => message.role === "tool");
      if (toolResult) {
        expect(JSON.parse(toolResult.content).packages).toContain("acp");
        yield { type: "text", content: "The ACP reference is available." };
      } else {
        yield { type: "tool_call", toolCall: { id: "call-1", name: toolName, arguments: {} } };
      }
    },
    embed: async () => ({ embeddings: [] }),
  };
  const runner = serveAcp(
    {
      agentInfo: { name: "test-agent", version: "1" },
      createAgent: () => ({ ai, tools: [] }),
      allowMcpServer: (server, cwd) =>
        cwd === import.meta.dir &&
        server.command === process.execPath &&
        JSON.stringify(server.args) === JSON.stringify(["--no-env-file", entry, "--stdio"]),
    },
    {
      input: transport.readable,
      write: (line) => receiver.write(encoder.encode(line)),
    },
  );
  const acp = client(
    (line) => sender.write(encoder.encode(line)),
    () => lines.next(),
  );

  try {
    const config = { name: "atlas", command: process.execPath, args: ["--no-env-file", entry, "--stdio"], env: [] };
    await acp.send("initialize", { protocolVersion: 1 }, 1);
    await acp.reply(1);
    await acp.send("session/new", { cwd: import.meta.dir, mcpServers: [{ ...config, args: [] }] }, 2);
    expect((await acp.reply(2)).response.error?.message).toBe("MCP server is not allowed: atlas");
    await acp.send("session/new", { cwd: import.meta.dir, mcpServers: [config] }, 3);
    const sessionId = (await acp.reply(3)).response.result?.sessionId;
    if (!sessionId) throw new Error("Missing session ID");
    await acp.send("session/prompt", prompt(sessionId, "what tools can I use?"), 4);
    const reply = await acp.reply(4);
    expect(reply.response.result?.stopReason).toBe("end_turn");
    expect(JSON.stringify(reply.updates)).toContain("The ACP reference is available");
  } finally {
    await sender.close();
    await runner;
    await receiver.close();
    await lines.return(undefined);
  }
}, 10_000);
