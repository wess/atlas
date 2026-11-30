import { assistantMessage, systemMessage, toolMessage, userMessage } from "../chat/index.ts";
// provider
import type { AiProvider, ChatOptions, Message, StreamChunk, ToolCall, ToolDef } from "../provider/index.ts";

export type AgentTool = {
  readonly definition: ToolDef;
  readonly handler: (args: Record<string, unknown>, signal?: AbortSignal) => Promise<string>;
};

export type AgentOptions = {
  readonly ai: AiProvider;
  readonly tools: AgentTool[];
  readonly system?: string;
  readonly maxIterations?: number;
  readonly model?: string;
  readonly approve?: (call: ToolCall, signal?: AbortSignal) => boolean | Promise<boolean>;
};

export type AgentEvent =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "tool_start"; readonly call: ToolCall }
  | { readonly type: "tool_end"; readonly call: ToolCall; readonly output: string; readonly failed: boolean };

export type AgentTurnOptions = {
  readonly history?: readonly Message[];
  readonly signal?: AbortSignal;
  readonly onEvent?: (event: AgentEvent) => void | Promise<void>;
};

type AgentResult = { response: string; messages: Message[]; iterations: number };
export type AgentTurnResult = AgentResult & {
  readonly stopReason: "end_turn" | "max_turn_requests" | NonNullable<StreamChunk["stopReason"]>;
};

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const runTool = async (
  agent: AgentOptions,
  call: ToolCall,
  signal?: AbortSignal,
): Promise<{ output: string; failed: boolean }> => {
  if (call.error) return { output: `Error: ${call.error}`, failed: true };
  const agentTool = agent.tools.find((t) => t.definition.name === call.name);
  if (!agentTool) return { output: `Error: unknown tool ${call.name}`, failed: true };
  if (agent.approve && !(await agent.approve(call, signal))) {
    return { output: `Error: tool call ${call.name} was not approved`, failed: true };
  }
  signal?.throwIfAborted();
  try {
    return { output: await agentTool.handler(call.arguments, signal), failed: false };
  } catch (error) {
    signal?.throwIfAborted();
    return { output: `Error: ${errorText(error)}`, failed: true };
  }
};

const streamReply = async (
  ai: AiProvider,
  options: ChatOptions,
  emit: NonNullable<AgentTurnOptions["onEvent"]>,
): Promise<{ content: string; toolCalls: ToolCall[]; stopReason?: StreamChunk["stopReason"] }> => {
  let content = "";
  let stopReason: StreamChunk["stopReason"];
  const toolCalls: ToolCall[] = [];
  for await (const chunk of ai.chatStream(options)) {
    options.signal?.throwIfAborted();
    if (chunk.type === "text" && chunk.content) {
      content += chunk.content;
      await emit({ type: "text", text: chunk.content });
    }
    if (chunk.type === "tool_call" && chunk.toolCall) toolCalls.push(chunk.toolCall);
    if (chunk.type === "done") stopReason = chunk.stopReason;
  }
  return { content, toolCalls, stopReason };
};

export const runAgentTurn = async (
  agent: AgentOptions,
  input: string,
  { history = [], signal, onEvent }: AgentTurnOptions = {},
): Promise<AgentTurnResult> => {
  const maxIter = agent.maxIterations ?? 10;
  const context = [...history, userMessage(input)];
  const system = agent.system ? [systemMessage(agent.system)] : [];
  const tools = agent.tools.map((tool) => tool.definition);
  signal?.throwIfAborted();

  for (let i = 0; i < maxIter; i++) {
    const options = { messages: [...system, ...context], tools, model: agent.model, ...(signal && { signal }) };
    const response = onEvent ? await streamReply(agent.ai, options, onEvent) : await agent.ai.chat(options);
    signal?.throwIfAborted();
    const stopReason = "stopReason" in response ? response.stopReason : undefined;

    if (stopReason || !response.toolCalls?.length) {
      context.push(assistantMessage(response.content));
      return { response: response.content, messages: context, iterations: i + 1, stopReason: stopReason ?? "end_turn" };
    }

    context.push({ role: "assistant", content: response.content, toolCalls: response.toolCalls });

    for (const call of response.toolCalls) {
      signal?.throwIfAborted();
      if (onEvent) await onEvent({ type: "tool_start", call });
      signal?.throwIfAborted();
      const result = await runTool(agent, call, signal);
      signal?.throwIfAborted();
      context.push(toolMessage(call.id, result.output));
      if (onEvent) await onEvent({ type: "tool_end", call, ...result });
    }
  }

  return {
    response: "Max iterations reached",
    messages: context,
    iterations: maxIter,
    stopReason: "max_turn_requests",
  };
};

export const runAgent = async (agent: AgentOptions, input: string): Promise<AgentResult> => {
  const { response, messages, iterations } = await runAgentTurn(agent, input);
  return { response, messages: agent.system ? [systemMessage(agent.system), ...messages] : messages, iterations };
};
