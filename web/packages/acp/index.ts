import { isAbsolute } from "node:path";
// agent
import { type AgentEvent, type AgentOptions, type Message, runAgentTurn } from "@atlas/ai";
// protocol
import { type AcpMcpServer, connectMcp, parseMcpServer } from "./mcp/index.ts";
import { isId, isRecord, type RpcId, type RpcWriter, readLines, writeMessage } from "./rpc/index.ts";

export type { AcpMcpServer } from "./mcp/index.ts";

export type AcpOptions = {
  readonly agentInfo: { readonly name: string; readonly version: string; readonly title?: string };
  readonly createAgent: (session: { readonly cwd: string }) => AgentOptions;
  readonly allowMcpServer?: (server: AcpMcpServer, cwd: string) => boolean;
  readonly onError?: (error: unknown) => void;
};

export type AcpTransport = {
  readonly input: ReadableStream<Uint8Array>;
  readonly write: RpcWriter;
};

type Session = {
  readonly agent: AgentOptions;
  readonly closeServers: () => void;
  history: Message[];
  turn?: AbortController;
};

const stdio = (): AcpTransport => {
  const sink = Bun.stdout.writer();
  return {
    input: Bun.stdin.stream(),
    write: async (line) => {
      sink.write(line);
      await sink.flush();
    },
  };
};

const protocolError = Symbol("ACP protocol error");
const rpcError = (code: number, message: string) => ({ code, message });
const fail = (code: number, message: string) => ({ ...rpcError(code, message), tag: protocolError });
const invalidParams = () => fail(-32602, "Invalid params");

const readPrompt = (value: unknown): string => {
  if (!Array.isArray(value)) throw invalidParams();
  const parts: string[] = [];
  for (const block of value) {
    if (!isRecord(block)) throw invalidParams();
    if (block.type === "text" && typeof block.text === "string") {
      parts.push(block.text);
      continue;
    }
    if (block.type === "resource_link" && typeof block.name === "string" && typeof block.uri === "string") {
      parts.push(`Resource reference: ${JSON.stringify({ name: block.name, uri: block.uri })}`);
      continue;
    }
    throw fail(-32602, "Supported prompt blocks are text and resource links");
  }
  const prompt = parts.join("\n");
  if (!prompt.trim()) throw invalidParams();
  return prompt;
};

export const serveAcp = async (options: AcpOptions, transport: AcpTransport = stdio()): Promise<void> => {
  const sessions = new Map<string, Session>();
  const connection = new AbortController();
  const pending = new Set<Promise<void>>();
  let initialized = false;

  const send = async (message: object) => {
    if (!connection.signal.aborted) await writeMessage(transport.write, message);
  };

  const update = (sessionId: string, update: object) =>
    send({
      method: "session/update",
      params: { sessionId, update },
    });

  const newSession = async (params: Record<string, unknown>) => {
    const { cwd, mcpServers = [] } = params;
    if (typeof cwd !== "string" || !isAbsolute(cwd) || cwd.includes("\0") || !Array.isArray(mcpServers)) {
      throw invalidParams();
    }
    const servers: AcpMcpServer[] = [];
    for (const entry of mcpServers) {
      const server = parseMcpServer(entry);
      if (!server) throw fail(-32602, "Expected a stdio MCP server with an absolute command");
      if (!options.allowMcpServer?.(server, cwd)) throw fail(-32602, `MCP server is not allowed: ${server.name}`);
      servers.push(server);
    }

    const agent = options.createAgent({ cwd });
    const names = new Set(agent.tools.map((tool) => tool.definition.name));
    const tools = [...agent.tools];
    const close: (() => void)[] = [];
    const closeServers = () => {
      for (const disconnect of close) disconnect();
    };

    try {
      for (const server of servers) {
        const connected = await connectMcp(server, cwd, names, connection.signal);
        close.push(connected.close);
        tools.push(...connected.tools);
      }
      connection.signal.throwIfAborted();
      const sessionId = crypto.randomUUID();
      sessions.set(sessionId, { agent: { ...agent, tools }, history: [], closeServers });
      return { sessionId };
    } catch (error) {
      closeServers();
      throw error;
    }
  };

  const promptSession = async (params: Record<string, unknown>) => {
    const { sessionId } = params;
    if (typeof sessionId !== "string") throw invalidParams();
    const session = sessions.get(sessionId);
    if (!session) throw fail(-32602, "Unknown session");
    if (session.turn) throw fail(-32602, "Session already has an active prompt");
    const prompt = readPrompt(params.prompt);
    const turn = new AbortController();
    const signal = AbortSignal.any([turn.signal, connection.signal]);
    session.turn = turn;

    let activeTool: string | undefined;
    const onEvent = async (event: AgentEvent) => {
      if (event.type === "text") {
        await update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: event.text } });
      } else if (event.type === "tool_start") {
        activeTool = crypto.randomUUID();
        await update(sessionId, {
          sessionUpdate: "tool_call",
          toolCallId: activeTool,
          title: event.call.name,
          name: event.call.name,
        });
      } else {
        const { failed, output } = event;
        await update(sessionId, {
          sessionUpdate: "tool_call_update",
          toolCallId: activeTool,
          status: failed ? "failed" : "completed",
          content: [{ type: "content", content: { type: "text", text: output } }],
        });
        activeTool = undefined;
      }
    };

    try {
      const result = await runAgentTurn(session.agent, prompt, { history: session.history, signal, onEvent });
      signal.throwIfAborted();
      session.history = result.messages;
      return { stopReason: result.stopReason };
    } catch (error) {
      if (activeTool) {
        await update(sessionId, { sessionUpdate: "tool_call_update", toolCallId: activeTool, status: "failed" });
      }
      if (signal.aborted) return { stopReason: "cancelled" };
      throw error;
    } finally {
      session.turn = undefined;
    }
  };

  const request = async (id: RpcId, method: string, params: unknown) => {
    let result: object;
    try {
      if (!isRecord(params)) throw invalidParams();
      if (method === "initialize") {
        if (!Number.isInteger(params.protocolVersion)) throw invalidParams();
        initialized = true;
        result = { protocolVersion: 1, agentInfo: options.agentInfo, agentCapabilities: {}, authMethods: [] };
      } else {
        if (!initialized) throw fail(-32600, "Initialize the ACP connection first");
        switch (method) {
          case "session/new":
            result = await newSession(params);
            break;
          case "session/prompt":
            result = await promptSession(params);
            break;
          default:
            throw fail(-32601, "Method not found");
        }
      }
    } catch (error) {
      if (
        isRecord(error) &&
        error.tag === protocolError &&
        typeof error.code === "number" &&
        typeof error.message === "string"
      ) {
        await send({ id, error: rpcError(error.code, error.message) });
      } else {
        if (!connection.signal.aborted) options.onError?.(error);
        await send({ id, error: rpcError(-32603, "Agent request failed") });
      }
      return;
    }
    await send({ id, result });
  };

  try {
    for await (const line of readLines(transport.input, connection.signal)) {
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
        await send({ id: null, error: rpcError(-32700, "Parse error") });
        continue;
      }
      if (
        !isRecord(message) ||
        message.jsonrpc !== "2.0" ||
        typeof message.method !== "string" ||
        (message.id !== undefined && !isId(message.id))
      ) {
        await send({ id: null, error: rpcError(-32600, "Invalid request") });
        continue;
      }
      if (message.id === undefined) {
        if (
          message.method === "session/cancel" &&
          isRecord(message.params) &&
          typeof message.params.sessionId === "string"
        )
          sessions.get(message.params.sessionId)?.turn?.abort();
        continue;
      }

      const task = request(message.id, message.method, message.params);
      pending.add(task);
      void task
        .catch((error: unknown) => {
          connection.abort(error);
        })
        .finally(() => pending.delete(task));
    }
  } finally {
    connection.abort();
    for (const session of sessions.values()) session.closeServers();
    await Promise.allSettled(pending);
  }
};
