import { describeTool, type Tool } from "../tools/index.ts";
import { negotiateVersion } from "./versions.ts";

export type JsonRpcId = string | number;

export type JsonRpcRequest = {
  readonly jsonrpc: "2.0";
  readonly id: JsonRpcId;
  readonly method: string;
  readonly params?: unknown;
};

export type JsonRpcResponse = {
  readonly jsonrpc: "2.0";
  readonly id: JsonRpcId | null;
  readonly result?: unknown;
  readonly error?: { readonly code: number; readonly message: string };
};

export type ServerInfo = { readonly name: string; readonly version: string };

export type RpcEnv<X> = {
  readonly tools: () => Promise<readonly Tool<X>[]>;
  readonly ctx: X;
  readonly serverInfo: ServerInfo;
  readonly instructions?: string;
};

export const rpcError = (id: JsonRpcId | null, code: number, message: string): JsonRpcResponse => ({
  jsonrpc: "2.0",
  id,
  error: { code, message },
});

const ok = (id: JsonRpcId, result: unknown): JsonRpcResponse => ({ jsonrpc: "2.0", id, result });

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

const textOf = (value: unknown): string =>
  typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? "null");

const callTool = async <X>(env: RpcEnv<X>, id: JsonRpcId, params: unknown): Promise<JsonRpcResponse> => {
  if (!isPlainObject(params) || typeof params.name !== "string") {
    return rpcError(id, -32602, "Invalid tool parameters");
  }
  const args = params.arguments ?? {};
  if (!isPlainObject(args)) return rpcError(id, -32602, "Tool arguments must be an object");

  const tool = (await env.tools()).find((t) => t.name === params.name);
  if (!tool) return rpcError(id, -32602, `Unknown tool: ${params.name}`);

  try {
    const result = await tool.handler(args, env.ctx);
    return ok(id, { content: [{ type: "text", text: textOf(result) }] });
  } catch (e) {
    // the model sees this text, so it gets the message and nothing from the stack
    const message = e instanceof Error ? e.message : String(e);
    return ok(id, { content: [{ type: "text", text: message }], isError: true });
  }
};

/** Answer one JSON-RPC request. Notifications and responses never reach here. */
export const dispatch = async <X>(env: RpcEnv<X>, req: JsonRpcRequest): Promise<JsonRpcResponse> => {
  switch (req.method) {
    case "initialize": {
      const params = isPlainObject(req.params) ? req.params : {};
      return ok(req.id, {
        protocolVersion: negotiateVersion(params.protocolVersion),
        capabilities: { tools: { listChanged: false } },
        serverInfo: env.serverInfo,
        ...(env.instructions ? { instructions: env.instructions } : {}),
      });
    }
    case "ping":
      return ok(req.id, {});
    case "tools/list":
      return ok(req.id, { tools: (await env.tools()).map(describeTool) });
    case "tools/call":
      return callTool(env, req.id, req.params);
    default:
      return rpcError(req.id, -32601, `Method not found: ${req.method}`);
  }
};
