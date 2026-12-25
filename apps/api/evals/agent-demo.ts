import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AGENT_TOOLS, agentLog, calculate, convertCurrency, daysBetween, findOnPage, runAgent, ToolError, type AgentEvent } from "@circle/shared/agent";
import { MODELS, type AiRunRequest } from "@circle/shared/ai";
import { AGENT_SYSTEM, agentUserPrompt, searchWeb } from "../src/ai/agent";
import { MockProvider } from "../src/ai/mock";
import { AnthropicProvider, type Provider } from "../src/ai/providers";

/**
 * Runs Circle's agent on a few real-life examples, exactly as the extension does (same
 * prompt, tools and loop), and writes each run's full log to agent-logs/.
 *
 *   ANTHROPIC_API_KEY=… pnpm agent:demo
 *
 * Without a key it uses the stand-in model and writes to agent-logs/stand-in/ instead.
 */
const key = process.env.ANTHROPIC_API_KEY;
const provider: Provider = key ? new AnthropicProvider(key, fetch, { baseUrl: process.env.AI_BASE_URL || undefined }) : new MockProvider(0);
const model = key ? (process.env.AGENT_MODEL ?? MODELS.fast) : "mock";
const NOW = { iso: "2026-12-26T10:30", timeZone: "Asia/Kolkata" };

interface Example {
  slug: string;
  title: string;
  question: string;
  page: { title: string; url: string; text: string };
  /** What the user circled: a part of the page text. */
  selected: string;
}

const examples: Example[] = [
  {
    slug: "01-fibonacci",
    title: "A calculation a model gets wrong on its own",
    question: "Calculate the sum of the exponential values of the first 6 Fibonacci numbers.",
    page: {
      title: "Fibonacci numbers, explained",
      url: "https://maths.example.org/fibonacci",
      text: "Fibonacci numbers, explained\nThe Fibonacci sequence starts 1, 1, 2, 3, 5, 8, 13: each number is the sum of the two before it.\nIt appears in sunflower seeds and pine cones.",
    },
    selected: "The Fibonacci sequence starts 1, 1, 2, 3, 5, 8, 13: each number is the sum of the two before it.",
  },
  {
    slug: "02-price-in-dollars",
    title: "Shopping: today's exchange rate plus tax",
    question: "What is this in US dollars today, and what would 3 of them cost in rupees with 18% GST added?",
    page: {
      title: "boAt Rockerz 450 Bluetooth headphones",
      url: "https://shop.example.in/boat-rockerz-450",
      text: "boAt Rockerz 450 Bluetooth headphones\nPrice: ₹1,299 (excluding GST)\nIn stock. Free delivery by Monday.\nReturns: 7 days.",
    },
    selected: "boAt Rockerz 450 Bluetooth headphones. Price: ₹1,299 (excluding GST)",
  },
  {
    slug: "03-points-expiry",
    title: "An email: days left and what the points add up to",
    question: "How many days do I have before these expire, and how many points would I have if I earn 500 more each month until then?",
    page: {
      title: "Your BluChip summary - Gmail",
      url: "https://mail.google.com/mail/u/0/#inbox/abc",
      text: "Your BluChip summary\nHi Maya, your BluChip balance is 10,609.\n6,200 BluChips expire on 2027-03-31. Use them on any IndiGo flight.\nThank you for flying with us.",
    },
    selected: "Your BluChip balance is 10,609. 6,200 BluChips expire on 2027-03-31.",
  },
  {
    slug: "04-find-on-page",
    title: "The answer is elsewhere on the page",
    question: "Can I return this if it doesn't fit, and how long do I have?",
    page: {
      title: "Running shoes - Product page",
      url: "https://shop.example.in/running-shoes",
      text:
        "Lightweight running shoes\nPrice ₹3,499\nColours: black, blue\nSizes 6 to 11\n" +
        "Customer questions\nShipping: 2 to 4 days.\nReturns and exchanges: you can return or exchange shoes within 10 days of delivery if unworn, with the box.\nWarranty: 6 months against manufacturing defects.",
    },
    selected: "Lightweight running shoes. Price ₹3,499. Sizes 6 to 11",
  },
  {
    slug: "05-search-web",
    title: "A fact that changes: search the web, with no personal details",
    question: "Can I use these BluChips to book a flight to Goa, and is there anything new about BluChip redemption this month?",
    page: {
      title: "Your BluChip summary - Gmail",
      url: "https://mail.google.com/mail/u/0/#inbox/abc",
      text: "Your BluChip summary\nHi Maya, IndiGo BluChip membership no. 014671425.\nYour balance is 10,609 BluChips.",
    },
    selected: "IndiGo BluChip membership no. 014671425. Your balance is 10,609 BluChips.",
  },
];

function request(ex: Example): AiRunRequest {
  const url = new URL(ex.page.url);
  return {
    action: "ask",
    question: ex.question,
    selection: { type: "text", label: "Selection", text: ex.selected },
    page: { title: ex.page.title, url: ex.page.url, domain: url.hostname, headings: [] },
    now: NOW,
  };
}

async function runTool(name: string, input: Record<string, unknown>, ex: Example): Promise<unknown> {
  if (name === "calculate") return calculate(String(input.expression ?? ""));
  if (name === "days_between") return daysBetween(input, NOW.iso.slice(0, 10));
  if (name === "convert_currency") return convertCurrency(input, fetch);
  if (name === "find_on_page") return findOnPage(input, ex.page.text);
  if (name === "search_web") return searchWeb(input.query, NOW, provider);
  throw new ToolError(`There is no tool called "${name}".`);
}

const summary: { ex: Example; tools: string[]; steps: number; answer: string; file: string }[] = [];
const outDir = join(import.meta.dirname, key ? "../../../agent-logs" : "../../../agent-logs/stand-in");

describe(`agent demo (${key ? model : "stand-in model"})`, () => {
  for (const ex of examples) {
    it(ex.slug, { timeout: 180_000 }, async () => {
      const req = request(ex);
      const events: AgentEvent[] = [];
      const { answer } = await runAgent({
        step: (turns) =>
          provider.agentStep!({ model, system: AGENT_SYSTEM, user: agentUserPrompt(req), turns, tools: AGENT_TOOLS, maxTokens: 900, request: req }, () => undefined),
        runTool: (name, input) => runTool(name, input, ex),
        onEvent: (e) => events.push(e),
      });
      const tools = events.flatMap((e) => (e.type === "tool_call" ? [e.name] : []));
      const steps = events.filter((e) => e.type === "step").length;
      const file = `${ex.slug}.md`;
      mkdirSync(outDir, { recursive: true });
      const header = `# ${ex.title}\n\nModel: ${model} · run on ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC · tools used: ${tools.length ? tools.join(", ") : "none"}\n\n`;
      writeFileSync(join(outDir, file), `${header}${agentLog(ex.question, events, { page: ex.page.url, selection: ex.selected, model })}\n`);
      summary.push({ ex, tools, steps, answer, file });
      expect(answer.length).toBeGreaterThan(0);
    });
  }

  it("writes the index of examples and the tools each used", () => {
    const rows = summary.map((s) => `| [${s.ex.title}](${s.file}) | ${s.ex.question} | ${s.tools.length ? s.tools.map((t) => `\`${t}\``).join(", ") : "none"} | ${s.steps} |`);
    const md = `# Agent logs

Each file is one full run of Circle's agent: the question, the model's words at every step, each tool call with its input, each tool result (or error), and the final answer. Every step sent the whole conversation so far to the model.

Model: ${model}. Re-run with \`ANTHROPIC_API_KEY=… pnpm agent:demo\`.

| Example | Question | Tools the agent used | Steps |
|---|---|---|---|
${rows.join("\n")}

## The tools

${AGENT_TOOLS.map((t) => `- \`${t.name}\`: ${t.description}`).join("\n")}
`;
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "README.md"), md);
  });
});
