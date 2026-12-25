import type { AgentBlock, AgentTurn, StepReply, ToolSpec } from "@circle/shared/agent";
import type { AiRunRequest, WebSource } from "@circle/shared/ai";
import { readSse } from "@circle/shared/sse";

export interface Usage {
  /** All input tokens, cached or not. */
  inputTokens: number;
  outputTokens: number;
  /** Of the input: read from the prompt cache, and written to it (they cost differently). */
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  /** Why the model stopped ("end_turn", "max_tokens", "refusal"...), when the provider says. */
  stopReason?: string;
}

export interface ModelCall {
  model: string;
  system: string;
  user: string;
  image?: string;
  maxTokens: number;
  /** The original request; the mock provider uses it to give realistic answers. */
  request: AiRunRequest;
  signal?: AbortSignal;
  /** Let the model search the web: at most this many searches, near this time zone. */
  webSearch?: { maxUses: number; timeZone?: string };
}

/** What a model does besides writing: starting a web search, citing a web page. */
export type ToolEvent = { type: "searching" } | ({ type: "source" } & WebSource);

/** A model provider streams text and reports usage at the end. */
export interface Provider {
  readonly name: string;
  /** Model ids to use instead of the defaults (a gateway may name Claude models differently). */
  readonly models?: { fast: string; strong: string };
  stream(call: ModelCall, onText: (text: string) => void, onTool?: (e: ToolEvent) => void): Promise<Usage>;
  /** One agent step: the whole conversation in, the model's next reply out (text streamed as it comes). */
  agentStep?(call: AgentCall, onText: (text: string) => void): Promise<StepReply & { usage: Usage }>;
}

export interface AgentCall {
  model: string;
  system: string;
  /** The first question, as Circle writes it from the selection and page. */
  user: string;
  /** Everything since: the model's replies and the tool results. */
  turns: AgentTurn[];
  tools: ToolSpec[];
  maxTokens: number;
  signal?: AbortSignal;
  /** The original request; the stand-in model reads the question from it. */
  request: AiRunRequest;
}

export class ProviderError extends Error {
  constructor(
    readonly code: "rate_limited" | "overloaded" | "bad_request" | "unavailable",
    message: string,
  ) {
    super(message);
  }
}

/** Claude through the Messages API, streamed. */
/**
 * Thinking settings per model. Claude 5-series models think by default, and thinking counts
 * toward max_tokens: left alone, it can use the whole budget and cut the visible answer off.
 * - Haiku (quick answers): thinking off. Haiku accepts "disabled" at high effort or below.
 * - Sonnet (long pages, charts, follow-ups): thinking can't be turned off, so it runs at low
 *   effort with extra room in max_tokens for it.
 */
export function thinkingFor(model: string, answerTokens: number): Record<string, unknown> {
  if (/haiku/i.test(model)) return { max_tokens: answerTokens, thinking: { type: "disabled" } };
  if (/sonnet|opus/i.test(model)) return { max_tokens: answerTokens + 4000, output_config: { effort: "low" } };
  return { max_tokens: answerTokens };
}

export interface AnthropicOptions {
  /**
   * Another endpoint that speaks Anthropic's Messages API, for testing on your own computer
   * (for example OpenCode's: https://opencode.ai/inference/go/anthropic). Production uses Anthropic directly.
   */
  baseUrl?: string;
  models?: { fast: string; strong: string };
}

export const ANTHROPIC_URL = "https://api.anthropic.com";

export class AnthropicProvider implements Provider {
  readonly name = "anthropic";
  readonly models?: { fast: string; strong: string };
  private readonly baseUrl: string;
  constructor(
    private readonly apiKey: string,
    private readonly fetchFn: typeof fetch = fetch,
    opts: AnthropicOptions = {},
  ) {
    this.baseUrl = (opts.baseUrl ?? ANTHROPIC_URL).replace(/\/+$/, "");
    this.models = opts.models;
  }

  async stream(call: ModelCall, onText: (text: string) => void, onTool?: (e: ToolEvent) => void): Promise<Usage> {
    const content: unknown[] = [];
    if (call.image) {
      const m = call.image.match(/^data:(image\/[a-z]+);base64,(.*)$/);
      if (m) content.push({ type: "image", source: { type: "base64", media_type: m[1], data: m[2] } });
    }
    content.push({ type: "text", text: call.user });

    const gateway = this.baseUrl !== ANTHROPIC_URL;
    const request = (search: boolean) =>
      this.fetchFn(`${this.baseUrl}/v1/messages`, {
        method: "POST",
        signal: call.signal,
        headers: {
          "content-type": "application/json",
          "x-api-key": this.apiKey,
          "anthropic-version": "2023-06-01",
          // Gateways take the key as a bearer token, and OpenCode asks for one session id per conversation.
          ...(gateway ? { authorization: `Bearer ${this.apiKey}`, "x-opencode-session": crypto.randomUUID() } : {}),
        },
        body: JSON.stringify({
          model: call.model,
          ...thinkingFor(call.model, call.maxTokens),
          stream: true,
          // The system prompt never changes, so it is cached (cache reads cost a tenth of input).
          system: [{ type: "text", text: call.system, cache_control: { type: "ephemeral" } }],
          messages: [{ role: "user", content }],
          ...(search && call.webSearch ? { tools: [webSearchTool(call.webSearch)] } : {}),
        }),
      });

    let res = await request(true);
    // An endpoint without Anthropic's server tools (a testing gateway, say) refuses the request:
    // answer without searching rather than not at all.
    if (res.status === 400 && call.webSearch) res = await request(false);

    if (!res.ok || !res.body) {
      const code = res.status === 429 ? "rate_limited" : res.status === 529 ? "overloaded" : res.status === 400 ? "bad_request" : "unavailable";
      throw new ProviderError(code, `Model request failed (${res.status}).`);
    }

    const usage: Usage = { inputTokens: 0, outputTokens: 0 };
    for await (const evt of readSse(res.body)) {
      const data = safeJson(evt.data) as Record<string, any> | null;
      if (!data) continue;
      if (data.type === "message_start") {
        const u = data.message?.usage ?? {};
        usage.inputTokens = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
        usage.cacheReadTokens = u.cache_read_input_tokens ?? 0;
        usage.cacheWriteTokens = u.cache_creation_input_tokens ?? 0;
      } else if (data.type === "content_block_delta" && data.delta?.type === "text_delta") {
        onText(String(data.delta.text ?? ""));
      } else if (data.type === "content_block_start" && data.content_block?.type === "server_tool_use" && data.content_block?.name === "web_search") {
        onTool?.({ type: "searching" });
      } else if (data.type === "content_block_delta" && data.delta?.type === "citations_delta") {
        const c = data.delta.citation ?? {};
        if (c.type === "web_search_result_location" && typeof c.url === "string") onTool?.({ type: "source", url: c.url, title: String(c.title ?? c.url) });
      } else if (data.type === "message_delta") {
        usage.outputTokens = data.usage?.output_tokens ?? usage.outputTokens;
        if (typeof data.delta?.stop_reason === "string") usage.stopReason = data.delta.stop_reason;
      } else if (data.type === "error") {
        throw new ProviderError("unavailable", data.error?.message ?? "Model error.");
      }
    }
    return usage;
  }

  async agentStep(call: AgentCall, onText: (text: string) => void): Promise<StepReply & { usage: Usage }> {
    const gateway = this.baseUrl !== ANTHROPIC_URL;
    const res = await this.fetchFn(`${this.baseUrl}/v1/messages`, {
      method: "POST",
      signal: call.signal,
      headers: {
        "content-type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
        ...(gateway ? { authorization: `Bearer ${this.apiKey}`, "x-opencode-session": crypto.randomUUID() } : {}),
      },
      body: JSON.stringify({
        model: call.model,
        ...thinkingFor(call.model, call.maxTokens),
        stream: true,
        system: [{ type: "text", text: call.system, cache_control: { type: "ephemeral" } }],
        tools: call.tools,
        messages: [{ role: "user", content: call.user }, ...call.turns],
      }),
    });
    if (!res.ok || !res.body) {
      const code = res.status === 429 ? "rate_limited" : res.status === 529 ? "overloaded" : res.status === 400 ? "bad_request" : "unavailable";
      throw new ProviderError(code, `Model request failed (${res.status}).`);
    }
    // Rebuild the reply block by block, exactly, because the next step sends it back.
    const blocks: (AgentBlock & { _json?: string })[] = [];
    const usage: Usage = { inputTokens: 0, outputTokens: 0 };
    let stop = "end_turn";
    for await (const evt of readSse(res.body)) {
      const data = safeJson(evt.data) as Record<string, any> | null;
      if (!data) continue;
      if (data.type === "message_start") {
        const u = data.message?.usage ?? {};
        usage.inputTokens = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
        usage.cacheReadTokens = u.cache_read_input_tokens ?? 0;
        usage.cacheWriteTokens = u.cache_creation_input_tokens ?? 0;
      } else if (data.type === "content_block_start") {
        const b = data.content_block ?? {};
        if (b.type === "text") blocks[data.index] = { type: "text", text: String(b.text ?? "") };
        else if (b.type === "tool_use") blocks[data.index] = { type: "tool_use", id: String(b.id), name: String(b.name), input: {}, _json: "" };
        else if (b.type === "thinking") blocks[data.index] = { type: "thinking", thinking: String(b.thinking ?? ""), signature: String(b.signature ?? "") };
        else if (b.type === "redacted_thinking") blocks[data.index] = { type: "redacted_thinking", data: String(b.data ?? "") };
      } else if (data.type === "content_block_delta") {
        const b = blocks[data.index];
        const d = data.delta ?? {};
        if (b?.type === "text" && d.type === "text_delta") {
          b.text += String(d.text ?? "");
          onText(String(d.text ?? ""));
        } else if (b?.type === "tool_use" && d.type === "input_json_delta") b._json += String(d.partial_json ?? "");
        else if (b?.type === "thinking" && d.type === "thinking_delta") b.thinking += String(d.thinking ?? "");
        else if (b?.type === "thinking" && d.type === "signature_delta") b.signature += String(d.signature ?? "");
      } else if (data.type === "content_block_stop") {
        const b = blocks[data.index];
        if (b?.type === "tool_use") {
          const parsed = b._json ? safeJson(b._json) : {};
          b.input = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
          delete b._json;
        }
      } else if (data.type === "message_delta") {
        usage.outputTokens = data.usage?.output_tokens ?? usage.outputTokens;
        if (typeof data.delta?.stop_reason === "string") stop = usage.stopReason = data.delta.stop_reason;
      } else if (data.type === "error") {
        throw new ProviderError("unavailable", data.error?.message ?? "Model error.");
      }
    }
    return { content: blocks.filter(Boolean), stop, usage };
  }
}

/**
 * Anthropic's web search, run on Anthropic's side. The basic version: the newer ones filter
 * results by running code, which isn't covered by zero data retention by default.
 */
export function webSearchTool(opts: { maxUses: number; timeZone?: string }) {
  return {
    type: "web_search_20250305",
    name: "web_search",
    max_uses: opts.maxUses,
    ...(opts.timeZone ? { user_location: { type: "approximate", timezone: opts.timeZone } } : {}),
  };
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

export { readSse } from "@circle/shared/sse";
