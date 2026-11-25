// Streaming turn for the live call. Anthropic is the default at low effort.
// Sonnet 5.5 has no separate fast speed mode, so effort "low" is the latency setting.
// OpenAI remains the fallback, with store false, matching the DRIVER path.
import { chooseProvider, DEFAULT_ANTHROPIC_MODEL, DEFAULT_OPENAI_MODEL, type LlmProvider } from "../driver.ts";
import type { Env } from "../env.ts";
import { logEvent } from "./log.ts";
import { VOICE_TOOL_SCHEMAS } from "./tools.ts";
import type { ChatMessage, ToolCall } from "./types.ts";

const ANTHROPIC_VERSION = "2026-10-21";

export interface StreamResult {
  text: string;
  toolCalls: ToolCall[];
  stop: "end" | "tool_use";
}

export interface StreamHooks {
  onText: (delta: string) => void;
  signal?: AbortSignal;
}

export function agentModel(env: Pick<Env, "AGENT_MODEL" | "OPENAI_MODEL">, provider: LlmProvider): string {
  if (provider === "openai") return env.OPENAI_MODEL?.trim() || DEFAULT_OPENAI_MODEL;
  return env.AGENT_MODEL?.trim() || DEFAULT_ANTHROPIC_MODEL;
}

export function agentAnthropicRequest(apiKey: string, model: string, system: string, messages: ChatMessage[]): { url: string; init: RequestInit } {
  return {
    url: "https://api.anthropic.com/v1/messages",
    init: {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": ANTHROPIC_VERSION,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        max_tokens: 400,
        stream: true,
        output_config: { effort: "low" },
        system,
        tools: VOICE_TOOL_SCHEMAS,
        messages,
      }),
    },
  };
}

function openAiMessages(messages: ChatMessage[]): unknown[] {
  const out: unknown[] = [];
  for (const message of messages) {
    if (typeof message.content === "string") {
      out.push({ role: message.role, content: message.content });
      continue;
    }
    if (message.role === "assistant") {
      const text = message.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("");
      const toolCalls = message.content
        .filter((part) => part.type === "tool_use")
        .map((part) => ({ id: part.id, type: "function", function: { name: part.name, arguments: JSON.stringify(part.input) } }));
      out.push({ role: "assistant", content: text || null, tool_calls: toolCalls });
      continue;
    }
    for (const part of message.content) out.push({ role: "tool", tool_call_id: part.tool_use_id, content: part.content });
  }
  return out;
}

export function agentOpenaiRequest(apiKey: string, model: string, system: string, messages: ChatMessage[]): { url: string; init: RequestInit } {
  return {
    url: "https://api.openai.com/v1/chat/completions",
    init: {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model,
        max_completion_tokens: 800,
        store: false,
        stream: true,
        messages: [{ role: "system", content: system }, ...openAiMessages(messages)],
        tools: VOICE_TOOL_SCHEMAS.map((tool) => ({
          type: "function",
          function: { name: tool.name, description: tool.description, parameters: tool.input_schema },
        })),
      }),
    },
  };
}

export async function readSse(body: ReadableStream<Uint8Array>, onData: (data: unknown) => void, signal?: AbortSignal): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const emit = (part: string) => {
    const raw = part
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .join("\n");
    if (!raw || raw === "[DONE]") return;
    onData(JSON.parse(raw));
  };
  try {
    for (;;) {
      if (signal?.aborted) {
        await reader.cancel();
        throw new DOMException("The operation was aborted", "AbortError");
      }
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split("\n\n");
      buffer = parts.pop() ?? "";
      for (const part of parts) emit(part);
    }
    if (buffer.trim()) emit(buffer);
  } finally {
    reader.releaseLock();
  }
}

function parseInput(raw: string): Record<string, unknown> {
  if (!raw.trim()) return {};
  try {
    const value = JSON.parse(raw) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function collectAnthropic(onText: (delta: string) => void, onDelta: () => void = () => {}): { push: (data: unknown) => void; result: () => StreamResult } {
  let text = "";
  const tools = new Map<number, { id: string; name: string; json: string }>();
  let stop: "end" | "tool_use" = "end";
  return {
    push(data: unknown) {
      const event = data as {
        type?: string;
        index?: number;
        content_block?: { type?: string; id?: string; name?: string };
        delta?: { type?: string; text?: string; partial_json?: string; stop_reason?: string };
      };
      if (event.type === "content_block_start" && event.content_block?.type === "tool_use") {
        tools.set(event.index ?? tools.size, { id: event.content_block.id ?? `tool_${tools.size}`, name: event.content_block.name ?? "", json: "" });
      }
      if (event.type === "content_block_delta" && event.delta?.type === "text_delta" && event.delta.text) {
        text += event.delta.text;
        onDelta();
        onText(event.delta.text);
      }
      if (event.type === "content_block_delta" && event.delta?.type === "input_json_delta") {
        onDelta();
        const tool = tools.get(event.index ?? 0);
        if (tool) tool.json += event.delta.partial_json ?? "";
      }
      if (event.type === "message_delta" && event.delta?.stop_reason === "tool_use") stop = "tool_use";
    },
    result() {
      const toolCalls = [...tools.values()].filter((tool) => tool.name).map((tool) => ({ id: tool.id, name: tool.name, input: parseInput(tool.json) }));
      return { text, toolCalls, stop: toolCalls.length ? "tool_use" : stop };
    },
  };
}

export function collectOpenai(onText: (delta: string) => void, onDelta: () => void = () => {}): { push: (data: unknown) => void; result: () => StreamResult } {
  let text = "";
  const tools = new Map<number, { id: string; name: string; json: string }>();
  let stop: "end" | "tool_use" = "end";
  return {
    push(data: unknown) {
      const choice = (data as { choices?: { delta?: { content?: string; tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[] }; finish_reason?: string | null }[] }).choices?.[0];
      if (!choice) return;
      if (choice.delta?.content) {
        text += choice.delta.content;
        onDelta();
        onText(choice.delta.content);
      }
      for (const call of choice.delta?.tool_calls ?? []) {
        onDelta();
        const index = call.index ?? 0;
        const current = tools.get(index) ?? { id: call.id ?? `tool_${index}`, name: "", json: "" };
        if (call.id) current.id = call.id;
        if (call.function?.name) current.name = call.function.name;
        if (call.function?.arguments) current.json += call.function.arguments;
        tools.set(index, current);
      }
      if (choice.finish_reason === "tool_calls") stop = "tool_use";
    },
    result() {
      const toolCalls = [...tools.values()].filter((tool) => tool.name).map((tool) => ({ id: tool.id, name: tool.name, input: parseInput(tool.json) }));
      return { text, toolCalls, stop: toolCalls.length ? "tool_use" : stop };
    },
  };
}

export async function streamAgentTurn(env: Env, system: string, messages: ChatMessage[], hooks: StreamHooks, fetchImpl: typeof fetch = fetch): Promise<StreamResult> {
  const provider = chooseProvider(env);
  const model = agentModel(env, provider);
  const apiKey = (provider === "anthropic" ? env.ANTHROPIC_API_KEY : env.OPENAI_API_KEY)?.trim() ?? "";
  if (!apiKey) throw new Error(provider === "openai" ? "openai_key_missing" : "anthropic_key_missing");
  const request = provider === "anthropic" ? agentAnthropicRequest(apiKey, model, system, messages) : agentOpenaiRequest(apiKey, model, system, messages);
  const started = Date.now();
  let marked = false;
  const mark = () => {
    if (marked) return;
    marked = true;
    logEvent("agent_first_token", { ms: Date.now() - started, provider });
  };
  const response = await fetchImpl(request.url, { ...request.init, signal: hooks.signal });
  if (!response.ok || !response.body) throw new Error(`${provider}_http_${response.status}`);
  const collector = provider === "anthropic" ? collectAnthropic(hooks.onText, mark) : collectOpenai(hooks.onText, mark);
  await readSse(response.body, (data) => collector.push(data), hooks.signal);
  return collector.result();
}
