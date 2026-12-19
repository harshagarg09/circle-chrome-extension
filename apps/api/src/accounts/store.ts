import type { PlanId } from "@circle/shared/actions";
import { mergeRecord, sameRecord, type SyncRecord } from "@circle/shared/sync";
import type { SkillListing, SkillRecipe } from "@circle/shared/skills";

export interface User {
  id: string;
  email: string;
  name: string | null;
  plan: PlanId;
}

export interface Identity {
  provider: string;
  subject: string;
  email: string;
  name: string | null;
}

export type SubscriptionStatus = "active" | "past_due" | "canceled" | "expired";

export interface Subscription {
  userId: string;
  provider: string;
  externalId: string;
  status: SubscriptionStatus;
  currentPeriodEnd: Date | null;
}

export interface UsageDelta {
  circles?: number;
  inputTokens?: number;
  outputTokens?: number;
}

export interface Integration {
  userId: string;
  provider: string;
  encryptedRefreshToken: string;
  scopes: string;
  accountEmail: string | null;
  createdAt: Date;
}

/** A community skill as stored. `authorId` null = written by the Circle team. */
export interface SkillRow {
  id: string;
  authorId: string | null;
  authorName: string;
  recipe: SkillRecipe;
  version: number;
  listing: SkillListing;
  disabled: boolean;
  verified: boolean;
  installs: number;
  reports: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface SkillQuery {
  listing: SkillListing;
  /** Words to find in the name or description. */
  q?: string;
  /** Skills for this site (or for any site). */
  site?: string;
  limit: number;
}

export interface ExampleRow {
  userId: string | null;
  installId: string | null;
  action: string;
  domain: string;
  /** Encrypted JSON. */
  payload: string;
}

export interface PullResult {
  records: SyncRecord[];
  /** Last change time seen (ms). Store it; send it as `since` next time. */
  cursor: number;
  /** Set when there is another page: send it as `after`. */
  next: string | null;
}

/** How far back each pull looks again, so a change committed a moment late is never missed. */
export const PULL_LOOKBACK_MS = 30_000;

/**
 * Everything the API keeps about accounts. MemoryStore serves local development and tests;
 * PostgresStore serves production. Both pass the same contract tests (test/store.test.ts).
 */
export interface Store {
  upsertUser(identity: Identity): Promise<User>;
  getUser(id: string): Promise<User | null>;
  deleteUser(id: string): Promise<void>;

  createSession(userId: string, refreshHash: string, expiresAt: Date): Promise<void>;
  /** Swap a refresh token for a new one. Returns the user id, or null if the old one is unknown or expired. */
  rotateSession(oldHash: string, newHash: string, expiresAt: Date): Promise<string | null>;
  deleteSession(refreshHash: string): Promise<void>;

  /** Adds to today's usage; returns the number of circles used today after the change. */
  addUsage(userId: string, day: string, delta: UsageDelta): Promise<number>;
  getUsage(userId: string, day: string): Promise<number>;

  setSubscription(sub: Subscription): Promise<void>;
  findSubscription(externalId: string): Promise<Subscription | null>;

  /** Merge records into the user's copy; returns how many changed. */
  push(userId: string, records: SyncRecord[]): Promise<number>;
  pull(userId: string, opts: { since?: number; after?: string; limit: number }): Promise<PullResult>;
  exportRecords(userId: string): Promise<SyncRecord[]>;
  /** Removes history older than the cutoff for users without an active Pro plan. */
  pruneHistory(olderThan: Date): Promise<number>;

  saveIntegration(row: Omit<Integration, "createdAt">): Promise<void>;
  getIntegration(userId: string, provider: string): Promise<Integration | null>;
  listIntegrations(userId: string): Promise<Integration[]>;
  deleteIntegration(userId: string, provider: string): Promise<void>;

  addExample(row: ExampleRow): Promise<void>;
  /** Deletes shared examples older than the cutoff; returns how many. */
  pruneExamples(olderThan: Date): Promise<number>;

  /** Community skills. putSkill inserts or replaces, keeping installs and reports. */
  putSkill(row: Omit<SkillRow, "installs" | "reports" | "createdAt" | "updatedAt">): Promise<SkillRow>;
  getSkill(id: string): Promise<SkillRow | null>;
  getSkills(ids: string[]): Promise<SkillRow[]>;
  deleteSkill(id: string): Promise<void>;
  listSkillsByAuthor(authorId: string): Promise<SkillRow[]>;
  /** Not disabled, by installs then newest. */
  listSkills(query: SkillQuery): Promise<SkillRow[]>;
  /** Counts each installer once; returns true the first time. */
  recordSkillInstall(id: string, who: string): Promise<boolean>;
  /** Records one report per person; returns how many people have reported it. */
  reportSkill(id: string, who: string, reason: string): Promise<number>;

  /** "Tell me when Pro launches": on or off per user; count() is how many asked. */
  setProNotify(userId: string, on: boolean): Promise<void>;
  getProNotify(userId: string): Promise<boolean>;
  countProNotify(): Promise<number>;
}

/** Pro while paid, and until the end of a cancelled period. */
export function planFor(sub: Pick<Subscription, "status" | "currentPeriodEnd"> | null | undefined, now = new Date()): PlanId {
  if (!sub) return "free";
  if (sub.status === "active" || sub.status === "past_due") return "pro";
  if (sub.status === "canceled" && sub.currentPeriodEnd && sub.currentPeriodEnd > now) return "pro";
  return "free";
}

/** Keyset position for paging: "<ms>:<id>". */
export const encodeAfter = (ms: number, id: string) => `${ms}:${id}`;
export function decodeAfter(after: string): { ms: number; id: string } | null {
  const m = after.match(/^(\d{1,15}):([0-9a-f-]{36})$/i);
  return m ? { ms: Number(m[1]), id: m[2]!.toLowerCase() } : null;
}

// ---------------------------------------------------------------------------

interface MemRow {
  rec: SyncRecord;
  changedAt: number;
  createdAt: number;
}

export class MemoryStore implements Store {
  private users = new Map<string, User & { key: string }>();
  private sessions = new Map<string, { userId: string; expiresAt: Date }>();
  private usage = new Map<string, { circles: number; inputTokens: number; outputTokens: number }>();
  private subs = new Map<string, Subscription>();
  private records = new Map<string, Map<string, MemRow>>();
  private integrations = new Map<string, Integration>();
  private proNotify = new Set<string>();
  private skills = new Map<string, SkillRow>();
  private skillInstalls = new Set<string>();
  private skillReports = new Map<string, string>();
  readonly examples: (ExampleRow & { createdAt: Date })[] = [];
  private clock = 0;

  /** Strictly increasing change times, like a database clock. */
  private tick() {
    this.clock = Math.max(Date.now(), this.clock + 1);
    return this.clock;
  }

  async upsertUser(identity: Identity): Promise<User> {
    const key = `${identity.provider}:${identity.subject}`;
    const found = [...this.users.values()].find((u) => u.key === key);
    if (found) {
      found.email = identity.email;
      found.name = identity.name ?? found.name;
      return this.view(found);
    }
    const u = { id: crypto.randomUUID(), email: identity.email, name: identity.name, plan: "free" as PlanId, key };
    this.users.set(u.id, u);
    return this.view(u);
  }

  private view(u: User & { key: string }): User {
    return { id: u.id, email: u.email, name: u.name, plan: planFor(this.subs.get(u.id)) };
  }

  async getUser(id: string) {
    const u = this.users.get(id);
    return u ? this.view(u) : null;
  }

  async deleteUser(id: string) {
    this.users.delete(id);
    this.subs.delete(id);
    this.records.delete(id);
    this.proNotify.delete(id);
    for (const [k, sk] of this.skills) if (sk.authorId === id) this.skills.delete(k);
    for (const [h, s] of this.sessions) if (s.userId === id) this.sessions.delete(h);
    for (const k of this.usage.keys()) if (k.startsWith(`${id}:`)) this.usage.delete(k);
    for (const k of this.integrations.keys()) if (k.startsWith(`${id}:`)) this.integrations.delete(k);
    for (let i = this.examples.length - 1; i >= 0; i--) if (this.examples[i]!.userId === id) this.examples.splice(i, 1);
  }

  async createSession(userId: string, refreshHash: string, expiresAt: Date) {
    this.sessions.set(refreshHash, { userId, expiresAt });
  }

  async rotateSession(oldHash: string, newHash: string, expiresAt: Date) {
    const s = this.sessions.get(oldHash);
    this.sessions.delete(oldHash);
    if (!s || s.expiresAt <= new Date() || !this.users.has(s.userId)) return null;
    this.sessions.set(newHash, { userId: s.userId, expiresAt });
    return s.userId;
  }

  async deleteSession(refreshHash: string) {
    this.sessions.delete(refreshHash);
  }

  async addUsage(userId: string, day: string, delta: UsageDelta) {
    const k = `${userId}:${day}`;
    const u = this.usage.get(k) ?? { circles: 0, inputTokens: 0, outputTokens: 0 };
    u.circles += delta.circles ?? 0;
    u.inputTokens += delta.inputTokens ?? 0;
    u.outputTokens += delta.outputTokens ?? 0;
    this.usage.set(k, u);
    return u.circles;
  }

  async getUsage(userId: string, day: string) {
    return this.usage.get(`${userId}:${day}`)?.circles ?? 0;
  }

  async setSubscription(sub: Subscription) {
    for (const [uid, s] of this.subs) if (s.externalId === sub.externalId && uid !== sub.userId) this.subs.delete(uid);
    this.subs.set(sub.userId, { ...sub });
  }

  async findSubscription(externalId: string) {
    return [...this.subs.values()].find((s) => s.externalId === externalId) ?? null;
  }

  async push(userId: string, records: SyncRecord[]) {
    const mine = this.records.get(userId) ?? new Map<string, MemRow>();
    this.records.set(userId, mine);
    let changed = 0;
    for (const r of records) {
      const row = mine.get(r.id);
      if (row && row.rec.kind !== r.kind) continue; // an id never changes kind
      const merged = mergeRecord(row?.rec, r);
      if (row && sameRecord(row.rec, merged)) continue;
      mine.set(r.id, { rec: merged, changedAt: this.tick(), createdAt: row?.createdAt ?? Date.now() });
      changed++;
    }
    return changed;
  }

  async pull(userId: string, opts: { since?: number; after?: string; limit: number }): Promise<PullResult> {
    const rows = [...(this.records.get(userId)?.values() ?? [])].sort((a, b) => a.changedAt - b.changedAt || a.rec.id.localeCompare(b.rec.id));
    const after = opts.after ? decodeAfter(opts.after) : null;
    const from = (opts.since ?? 0) - PULL_LOOKBACK_MS;
    const picked = rows.filter((r) =>
      after ? r.changedAt > after.ms || (r.changedAt === after.ms && r.rec.id > after.id) : r.changedAt > from,
    );
    const page = picked.slice(0, opts.limit);
    const last = page[page.length - 1];
    return {
      records: page.map((r) => r.rec),
      cursor: Math.max(opts.since ?? 0, after?.ms ?? 0, last?.changedAt ?? 0),
      next: picked.length > opts.limit && last ? encodeAfter(last.changedAt, last.rec.id) : null,
    };
  }

  async exportRecords(userId: string) {
    return [...(this.records.get(userId)?.values() ?? [])].map((r) => r.rec);
  }

  async pruneHistory(olderThan: Date) {
    let n = 0;
    for (const [userId, recs] of this.records) {
      if (planFor(this.subs.get(userId)) === "pro") continue;
      for (const [id, row] of recs) {
        if (row.rec.kind === "history" && row.createdAt < olderThan.getTime()) {
          recs.delete(id);
          n++;
        }
      }
    }
    return n;
  }

  async saveIntegration(row: Omit<Integration, "createdAt">) {
    const k = `${row.userId}:${row.provider}`;
    this.integrations.set(k, { ...row, createdAt: this.integrations.get(k)?.createdAt ?? new Date() });
  }

  async getIntegration(userId: string, provider: string) {
    return this.integrations.get(`${userId}:${provider}`) ?? null;
  }

  async listIntegrations(userId: string) {
    return [...this.integrations.values()].filter((i) => i.userId === userId);
  }

  async deleteIntegration(userId: string, provider: string) {
    this.integrations.delete(`${userId}:${provider}`);
  }

  async addExample(row: ExampleRow) {
    this.examples.push({ ...row, createdAt: new Date() });
  }

  async pruneExamples(olderThan: Date) {
    const before = this.examples.length;
    for (let i = this.examples.length - 1; i >= 0; i--) if (this.examples[i]!.createdAt < olderThan) this.examples.splice(i, 1);
    return before - this.examples.length;
  }

  async putSkill(row: Omit<SkillRow, "installs" | "reports" | "createdAt" | "updatedAt">) {
    const old = this.skills.get(row.id);
    const now = new Date(this.tick());
    const next: SkillRow = { ...row, installs: old?.installs ?? 0, reports: old?.reports ?? 0, createdAt: old?.createdAt ?? now, updatedAt: now };
    this.skills.set(row.id, next);
    return structuredClone(next);
  }

  async getSkill(id: string) {
    const s = this.skills.get(id);
    return s ? structuredClone(s) : null;
  }

  async getSkills(ids: string[]) {
    return ids.flatMap((id) => (this.skills.has(id) ? [structuredClone(this.skills.get(id)!)] : []));
  }

  async deleteSkill(id: string) {
    this.skills.delete(id);
    for (const k of [...this.skillInstalls]) if (k.startsWith(`${id}:`)) this.skillInstalls.delete(k);
    for (const k of [...this.skillReports.keys()]) if (k.startsWith(`${id}:`)) this.skillReports.delete(k);
  }

  async listSkillsByAuthor(authorId: string) {
    return [...this.skills.values()].filter((s) => s.authorId === authorId).sort((a, b) => +b.updatedAt - +a.updatedAt).map((s) => structuredClone(s));
  }

  async listSkills(query: SkillQuery) {
    const q = query.q?.toLowerCase().trim();
    return [...this.skills.values()]
      .filter((s) => s.listing === query.listing && !s.disabled)
      .filter((s) => !q || `${s.recipe.name} ${s.recipe.description}`.toLowerCase().includes(q))
      .filter((s) => !query.site || !s.recipe.sites.length || s.recipe.sites.includes(query.site))
      .sort((a, b) => b.installs - a.installs || +b.createdAt - +a.createdAt)
      .slice(0, query.limit)
      .map((s) => structuredClone(s));
  }

  async recordSkillInstall(id: string, who: string) {
    const s = this.skills.get(id);
    const key = `${id}:${who}`;
    if (!s || this.skillInstalls.has(key)) return false;
    this.skillInstalls.add(key);
    s.installs++;
    return true;
  }

  async reportSkill(id: string, who: string, reason: string) {
    const s = this.skills.get(id);
    if (!s) return 0;
    const key = `${id}:${who}`;
    if (!this.skillReports.has(key)) s.reports++;
    this.skillReports.set(key, reason);
    return s.reports;
  }

  async setProNotify(userId: string, on: boolean) {
    if (on && this.users.has(userId)) this.proNotify.add(userId);
    else this.proNotify.delete(userId);
  }

  async getProNotify(userId: string) {
    return this.proNotify.has(userId);
  }

  async countProNotify() {
    return this.proNotify.size;
  }

}
