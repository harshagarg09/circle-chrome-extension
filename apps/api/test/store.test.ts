import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { sql } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { editRecord, newRecord } from "@circle/shared/sync";
import { MemoryStore, type Store } from "../src/accounts/store";
import { PostgresStore } from "../src/accounts/postgres";

/** A real Postgres (PGlite, in-process) with the generated migrations applied. */
async function postgres(): Promise<Store> {
  const client = new PGlite();
  const db = drizzle(client);
  const dir = join(import.meta.dirname, "../drizzle");
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    for (const stmt of readFileSync(join(dir, f), "utf8").split("--> statement-breakpoint")) {
      if (stmt.trim()) await db.execute(sql.raw(stmt));
    }
  }
  return new PostgresStore(db);
}

const id = () => crypto.randomUUID();
const maya = { provider: "google", subject: "g-123", email: "maya@university.edu", name: "Maya" };

// The same contract runs against both stores, so local development behaves like production.
for (const [name, make] of [
  ["memory", async () => new MemoryStore()],
  ["postgres", postgres],
] as const) {
  describe(`${name} store`, () => {
    let store: Store;
    beforeEach(async () => {
      store = await make();
    });

    it("creates a user once per provider account and keeps the name", async () => {
      const a = await store.upsertUser(maya);
      const b = await store.upsertUser({ ...maya, email: "maya@new.edu", name: null });
      expect(b.id).toBe(a.id);
      expect(b).toMatchObject({ email: "maya@new.edu", name: "Maya", plan: "free" });
      const other = await store.upsertUser({ ...maya, provider: "microsoft" });
      expect(other.id).not.toBe(a.id);
    });

    it("rotates refresh tokens once, and rejects reuse and expiry", async () => {
      const u = await store.upsertUser(maya);
      const later = new Date(Date.now() + 86400_000);
      await store.createSession(u.id, "h1", later);
      expect(await store.rotateSession("h1", "h2", later)).toBe(u.id);
      expect(await store.rotateSession("h1", "h3", later)).toBeNull(); // reused
      await store.createSession(u.id, "old", new Date(Date.now() - 1000));
      expect(await store.rotateSession("old", "h4", later)).toBeNull(); // expired
      await store.deleteSession("h2");
      expect(await store.rotateSession("h2", "h5", later)).toBeNull(); // signed out
    });

    it("counts usage per day", async () => {
      const u = await store.upsertUser(maya);
      expect(await store.addUsage(u.id, "2026-12-07", { circles: 1 })).toBe(1);
      expect(await store.addUsage(u.id, "2026-12-07", { circles: 1, inputTokens: 900 })).toBe(2);
      expect(await store.addUsage(u.id, "2026-12-07", { outputTokens: 50 })).toBe(2);
      expect(await store.getUsage(u.id, "2026-12-08")).toBe(0);
    });

    it("plans follow the subscription, including a cancelled period that hasn't ended", async () => {
      const u = await store.upsertUser(maya);
      const sub = { userId: u.id, provider: "dodo", externalId: "sub_1", status: "active" as const, currentPeriodEnd: null };
      await store.setSubscription(sub);
      expect((await store.getUser(u.id))!.plan).toBe("pro");
      await store.setSubscription({ ...sub, status: "canceled", currentPeriodEnd: new Date(Date.now() + 5 * 86400_000) });
      expect((await store.getUser(u.id))!.plan).toBe("pro");
      await store.setSubscription({ ...sub, status: "expired" });
      expect((await store.getUser(u.id))!.plan).toBe("free");
      expect((await store.findSubscription("sub_1"))!.userId).toBe(u.id);
    });

    it("syncs: merges per field, pages in order, and returns deletions", async () => {
      const u = await store.upsertUser(maya);
      const item = newRecord(id(), "item", { content: "Sleep helps memory.", note: "", folderId: "f1" }, 1000);
      expect(await store.push(u.id, [item])).toBe(1);
      expect(await store.push(u.id, [item])).toBe(0); // nothing new

      // Two devices edit different fields.
      await store.push(u.id, [editRecord(item, { note: "chapter 2" }, 2000)]);
      await store.push(u.id, [editRecord(item, { folderId: "f2" }, 3000)]);
      const all = await store.pull(u.id, { limit: 100 });
      expect(all.records).toHaveLength(1);
      expect(all.records[0]!.fields).toMatchObject({ note: "chapter 2", folderId: "f2" });

      // Paging.
      await store.push(u.id, Array.from({ length: 5 }, (_, i) => newRecord(id(), "history", { actionId: "explain", n: i })));
      const p1 = await store.pull(u.id, { limit: 4 });
      expect(p1.records).toHaveLength(4);
      expect(p1.next).not.toBeNull();
      const p2 = await store.pull(u.id, { after: p1.next!, limit: 4 });
      expect(p2.records).toHaveLength(2);
      expect(p2.next).toBeNull();
      expect(new Set([...p1.records, ...p2.records].map((r) => r.id)).size).toBe(6);

      // A delete arrives as a change.
      await store.push(u.id, [editRecord(all.records[0]!, { deleted: true }, 9000)]);
      const after = await store.pull(u.id, { since: p2.cursor, limit: 100 });
      expect(after.records.find((r) => r.id === item.id)?.fields.deleted).toBe(true);
    });

    it("keeps each user's records apart", async () => {
      const a = await store.upsertUser(maya);
      const b = await store.upsertUser({ ...maya, subject: "g-456" });
      const shared = newRecord(id(), "item", { content: "mine" });
      await store.push(a.id, [shared]);
      await store.push(b.id, [editRecord(shared, { content: "theirs" }, Date.now() + 1000)]);
      expect((await store.pull(a.id, { limit: 10 })).records[0]!.fields.content).toBe("mine");
      expect((await store.pull(b.id, { limit: 10 })).records[0]!.fields.content).toBe("theirs");
    });

    it("keeps calendar connections per user and provider, and examples until they expire", async () => {
      const u = await store.upsertUser(maya);
      await store.saveIntegration({ userId: u.id, provider: "google", encryptedRefreshToken: "v1.a.b", scopes: "s", accountEmail: "maya@university.edu" });
      await store.saveIntegration({ userId: u.id, provider: "google", encryptedRefreshToken: "v1.c.d", scopes: "s", accountEmail: "maya@university.edu" });
      expect((await store.getIntegration(u.id, "google"))!.encryptedRefreshToken).toBe("v1.c.d");
      expect(await store.listIntegrations(u.id)).toHaveLength(1);
      await store.deleteIntegration(u.id, "google");
      expect(await store.getIntegration(u.id, "google")).toBeNull();

      await store.addExample({ userId: u.id, installId: null, action: "explain", domain: "a.example", payload: "v1.x.y" });
      await store.addExample({ userId: null, installId: "i-1", action: "summarize", domain: "b.example", payload: "v1.x.y" });
      expect(await store.pruneExamples(new Date(Date.now() - 86400_000))).toBe(0);
      expect(await store.pruneExamples(new Date(Date.now() + 1000))).toBe(2);
    });

    it("prunes old history for Free users only, and deleting a user removes everything", async () => {
      const free = await store.upsertUser(maya);
      const pro = await store.upsertUser({ ...maya, subject: "g-pro" });
      await store.setSubscription({ userId: pro.id, provider: "dodo", externalId: "sub_2", status: "active", currentPeriodEnd: null });
      for (const u of [free, pro]) await store.push(u.id, [newRecord(id(), "history", { actionId: "save" }), newRecord(id(), "item", { content: "x" })]);
      expect(await store.pruneHistory(new Date(Date.now() + 1000))).toBe(1);
      expect((await store.exportRecords(free.id)).map((r) => r.kind)).toEqual(["item"]);
      expect(await store.exportRecords(pro.id)).toHaveLength(2);

      await store.deleteUser(free.id);
      expect(await store.getUser(free.id)).toBeNull();
      expect(await store.exportRecords(free.id)).toEqual([]);
    });

    it("keeps community skills: put, find, list for the gallery, count installs and reports once per person", async () => {
      const author = await store.upsertUser(maya);
      const recipe = {
        format: 1 as const,
        name: "Job post to tracker row",
        description: "Turns a job post into one row for your tracker",
        instruction: "Make a table with one row: company, role, location, deadline.",
        output: "table" as const,
        sites: ["linkedin.com"],
        types: [],
      };
      const base = { authorId: author.id, authorName: "Maya", recipe, version: 1, listing: "none" as const, disabled: false, verified: false };
      await store.putSkill({ ...base, id: "sk_AAAAAAAAAAAAAAA1" });
      await store.putSkill({ ...base, id: "sk_AAAAAAAAAAAAAAA2", listing: "listed", recipe: { ...recipe, name: "Summarize a Jira ticket", sites: ["atlassian.net"] } });
      await store.putSkill({ ...base, id: "sk_AAAAAAAAAAAAAAA3", authorId: null, authorName: "Circle team", verified: true, listing: "listed", recipe: { ...recipe, name: "Any site helper", sites: [] } });
      await store.putSkill({ ...base, id: "sk_AAAAAAAAAAAAAAA4", listing: "listed", disabled: true });

      expect((await store.getSkill("sk_AAAAAAAAAAAAAAA1"))?.recipe.name).toBe("Job post to tracker row");
      expect((await store.getSkills(["sk_AAAAAAAAAAAAAAA2", "sk_missing000000000"])).map((s) => s.id)).toEqual(["sk_AAAAAAAAAAAAAAA2"]);
      expect((await store.listSkillsByAuthor(author.id)).length).toBe(3);

      // The gallery: listed and not turned off; site filter keeps skills for any site.
      expect((await store.listSkills({ listing: "listed", limit: 10 })).map((s) => s.id).sort()).toEqual(["sk_AAAAAAAAAAAAAAA2", "sk_AAAAAAAAAAAAAAA3"]);
      expect((await store.listSkills({ listing: "listed", site: "linkedin.com", limit: 10 })).map((s) => s.id)).toEqual(["sk_AAAAAAAAAAAAAAA3"]);
      expect((await store.listSkills({ listing: "listed", q: "jira", limit: 10 })).map((s) => s.id)).toEqual(["sk_AAAAAAAAAAAAAAA2"]);

      // Installs and reports count people once; an update keeps them.
      expect(await store.recordSkillInstall("sk_AAAAAAAAAAAAAAA2", "u1")).toBe(true);
      expect(await store.recordSkillInstall("sk_AAAAAAAAAAAAAAA2", "u1")).toBe(false);
      await store.recordSkillInstall("sk_AAAAAAAAAAAAAAA2", "u2");
      expect(await store.reportSkill("sk_AAAAAAAAAAAAAAA2", "u1", "spam")).toBe(1);
      expect(await store.reportSkill("sk_AAAAAAAAAAAAAAA2", "u1", "still spam")).toBe(1);
      const updated = await store.putSkill({ ...base, id: "sk_AAAAAAAAAAAAAAA2", version: 2, listing: "listed" });
      expect([updated.installs, updated.reports, updated.version]).toEqual([2, 1, 2]);
      expect((await store.listSkills({ listing: "listed", limit: 10 }))[0]!.id).toBe("sk_AAAAAAAAAAAAAAA2");

      await store.deleteSkill("sk_AAAAAAAAAAAAAAA1");
      expect(await store.getSkill("sk_AAAAAAAAAAAAAAA1")).toBeNull();
      // Deleting the account deletes the skills it wrote; Circle team skills stay.
      await store.deleteUser(author.id);
      expect((await store.getSkills(["sk_AAAAAAAAAAAAAAA2", "sk_AAAAAAAAAAAAAAA3"])).map((s) => s.id)).toEqual(["sk_AAAAAAAAAAAAAAA3"]);
    });

    it("remembers who asked to hear when Pro launches, and forgets on request or deletion", async () => {
      const a = await store.upsertUser(maya);
      const b = await store.upsertUser({ ...maya, subject: "g-other" });
      expect(await store.getProNotify(a.id)).toBe(false);
      await store.setProNotify(a.id, true);
      await store.setProNotify(a.id, true);
      await store.setProNotify(b.id, true);
      expect(await store.getProNotify(a.id)).toBe(true);
      expect(await store.countProNotify()).toBe(2);
      await store.setProNotify(b.id, false);
      expect(await store.getProNotify(b.id)).toBe(false);
      await store.deleteUser(a.id);
      expect(await store.countProNotify()).toBe(0);
    });
  });
}
