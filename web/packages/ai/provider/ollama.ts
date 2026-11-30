import { messageImages } from "./images.ts";
import type {
  AiProvider,
  ChatOptions,
  ChatResponse,
  EmbedOptions,
  EmbedResponse,
  Message,
  StreamChunk,
  ToolCall,
  ToolDef,
} from "./index.ts";

type OllamaConfig = {
  key?: string;
  baseUrl?: string;
  defaultModel?: string;
};

type OllamaChatResponse = {
  message?: {
    content?: string;
    tool_calls?: Array<{ function: { name: string; arguments: Record<string, unknown> } }>;
  };
  prompt_eval_count?: number;
  eval_count?: number;
  model?: string;
  done?: boolean;
  done_reason?: string;
};

type OllamaEmbedResponse = {
  embedding: number[];
};

const formatMessages = (messages: Message[]) => {
  const toolNames = new Map<string, string>();
  return messages.map((m) => {
    const images = messageImages(m);
    const toolName = m.role === "tool" && m.toolCallId ? toolNames.get(m.toolCallId) : undefined;
    for (const call of m.toolCalls ?? []) toolNames.set(call.id, call.name);
    return {
      role: m.role,
      content: m.content,
      ...(images.length ? { images: images.map((image) => image.data) } : {}),
      ...(toolName ? { tool_name: toolName } : {}),
      ...(m.toolCalls?.length
        ? {
            tool_calls: m.toolCalls.map((call) => ({ function: { name: call.name, arguments: call.arguments } })),
          }
        : {}),
    };
  });
};

const parseToolCalls = (data: OllamaChatResponse): ToolCall[] | undefined =>
  data.message?.tool_calls?.map(({ function: call }) => ({
    id: crypto.randomUUID(),
    name: call.name,
    arguments: call.arguments,
  }));

const formatTools = (tools: ToolDef[]) =>
  tools.map((t) => ({
    type: "function" as const,
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));

export const createOllama = (config: OllamaConfig): AiProvider => {
  const baseUrl = (config.baseUrl ?? "http://localhost:11434").replace(/\/$/, "");
  const defaultModel = config.defaultModel ?? "llama3";
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(config.key ? { Authorization: `Bearer ${config.key}` } : {}),
  };

  const chat = async (opts: ChatOptions): Promise<ChatResponse> => {
    const body: Record<string, unknown> = {
      model: opts.model ?? defaultModel,
      messages: formatMessages(opts.messages),
      stream: false,
    };
    if (opts.tools?.length) body.tools = formatTools(opts.tools);
    if (opts.jsonMode) body.format = "json";

    const res = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: opts.signal,
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(
        `Ollama chat request failed (HTTP ${res.status}): ${text}. Is Ollama running at ${baseUrl}? Start it with 'ollama serve'.`,
      );
    }

    const data = (await res.json()) as OllamaChatResponse;

    const toolCalls = parseToolCalls(data);

    return {
      content: data.message?.content ?? "",
      toolCalls: toolCalls?.length ? toolCalls : undefined,
      usage:
        data.prompt_eval_count != null
          ? { promptTokens: data.prompt_eval_count, completionTokens: data.eval_count ?? 0 }
          : undefined,
      model: data.model ?? opts.model ?? defaultModel,
    };
  };

  const chatStream = async function* (opts: ChatOptions): AsyncGenerator<StreamChunk> {
    const body: Record<string, unknown> = {
      model: opts.model ?? defaultModel,
      messages: formatMessages(opts.messages),
      stream: true,
    };
    if (opts.jsonMode) body.format = "json";
    if (opts.tools?.length) body.tools = formatTools(opts.tools);

    const res = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: opts.signal,
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(
        `Ollama stream request failed (HTTP ${res.status}): ${text}. Is Ollama running at ${baseUrl}? Start it with 'ollama serve'.`,
      );
    }

    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const lines = buffer.split("\n");
        buffer = done ? "" : lines.pop()!;

        for (const line of lines) {
          if (!line.trim()) continue;
          const data = JSON.parse(line) as OllamaChatResponse;
          if (data.message?.content) yield { type: "text", content: data.message.content };
          for (const toolCall of parseToolCalls(data) ?? []) yield { type: "tool_call", toolCall };
          if (data.done) {
            yield data.done_reason === "length" ? { type: "done", stopReason: "max_tokens" } : { type: "done" };
            return;
          }
        }
        if (done) break;
      }
      yield { type: "done" };
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  };

  const embed = async (opts: EmbedOptions): Promise<EmbedResponse> => {
    const inputs = Array.isArray(opts.input) ? opts.input : [opts.input];
    const embeddings: number[][] = [];

    for (const input of inputs) {
      const res = await fetch(`${baseUrl}/api/embeddings`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: opts.model ?? defaultModel,
          prompt: input,
        }),
      });

      if (!res.ok) {
        const text = await res.text();
        throw new Error(
          `Ollama embeddings request failed (HTTP ${res.status}): ${text}. Is Ollama running at ${baseUrl}? Start it with 'ollama serve'.`,
        );
      }

      const data = (await res.json()) as OllamaEmbedResponse;
      embeddings.push(data.embedding);
    }

    return { embeddings };
  };

  return { name: "ollama", chat, chatStream, embed };
};
