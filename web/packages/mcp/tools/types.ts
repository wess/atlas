import type { AtlasMcpContext } from "../context/index.ts";

/** One JSON-schema property; extra keywords (items, minimum, format, ...) pass through to clients. */
export type ToolProperty = {
  readonly type: string;
  readonly description?: string;
  readonly enum?: string[];
  readonly [keyword: string]: unknown;
};

export type ToolInput = {
  readonly type: "object";
  readonly properties: Record<string, ToolProperty>;
  readonly required?: string[];
};

/** MCP tool annotations; clients use them to decide what needs confirmation. */
export type ToolAnnotations = {
  readonly title?: string;
  readonly readOnlyHint?: boolean;
  readonly destructiveHint?: boolean;
  readonly idempotentHint?: boolean;
  readonly openWorldHint?: boolean;
};

/**
 * A tool and the context its handler receives. Stdio servers pass an
 * `AtlasMcpContext`; the HTTP handler passes that context plus the
 * authorized principal, so a plain `Tool` works on both transports.
 */
export type Tool<C = AtlasMcpContext> = {
  readonly name: string;
  readonly title?: string;
  readonly description: string;
  readonly annotations?: ToolAnnotations;
  readonly inputSchema: ToolInput;
  readonly handler: (params: Record<string, unknown>, ctx: C) => Promise<unknown>;
};

export const defineTool = <C = AtlasMcpContext>(tool: Tool<C>): Tool<C> => tool;

/** The tools/list entry for a tool: everything but the handler. */
export const describeTool = <C>(tool: Tool<C>) => ({
  name: tool.name,
  ...(tool.title ? { title: tool.title } : {}),
  description: tool.description,
  inputSchema: tool.inputSchema,
  ...(tool.annotations ? { annotations: tool.annotations } : {}),
});
