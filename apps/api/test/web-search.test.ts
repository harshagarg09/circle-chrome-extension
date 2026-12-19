import { describe, expect, it } from "vitest";
import type { AiRunRequest, AiStreamEvent } from "@circle/shared/ai";
import { runAction } from "../src/ai/gateway";
import { MockProvider } from "../src/ai/mock";
import { buildUserPrompt, canSearch, WEB_RULES } from "../src/ai/prompts";
import { AnthropicProvider, type ModelCall } from "../src/ai/providers";

const req = (over: Partial<AiRunRequest> = {}): AiRunRequest => ({
  action: "ask",
  question: "Can I book Goa flights with my BluChips?",
  selection: { type: "email", label: "Email", text: "IndiGo BluChip Membership No. 014671425 Balance 10609" },
  page: { title: "Your BluChip summary", url: "https://mail.google.com/", domain: "mail.google.com", headings: [] },
  now: { iso: "2026-12-08T22:00", timeZone: "Asia/Kolkata" },
  web: true,
  ...over,
});

const sse = (events: object[]) => events.map((d) => `event: ${(d as { type: string }).type}\ndata: ${JSON.stringify(d)}\n\n`).join("");

/** What Claude streams when it searches: a lead-in, the search, then a cited answer. */
const searchedStream = sse([
  { type: "message_start", message: { usage: { input_tokens: 50 } } },
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "I'll search for that." } },
  { type: "content_block_start", index: 1, content_block: { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: {} } },
  { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '{"query":"IndiGo BluChip redeem flights"}' } },
  { type: "content_block_start", index: 2, content_block: { type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: [] } },
  { type: "content_block_start", index: 3, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 3, delta: { type: "citations_delta", citation: { type: "web_search_result_location", url: "https://www.goindigo.in/bluchip.html", title: "IndiGo BluChip", cited_text: "Redeem BluChips" } } },
  { type: "content_block_delta", index: 3, delta: { type: "text_delta", text: "Yes. You have 10609 BluChips, and BluChips can be redeemed for IndiGo flights, including to Goa. Book on the IndiGo app or website and choose BluChips at payment." } },
  { type: "content_block_delta", index: 3, delta: { type: "citations_delta", citation: { type: "web_search_result_location", url: "https://www.goindigo.in/bluchip.html", title: "IndiGo BluChip" } } },
  { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 40 } },
  { type: "message_stop" },
]);

describe("web search", () => {
  it("is offered only for questions the user typed, when they allow it, and never for skills", () => {
    expect(canSearch(req())).toBe(true);
    expect(canSearch(req({ web: false }))).toBe(false);
    expect(canSearch(req({ web: undefined }))).toBe(false);
    expect(canSearch(req({ action: "summarize", question: undefined }))).toBe(false);
    expect(canSearch({ ...req(), skill: { name: "x", instruction: "y".repeat(10), output: "answer" } })).toBe(false);
  });

  it("tells the model to keep personal details out of search words", () => {
    const p = buildUserPrompt(req(), { webSearch: true });
    expect(p).toContain(WEB_RULES);
    expect(WEB_RULES).toMatch(/never contain personal details/);
    expect(WEB_RULES).toMatch(/membership/);
    expect(buildUserPrompt(req())).not.toContain("Web search:");
  });

  it("sends Anthropic's web search tool with a cap and the user's time zone", async () => {
    let body: any;
    const fakeFetch = (async (_u: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response(searchedStream, { status: 200 });
    }) as unknown as typeof fetch;
    const events: AiStreamEvent[] = [];
    await runAction(req(), new AnthropicProvider("k", fakeFetch), (e) => events.push(e));
    expect(body.tools).toEqual([{ type: "web_search_20250305", name: "web_search", max_uses: 3, user_location: { type: "approximate", timezone: "Asia/Kolkata" } }]);

    // "Searching" comes first, the lead-in is dropped, the answer streams, and sources come once each before done.
    const kinds = events.map((e) => e.event);
    expect(kinds[0]).toBe("status");
    expect(kinds.filter((k) => k === "status")).toHaveLength(1);
    const text = events.flatMap((e) => (e.event === "delta" ? [e.data.text] : [])).join("");
    expect(text.startsWith("Yes. You have 10609")).toBe(true);
    expect(text).not.toContain("I'll search");
    const sources = events.find((e) => e.event === "sources");
    expect(sources?.data).toEqual({ sources: [{ url: "https://www.goindigo.in/bluchip.html", title: "IndiGo BluChip" }] });
    expect(kinds.at(-1)).toBe("done");
    expect(kinds.indexOf("sources")).toBeLessThan(kinds.indexOf("done"));
  });

  it("leaves the tool out when search isn't allowed", async () => {
    let body: any;
    const fakeFetch = (async (_u: string, init: RequestInit) => {
      body = JSON.parse(String(init.body));
      return new Response(sse([{ type: "content_block_delta", delta: { type: "text_delta", text: "An answer from the page alone, long enough to stream." } }]), { status: 200 });
    }) as unknown as typeof fetch;
    await runAction(req({ web: false }), new AnthropicProvider("k", fakeFetch), () => undefined);
    expect(body.tools).toBeUndefined();
  });

  it("answers without searching on an endpoint that doesn't support it", async () => {
    const bodies: any[] = [];
    const fakeFetch = (async (_u: string, init: RequestInit) => {
      const b = JSON.parse(String(init.body));
      bodies.push(b);
      if (b.tools) return new Response('{"error":{"message":"tools not supported"}}', { status: 400 });
      return new Response(sse([{ type: "content_block_delta", delta: { type: "text_delta", text: "An answer from the page alone, long enough to stream." } }]), { status: 200 });
    }) as unknown as typeof fetch;
    const events: AiStreamEvent[] = [];
    await runAction(req(), new AnthropicProvider("k", fakeFetch, { baseUrl: "https://gateway.example/anthropic" }), (e) => events.push(e));
    expect(bodies).toHaveLength(2);
    expect(bodies[1].tools).toBeUndefined();
    expect(events.at(-1)?.event).toBe("done");
  });

  it("ignores sources that aren't web pages", async () => {
    const provider = {
      name: "fake",
      async stream(_c: ModelCall, onText: (t: string) => void, onTool?: (e: any) => void) {
        onTool?.({ type: "searching" });
        onTool?.({ type: "source", url: "javascript:alert(1)", title: "bad" });
        onTool?.({ type: "source", url: "https://ok.example/a", title: "ok" });
        onText("An answer that is long enough to be streamed to the user.");
        return { inputTokens: 1, outputTokens: 1 };
      },
    };
    const events: AiStreamEvent[] = [];
    await runAction(req(), provider, (e) => events.push(e));
    expect(events.find((e) => e.event === "sources")?.data).toEqual({ sources: [{ url: "https://ok.example/a", title: "ok" }] });
  });

  it("the stand-in model searches on follow-ups, so the whole flow runs without a key", async () => {
    const events: AiStreamEvent[] = [];
    await runAction(req({ previousAnswer: "You have 10609 BluChips." }), new MockProvider(0), (e) => events.push(e));
    expect(events[0]?.event).toBe("status");
    expect(events.some((e) => e.event === "sources")).toBe(true);
    expect(events.flatMap((e) => (e.event === "delta" ? [e.data.text] : [])).join("")).not.toContain("Let me look");
  });
});
