import { describe, expect, it } from "vitest";
import { hostMatches, isBlockedHost } from "../src/config";
import { orbSvg } from "../src/character/orb-svg";

describe("close-my-eyes list", () => {
  it("matches wildcard subdomains", () => {
    expect(hostMatches("my.1password.com", "*.1password.com")).toBe(true);
    expect(hostMatches("1password.com", "*.1password.com")).toBe(true);
    expect(hostMatches("not1password.com", "*.1password.com")).toBe(false);
  });
  it("matches trailing wildcards", () => {
    expect(hostMatches("mychart.example-health.org", "mychart.*")).toBe(true);
  });
  it("blocks banks and password managers, not normal sites", () => {
    expect(isBlockedHost("netbanking.hdfcbank.com")).toBe(true);
    expect(isBlockedHost("www.chase-bank.com")).toBe(true);
    expect(isBlockedHost("vault.bitwarden.com")).toBe(true);
    expect(isBlockedHost("sciencenotes.org")).toBe(false);
    expect(isBlockedHost("mail.google.com")).toBe(false);
  });
  it("honours user additions", () => {
    expect(isBlockedHost("intranet.corp.com", ["intranet.corp.com"])).toBe(true);
  });
});

describe("orb", () => {
  it("uses big eyes and no blush when small", () => {
    const svg = orbSvg({ size: 16 });
    expect(svg).toContain('rx="13"');
    expect(svg).not.toContain("FFC2D0");
  });
  it("is grey with closed eyes when not looking", () => {
    const svg = orbSvg({ size: 64, mode: "notLooking" });
    expect(svg).toContain("#A9AEB8");
    expect(svg).toContain("q8 8 16 0");
  });
  it("draws only an outline when off", () => {
    expect(orbSvg({ size: 64, mode: "off" })).toContain("stroke-dasharray");
  });
});
