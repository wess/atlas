export type RpcId = string | number;

export type RpcWriter = (line: string) => void | Promise<void>;

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const isId = (value: unknown): value is RpcId =>
  typeof value === "string" || (typeof value === "number" && Number.isFinite(value));

export const writeMessage = (write: RpcWriter, message: object): void | Promise<void> =>
  write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);

export async function* readLines(input: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<string> {
  signal?.throwIfAborted();
  const reader = input.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const maxBytes = 1024 * 1024;
  let bytes = 0;
  let line = "";
  const cancel = () => void reader.cancel().catch(() => {});
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    while (true) {
      const { done, value } = await reader.read();
      signal?.throwIfAborted();
      if (done) {
        if (bytes) throw new Error("Incomplete stdio message");
        return;
      }
      let start = 0;
      while (start < value.length) {
        const end = value.indexOf(10, start);
        const part = value.subarray(start, end < 0 ? value.length : end);
        bytes += part.length;
        if (bytes > maxBytes) throw new Error("Stdio message exceeds 1 MiB");
        line += decoder.decode(part, { stream: end < 0 });
        if (end < 0) break;
        yield line;
        bytes = 0;
        line = "";
        start = end + 1;
      }
    }
  } finally {
    signal?.removeEventListener("abort", cancel);
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
