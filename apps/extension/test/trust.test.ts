import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { gmail, learnSignoff, mailAdapterFor } from "../src/adapters/mail";
import { CircleDb } from "../src/library/db";
import { blockSite, learnFact, listBlocked, listFacts, siteFromInput, forgetFact } from "../src/library/repo";

vi.mock("../src/background/ai", () => ({ installId: async () => "00000000-0000-4000-8000-000000000000" }));
const { sanitize } = await import("../src/background/telemetry");

describe("learning the user's sign-off", () => {
  it("finds the closing and the name the user writes", () => {
    expect(learnSignoff(["Hi Prof. Mehta,\nIs it all right?\nThanks,\nMaya"])).toEqual({ signoff: "Thanks,", name: "Maya" });
    expect(learnSignoff(["Sounds good.\n\nBest regards\nMaya Rao"])).toEqual({ signoff: "Best regards,", name: "Maya Rao" });
  });
  it("ignores quoted history and needs the same sign-off in most messages", () => {
    expect(learnSignoff(["Sure.\n\nOn Tue, Dec 1, Anita wrote:\n> Thanks,\n> Anita"])).toBeNull();
    expect(learnSignoff(["Thanks,\nMaya", "Cheers,\nMay", "Best,\nM. Rao"])).toBeNull();
    expect(learnSignoff(["Thanks,\nMaya", "Thanks,\nMaya", "Cheers,\nMaya"])).toEqual({ signoff: "Thanks,", name: "Maya" });
  });
  it("needs a real closing word and a name, not any last line", () => {
    expect(learnSignoff(["See you at 5\nRoom 214"])).toBeNull();
    expect(learnSignoff(["Thanks,\nsee you then"])).toBeNull();
  });
});

describe("Gmail adapter", () => {
  it("knows only real webmail hosts", () => {
    expect(mailAdapterFor("mail.google.com")?.name).toBe("Gmail");
    expect(mailAdapterFor("outlook.office.com")?.name).toBe("Outlook");
    expect(mailAdapterFor("mail.google.com.evil.example")).toBeNull();
  });
  it("reads the account from the tab title and the user's own messages", () => {
    document.title = "Chapter 2 - Maya@University.edu - Gmail";
    document.body.innerHTML = `
      <div class="adn"><span class="gD" email="maya@university.edu">Maya</span><div class="a3s">Thanks,<br>Maya</div></div>
      <div class="adn"><span class="gD" email="a.mehta@university.edu">Anita</span><div class="a3s">Best,<br>Anita</div></div>`;
    expect(gmail.accountEmail(document)).toBe("maya@university.edu");
    expect(gmail.myMessages(document, "maya@university.edu")).toHaveLength(1);
  });
  it("won't guess between two open drafts", async () => {
    document.body.innerHTML = `<div contenteditable="true" aria-label="Message Body"></div><div contenteditable="true" aria-label="Message Body"></div>`;
    for (const el of document.querySelectorAll("div")) el.getBoundingClientRect = () => ({ width: 100, height: 40 }) as DOMRect;
    expect(await gmail.insert(document, "Hi Anita,", null)).toBe(false);
  });
});

describe("usage stats carry no page content", () => {
  it("keeps only the event's allowed properties, short and plain", () => {
    const out = sanitize("action_chosen", { actionId: "explain", position: "1", text: "the user's email body", url: "https://x.example/secret?q=1" });
    expect(out).toEqual({ actionId: "explain", position: "1" });
  });
  it("reduces domains to a hostname", () => {
    expect(sanitize("error", { code: "network", domain: "https://www.mail.example.com/u/0/#inbox/abc" })).toEqual({ code: "network", domain: "mail.example.com" });
    expect(sanitize("circle_started", { method: "loop", domain: "not a url at all" })).toEqual({ method: "loop" });
  });
  it("caps strings and lists", () => {
    const out = sanitize("actions_offered", { actionIds: ["a".repeat(200), 5, "b"], ms: 12.7 });
    expect(out.actionIds).toEqual(["a".repeat(60), "b"]);
    expect(out.ms).toBe(13);
  });
});

describe("what Circle learned and where it closes its eyes", () => {
  it("a forgotten fact is never learned back", async () => {
    const d = new CircleDb(`trust-${Math.random()}`);
    await learnFact("signoff", "Thanks,", d);
    await learnFact("signoff", "Best,", d);
    let facts = await listFacts(d);
    expect(facts.map((f) => f.value)).toEqual(["Best,"]);
    // forgetFact uses the shared db; mark deleted directly on this one
    await d.facts.update(facts[0]!.id, { deleted: true });
    await learnFact("signoff", "Best,", d);
    expect(await listFacts(d)).toEqual([]);
    await learnFact("signoff", "Cheers,", d);
    facts = await listFacts(d);
    expect(facts.map((f) => f.value)).toEqual(["Cheers,"]);
    void forgetFact;
  });
  it("turns what people type into a site pattern", async () => {
    expect(siteFromInput("https://www.MyBank.com/login?x=1")).toBe("mybank.com");
    expect(siteFromInput("portal.health.example.org")).toBe("portal.health.example.org");
    expect(siteFromInput("*.bank.com")).toBe("*.bank.com");
    expect(siteFromInput("not a site")).toBeNull();
    const d = new CircleDb(`trust-${Math.random()}`);
    await blockSite("mybank.com", d);
    await blockSite("https://mybank.com/", d);
    expect((await listBlocked(d)).map((b) => b.pattern)).toEqual(["mybank.com"]);
  });
});

describe("crash reports carry no content", () => {
  it("reports Circle's own errors as a short code, and ignores the website's", async () => {
    const { crashCode, installCrashReporter } = await import("../src/crash");
    expect(crashCode("overlay", new TypeError("Cannot read 'x' of secret page text"))).toBe("crash:overlay:TypeError");
    const target = new EventTarget();
    const codes: string[] = [];
    installCrashReporter("overlay", (c) => codes.push(c), target as unknown as Window);
    const base = chrome.runtime.getURL("");
    const fire = (filename: string) => target.dispatchEvent(Object.assign(new Event("error"), { error: new RangeError("x"), filename }));
    fire("https://www.example.com/app.js"); // the website's own bug
    fire(`${base}overlay.js`);
    expect(codes).toEqual(["crash:overlay:RangeError"]);
    for (let i = 0; i < 10; i++) fire(`${base}overlay.js`);
    expect(codes).toHaveLength(5); // capped per page
  });
});
