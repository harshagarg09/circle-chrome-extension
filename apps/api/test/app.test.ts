import { describe, expect, it } from "vitest";
import { healthResponse, waitlistResponse } from "@circle/shared";
import { createApp } from "../src/app";
import { MemoryWaitlistStore } from "../src/stores";
import { MockProvider } from "../src/ai/mock";

// Test helper: response bodies are checked field by field below.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = (res: Response): Promise<any> => res.json();

function setup() {
  const store = new MemoryWaitlistStore();
  const app = createApp({ waitlist: store, allowedOrigins: ["https://circleme.ai"], ai: new MockProvider(0) });
  return { app, store };
}

const post = (app: ReturnType<typeof setup>["app"], body: unknown, origin = "https://circleme.ai") =>
  app.request("/waitlist", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("GET /health", () => {
  it("reports the service", async () => {
    const res = await setup().app.request("/health");
    expect(res.status).toBe(200);
    expect(healthResponse.parse(await res.json()).service).toBe("circle-api");
  });
});

describe("POST /waitlist", () => {
  it("adds a new email", async () => {
    const { app, store } = setup();
    const res = await post(app, { email: "Maya@Uni.edu", role: "Psychology student" });
    expect(res.status).toBe(201);
    expect(waitlistResponse.parse(await res.json()).created).toBe(true);
    expect(store.entries.get("maya@uni.edu")?.role).toBe("Psychology student");
  });

  it("is idempotent for a repeated email", async () => {
    const { app } = setup();
    await post(app, { email: "maya@uni.edu" });
    const res = await post(app, { email: "MAYA@uni.edu" });
    expect(res.status).toBe(200);
    expect((await json(res)).created).toBe(false);
  });

  it("rejects an invalid email with a calm message", async () => {
    const res = await post(setup().app, { email: "not-an-email" });
    expect(res.status).toBe(400);
    const body = await json(res);
    expect(body.error.code).toBe("invalid");
    expect(body.error.message).not.toContain("!");
  });

  it("rejects non-JSON bodies", async () => {
    const res = await post(setup().app, "email=x");
    expect(res.status).toBe(400);
  });

  it("allows the website origin and blocks others", async () => {
    const { app } = setup();
    const ok = await post(app, { email: "a@b.co" });
    expect(ok.headers.get("access-control-allow-origin")).toBe("https://circleme.ai");
    const other = await post(app, { email: "c@d.co" }, "https://evil.example");
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("unknown routes", () => {
  it("returns a JSON 404", async () => {
    const res = await setup().app.request("/nope");
    expect(res.status).toBe(404);
    expect((await json(res)).ok).toBe(false);
  });
});
