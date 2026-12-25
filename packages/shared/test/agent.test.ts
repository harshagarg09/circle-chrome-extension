import { describe, expect, it } from "vitest";
import { AGENT_TOOLS, agentLog, calculate, checkSearchQuery, convertCurrency, daysBetween, findOnPage, runAgent, ToolError, type AgentEvent, type StepReply } from "../src/agent";

describe("calculate", () => {
  it("does the assignment's example exactly: the sum of e^x over the first 6 Fibonacci numbers", () => {
    const want = Math.exp(1) + Math.exp(1) + Math.exp(2) + Math.exp(3) + Math.exp(5) + Math.exp(8);
    expect(calculate("sum(exp(fib(1)), exp(fib(2)), exp(fib(3)), exp(fib(4)), exp(fib(5)), exp(fib(6)))").result).toBeCloseTo(want, 9);
    expect(calculate("exp(1)+exp(1)+exp(2)+exp(3)+exp(5)+exp(8)").result).toBeCloseTo(3162.2823, 3);
  });
  it("follows the usual order of operations", () => {
    expect(calculate("2 + 3 * 4").result).toBe(14);
    expect(calculate("-2^2").result).toBe(-4);
    expect(calculate("2^3^2").result).toBe(512);
    expect(calculate("(1,299 * 3) × 0.82").result).toBeCloseTo(3195.54, 2);
    expect(calculate("round(10 / 3, 2) + pi - pi").result).toBe(3.33);
  });
  it("explains what's wrong, so the model can fix its call", () => {
    expect(() => calculate("2 +")).toThrow(/ends too early at position 4/);
    expect(() => calculate("sin(1)")).toThrow(/Unknown function "sin". Use one of: exp, ln/);
    expect(() => calculate("1 / 0")).toThrow(/Division by zero/);
    expect(() => calculate("(1 + 2")).toThrow(/Missing '\)'/);
    expect(() => calculate("price * 2")).toThrow(/Unknown name "price"/);
    expect(() => calculate("")).toThrow(ToolError);
  });
  it("never runs code", () => {
    expect(() => calculate("constructor.constructor('alert(1)')()")).toThrow(ToolError);
  });
});

describe("days_between", () => {
  it("counts from today by default, with weekdays", () => {
    expect(daysBetween({ from: "2026-12-26", to: "2027-03-31" }, "2026-12-26")).toMatchObject({ days: 95, from_weekday: "Saturday", to_weekday: "Wednesday" });
    expect(daysBetween({ from: "2027-01-01" }, "2026-12-26").days).toBe(-6);
  });
  it("refuses dates it can't read, saying the format", () => {
    expect(() => daysBetween({ from: "31/03/2027" }, "2026-12-26")).toThrow(/YYYY-MM-DD/);
    expect(() => daysBetween({ from: "2027-02-30" }, "2026-12-26")).toThrow(/isn't a real date/);
  });
});

describe("convert_currency", () => {
  const fake = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  it("converts at the published rate", async () => {
    let asked = "";
    const f = (async (u: string) => ((asked = u), new Response(JSON.stringify({ rate: 0.0117, date: "2026-12-24" })))) as unknown as typeof fetch;
    expect(await convertCurrency({ amount: "1,299", from: "inr", to: "USD" }, f)).toMatchObject({ amount: 1299, from: "INR", to: "USD", result: 15.2, date: "2026-12-24" });
    expect(asked).toBe("https://api.frankfurter.dev/v2/rate/INR/USD");
  });
  it("says what to fix", async () => {
    await expect(convertCurrency({ amount: 5, from: "rupees", to: "USD" }, fake(200, {}))).rejects.toThrow(/three-letter currency code/);
    await expect(convertCurrency({ amount: 5, from: "ABC", to: "USD" }, fake(422, { message: "invalid currency: ABC" }))).rejects.toThrow(/invalid currency: ABC/);
    await expect(convertCurrency({ amount: 5, from: "INR", to: "USD" }, (async () => Promise.reject(new Error("offline"))) as unknown as typeof fetch)).rejects.toThrow(/Couldn't reach/);
  });
});

describe("find_on_page and search_web", () => {
  it("finds lines anywhere on the page", () => {
    const page = "Order summary\nSubtotal ₹2,598\nRefunds: within 7 days\nTotal ₹2,798";
    expect(findOnPage({ query: "refund" }, page).matches[0]).toContain("Refunds: within 7 days");
    expect(() => findOnPage({ query: "warranty" }, page)).toThrow(/Nothing on this page matches "warranty"/);
  });
  it("keeps personal details out of web searches", () => {
    expect(checkSearchQuery("IndiGo BluChip redeem flights Goa")).toBe("IndiGo BluChip redeem flights Goa");
    expect(checkSearchQuery("best phones under 30000 rupees 2026")).toContain("30000");
    expect(() => checkSearchQuery("BluChip balance for 014671425")).toThrow(/remove "014671425"/);
    expect(() => checkSearchQuery("flights for maya@example.com")).toThrow(/remove "maya@example.com"/);
    expect(() => checkSearchQuery("PNR AB12C34 status")).toThrow(/remove "AB12C34"/);
  });
});

describe("the loop", () => {
  it("sends the whole conversation every step, runs tools, and stops at the answer", async () => {
    const seen: number[] = [];
    const replies: StepReply[] = [
      { stop: "tool_use", content: [{ type: "text", text: "I'll work it out." }, { type: "tool_use", id: "t1", name: "calculate", input: { expression: "2+" } }] },
      { stop: "tool_use", content: [{ type: "tool_use", id: "t2", name: "calculate", input: { expression: "2+2" } }] },
      { stop: "end_turn", content: [{ type: "text", text: "It's 4." }] },
    ];
    const events: AgentEvent[] = [];
    const { answer, turns } = await runAgent({
      step: async (t) => (seen.push(t.length), replies[seen.length - 1]!),
      runTool: async (_n, input) => calculate(String(input.expression)),
      onEvent: (e) => events.push(e),
    });
    expect(answer).toBe("It's 4.");
    expect(seen).toEqual([0, 2, 4]); // each step carries every earlier reply and tool result
    expect(turns[1]).toMatchObject({ role: "user", content: [{ tool_use_id: "t1", is_error: true }] });
    expect(events.filter((e) => e.type === "tool_result").map((e) => (e as { ok: boolean }).ok)).toEqual([false, true]);
    const log = agentLog("What is 2+2?", events);
    expect(log).toContain('Tool call: `calculate({"expression":"2+"})`');
    expect(log).toContain("Tool error:");
    expect(log).toContain("### Answer (after 3 steps)");
  });
  it("gives up politely after the step limit", async () => {
    const r = await runAgent({
      step: async () => ({ stop: "tool_use", content: [{ type: "tool_use", id: "x", name: "calculate", input: { expression: "1" } }] }),
      runTool: async () => 1,
      maxSteps: 2,
    });
    expect(r.answer).toMatch(/couldn't finish/);
  });
  it("every tool has a name, a description and a schema with required fields", () => {
    expect(AGENT_TOOLS.map((t) => t.name)).toEqual(["calculate", "days_between", "convert_currency", "find_on_page", "search_web"]);
    for (const t of AGENT_TOOLS) {
      expect(t.description.length).toBeGreaterThan(40);
      expect(t.input_schema.required.every((r) => r in t.input_schema.properties)).toBe(true);
    }
  });
});
