import { describe, expect, it } from "vitest";
import { skillMatches } from "@circle/shared/skill-match";
import { asSkill } from "../src/background/skills";

const good = {
  id: "sk_seed000000000001",
  recipe: { format: 1, name: "Job post to tracker row", description: "", instruction: "Make a table with one row.", output: "table", sites: ["linkedin.com"], types: [] },
  author: "Circle",
  verified: true,
  listing: "listed",
  installs: 3,
  version: 1,
  updatedAt: "2026-12-08T00:00:00.000Z",
};

describe("skills on the device", () => {
  it("keeps a well-formed skill from the API", () => {
    expect(asSkill(good)?.id).toBe(good.id);
  });

  it("drops anything odd rather than running it", () => {
    expect(asSkill(null)).toBeNull();
    expect(asSkill({ ...good, id: "sk_short" })).toBeNull();
    expect(asSkill({ ...good, recipe: { ...good.recipe, output: "script" } })).toBeNull();
    expect(asSkill({ ...good, recipe: { ...good.recipe, instruction: "x".repeat(1501) } })).toBeNull();
    expect(asSkill({ ...good, recipe: { ...good.recipe, sites: [42] } })).toBeNull();
    expect(asSkill({ ...good, verified: "yes" })).toBeNull();
  });

  it("matches a skill to its site and subdomains, and to the kinds of selection it's for", () => {
    expect(skillMatches(good.recipe, "www.linkedin.com", "text")).toBe("site");
    expect(skillMatches(good.recipe, "in.linkedin.com", "text")).toBe("site");
    expect(skillMatches(good.recipe, "notlinkedin.com", "text")).toBeNull();
    expect(skillMatches({ sites: [], types: ["email"] }, "mail.google.com", "email")).toBe("any");
    expect(skillMatches({ sites: [], types: ["email"] }, "mail.google.com", "table")).toBeNull();
  });
});
