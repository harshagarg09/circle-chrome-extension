import { describe, expect, it } from "vitest";
import { actionIds, domainOf, isOnVoice, telemetryEvents, waitlistRequest } from "../src";

describe("waitlistRequest", () => {
  it("normalises email", () => {
    const r = waitlistRequest.parse({ email: "  Maya@Uni.EDU " });
    expect(r.email).toBe("maya@uni.edu");
  });
  it("rejects a bad email", () => {
    expect(waitlistRequest.safeParse({ email: "nope" }).success).toBe(false);
  });
});

describe("voice", () => {
  it("accepts calm text", () => expect(isOnVoice("Saved to Thesis.")).toBe(true));
  it("rejects exclamation marks", () => expect(isOnVoice("Saved!")).toBe(false));
  it("rejects emoji", () => expect(isOnVoice("Saved \u{1F389}")).toBe(false));
});

describe("telemetry", () => {
  it("never declares content fields", () => {
    const banned = ["text", "title", "url", "content", "html"];
    for (const props of Object.values(telemetryEvents)) {
      for (const p of props) expect(banned).not.toContain(p);
    }
  });
  it("reduces URLs to domains", () => {
    expect(domainOf("https://www.sciencenotes.org/a/b?c=1")).toBe("sciencenotes.org");
    expect(domainOf("not a url")).toBeNull();
  });
});

describe("actions", () => {
  it("has the 7 version 1 actions", () => expect(actionIds).toHaveLength(7));
});
