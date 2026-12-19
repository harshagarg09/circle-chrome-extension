import { and, asc, desc, eq, gt, inArray, lt, notInArray, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { mergeRecord, sameRecord, type FieldValue, type SyncKind, type SyncRecord } from "@circle/shared/sync";
import { integrationTokens, sessions, sharedExamples, skillInstalls, skillReports, skills, subscriptions, syncRecords, usageDaily, users } from "../db/schema";
import type { SkillListing, SkillRecipe } from "@circle/shared/skills";
import {
  decodeAfter,
  encodeAfter,
  planFor,
  PULL_LOOKBACK_MS,
  type ExampleRow,
  type Identity,
  type Integration,
  type PullResult,
  type SkillQuery,
  type SkillRow,
  type Store,
  type Subscription,
  type SubscriptionStatus,
  type UsageDelta,
  type User,
} from "./store";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = PgDatabase<PgQueryResultHKT, any>;

/** Works with any Drizzle Postgres driver: Neon over HTTP in production, PGlite in tests. */
export class PostgresStore implements Store {
  constructor(private readonly db: Db) {}

  private async planOf(userId: string) {
    const [sub] = await this.db
      .select({ status: subscriptions.status, currentPeriodEnd: subscriptions.currentPeriodEnd })
      .from(subscriptions)
      .where(eq(subscriptions.userId, userId));
    return planFor(sub ? { status: sub.status as SubscriptionStatus, currentPeriodEnd: sub.currentPeriodEnd } : null);
  }

  async upsertUser(identity: Identity): Promise<User> {
    const [u] = await this.db
      .insert(users)
      .values({ email: identity.email, name: identity.name, provider: identity.provider, providerSubject: identity.subject })
      .onConflictDoUpdate({
        target: [users.provider, users.providerSubject],
        set: { email: identity.email, name: sql`coalesce(excluded.name, ${users.name})` },
      })
      .returning({ id: users.id, email: users.email, name: users.name });
    return { ...u!, plan: await this.planOf(u!.id) };
  }

  async getUser(id: string): Promise<User | null> {
    const [u] = await this.db.select({ id: users.id, email: users.email, name: users.name }).from(users).where(eq(users.id, id));
    return u ? { ...u, plan: await this.planOf(u.id) } : null;
  }

  async deleteUser(id: string) {
    // Sessions, usage, subscriptions and synced records go with it (ON DELETE CASCADE).
    await this.db.delete(users).where(eq(users.id, id));
  }

  async createSession(userId: string, refreshHash: string, expiresAt: Date) {
    await this.db.insert(sessions).values({ userId, refreshTokenHash: refreshHash, expiresAt });
  }

  async rotateSession(oldHash: string, newHash: string, expiresAt: Date) {
    // Deleting first makes a stolen, already-used refresh token worthless.
    const [old] = await this.db
      .delete(sessions)
      .where(eq(sessions.refreshTokenHash, oldHash))
      .returning({ userId: sessions.userId, expiresAt: sessions.expiresAt });
    if (!old || old.expiresAt <= new Date()) return null;
    await this.db.insert(sessions).values({ userId: old.userId, refreshTokenHash: newHash, expiresAt });
    return old.userId;
  }

  async deleteSession(refreshHash: string) {
    await this.db.delete(sessions).where(eq(sessions.refreshTokenHash, refreshHash));
  }

  async addUsage(userId: string, day: string, delta: UsageDelta) {
    const [row] = await this.db
      .insert(usageDaily)
      .values({ userId, day, circles: delta.circles ?? 0, inputTokens: delta.inputTokens ?? 0, outputTokens: delta.outputTokens ?? 0 })
      .onConflictDoUpdate({
        target: [usageDaily.userId, usageDaily.day],
        set: {
          circles: sql`${usageDaily.circles} + excluded.circles`,
          inputTokens: sql`${usageDaily.inputTokens} + excluded.input_tokens`,
          outputTokens: sql`${usageDaily.outputTokens} + excluded.output_tokens`,
        },
      })
      .returning({ circles: usageDaily.circles });
    return row!.circles;
  }

  async getUsage(userId: string, day: string) {
    const [row] = await this.db
      .select({ circles: usageDaily.circles })
      .from(usageDaily)
      .where(and(eq(usageDaily.userId, userId), eq(usageDaily.day, day)));
    return row?.circles ?? 0;
  }

  async setSubscription(sub: Subscription) {
    // One subscription belongs to one user; if it moved, the old link goes.
    await this.db
      .delete(subscriptions)
      .where(and(eq(subscriptions.externalId, sub.externalId), sql`${subscriptions.userId} <> ${sub.userId}`));
    const values = { provider: sub.provider, externalId: sub.externalId, status: sub.status, currentPeriodEnd: sub.currentPeriodEnd, updatedAt: new Date() };
    await this.db
      .insert(subscriptions)
      .values({ userId: sub.userId, ...values })
      .onConflictDoUpdate({ target: subscriptions.userId, set: values });
  }

  async findSubscription(externalId: string): Promise<Subscription | null> {
    const [s] = await this.db.select().from(subscriptions).where(eq(subscriptions.externalId, externalId));
    return s
      ? { userId: s.userId, provider: s.provider, externalId: s.externalId, status: s.status as SubscriptionStatus, currentPeriodEnd: s.currentPeriodEnd }
      : null;
  }

  private toRecord(row: { id: string; kind: string; fields: unknown; fieldTimes: unknown }): SyncRecord {
    return { id: row.id, kind: row.kind as SyncKind, fields: row.fields as Record<string, FieldValue>, times: row.fieldTimes as Record<string, number> };
  }

  async push(userId: string, records: SyncRecord[]) {
    if (!records.length) return 0;
    const existing = await this.db
      .select({ id: syncRecords.id, kind: syncRecords.kind, fields: syncRecords.fields, fieldTimes: syncRecords.fieldTimes })
      .from(syncRecords)
      .where(and(eq(syncRecords.userId, userId), inArray(syncRecords.id, records.map((r) => r.id))));
    const byId = new Map(existing.map((r) => [r.id, this.toRecord(r)]));

    const rows: (typeof syncRecords.$inferInsert)[] = [];
    for (const r of records) {
      const cur = byId.get(r.id);
      if (cur && cur.kind !== r.kind) continue; // an id never changes kind
      const merged = mergeRecord(cur, r);
      if (cur && sameRecord(cur, merged)) continue;
      byId.set(r.id, merged);
      rows.push({ userId, id: r.id, kind: r.kind, fields: merged.fields, fieldTimes: merged.times, deleted: merged.fields.deleted === true });
    }
    // The same id twice in one batch: keep the last merge only.
    const unique = [...new Map(rows.map((r) => [r.id, r])).values()];
    if (!unique.length) return 0;
    await this.db
      .insert(syncRecords)
      .values(unique)
      .onConflictDoUpdate({
        target: [syncRecords.userId, syncRecords.id],
        set: {
          fields: sql`excluded.fields`,
          fieldTimes: sql`excluded.field_times`,
          deleted: sql`excluded.deleted`,
          changedAt: sql`now()`,
        },
      });
    return unique.length;
  }

  async pull(userId: string, opts: { since?: number; after?: string; limit: number }): Promise<PullResult> {
    const after = opts.after ? decodeAfter(opts.after) : null;
    const position = after
      ? or(gt(syncRecords.changedAt, new Date(after.ms)), and(eq(syncRecords.changedAt, new Date(after.ms)), gt(syncRecords.id, after.id)))
      : gt(syncRecords.changedAt, new Date((opts.since ?? 0) - PULL_LOOKBACK_MS));
    const rows = await this.db
      .select({ id: syncRecords.id, kind: syncRecords.kind, fields: syncRecords.fields, fieldTimes: syncRecords.fieldTimes, changedAt: syncRecords.changedAt })
      .from(syncRecords)
      .where(and(eq(syncRecords.userId, userId), position))
      .orderBy(asc(syncRecords.changedAt), asc(syncRecords.id))
      .limit(opts.limit + 1);
    const page = rows.slice(0, opts.limit);
    const last = page[page.length - 1];
    const lastMs = last?.changedAt.getTime() ?? 0;
    return {
      records: page.map((r) => this.toRecord(r)),
      cursor: Math.max(opts.since ?? 0, after?.ms ?? 0, lastMs),
      next: rows.length > opts.limit && last ? encodeAfter(lastMs, last.id) : null,
    };
  }

  async exportRecords(userId: string) {
    const rows = await this.db
      .select({ id: syncRecords.id, kind: syncRecords.kind, fields: syncRecords.fields, fieldTimes: syncRecords.fieldTimes })
      .from(syncRecords)
      .where(eq(syncRecords.userId, userId))
      .orderBy(asc(syncRecords.createdAt));
    return rows.map((r) => this.toRecord(r));
  }

  async pruneHistory(olderThan: Date) {
    const pro = this.db
      .select({ userId: subscriptions.userId })
      .from(subscriptions)
      .where(
        or(
          inArray(subscriptions.status, ["active", "past_due"]),
          and(eq(subscriptions.status, "canceled"), gt(subscriptions.currentPeriodEnd, new Date())),
        ),
      );
    const gone = await this.db
      .delete(syncRecords)
      .where(and(eq(syncRecords.kind, "history"), lt(syncRecords.createdAt, olderThan), notInArray(syncRecords.userId, pro)))
      .returning({ id: syncRecords.id });
    return gone.length;
  }

  async saveIntegration(row: Omit<Integration, "createdAt">) {
    const values = { encryptedRefreshToken: row.encryptedRefreshToken, scopes: row.scopes, accountEmail: row.accountEmail };
    await this.db
      .insert(integrationTokens)
      .values({ userId: row.userId, provider: row.provider, ...values })
      .onConflictDoUpdate({ target: [integrationTokens.userId, integrationTokens.provider], set: values });
  }

  async getIntegration(userId: string, provider: string): Promise<Integration | null> {
    const [r] = await this.db
      .select()
      .from(integrationTokens)
      .where(and(eq(integrationTokens.userId, userId), eq(integrationTokens.provider, provider)));
    return r ?? null;
  }

  async listIntegrations(userId: string): Promise<Integration[]> {
    return this.db.select().from(integrationTokens).where(eq(integrationTokens.userId, userId));
  }

  async deleteIntegration(userId: string, provider: string) {
    await this.db.delete(integrationTokens).where(and(eq(integrationTokens.userId, userId), eq(integrationTokens.provider, provider)));
  }

  async addExample(row: ExampleRow) {
    await this.db.insert(sharedExamples).values(row);
  }

  async pruneExamples(olderThan: Date) {
    const gone = await this.db.delete(sharedExamples).where(lt(sharedExamples.createdAt, olderThan)).returning({ id: sharedExamples.id });
    return gone.length;
  }

  private skillRow(r: typeof skills.$inferSelect): SkillRow {
    return {
      id: r.id,
      authorId: r.authorId,
      authorName: r.authorName,
      recipe: r.recipe as SkillRecipe,
      version: r.version,
      listing: r.listing as SkillListing,
      disabled: r.disabled,
      verified: r.verified,
      installs: r.installs,
      reports: r.reports,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  }

  async putSkill(row: Omit<SkillRow, "installs" | "reports" | "createdAt" | "updatedAt">) {
    const values = {
      id: row.id,
      authorId: row.authorId,
      authorName: row.authorName,
      recipe: row.recipe,
      version: row.version,
      listing: row.listing,
      disabled: row.disabled,
      verified: row.verified,
    };
    const [r] = await this.db
      .insert(skills)
      .values(values)
      .onConflictDoUpdate({ target: skills.id, set: { ...values, updatedAt: sql`now()` } })
      .returning();
    return this.skillRow(r!);
  }

  async getSkill(id: string) {
    const [r] = await this.db.select().from(skills).where(eq(skills.id, id));
    return r ? this.skillRow(r) : null;
  }

  async getSkills(ids: string[]) {
    if (!ids.length) return [];
    const rows = await this.db.select().from(skills).where(inArray(skills.id, ids));
    return rows.map((r) => this.skillRow(r));
  }

  async deleteSkill(id: string) {
    await this.db.delete(skills).where(eq(skills.id, id));
  }

  async listSkillsByAuthor(authorId: string) {
    const rows = await this.db.select().from(skills).where(eq(skills.authorId, authorId)).orderBy(desc(skills.updatedAt));
    return rows.map((r) => this.skillRow(r));
  }

  async listSkills(query: SkillQuery) {
    const conds = [eq(skills.listing, query.listing), eq(skills.disabled, false)];
    const q = query.q?.trim();
    if (q) {
      const like = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      conds.push(sql`(${skills.recipe}->>'name' ilike ${like} or ${skills.recipe}->>'description' ilike ${like})`);
    }
    if (query.site) {
      conds.push(sql`(jsonb_array_length(${skills.recipe}->'sites') = 0 or ${skills.recipe}->'sites' ? ${query.site})`);
    }
    const rows = await this.db
      .select()
      .from(skills)
      .where(and(...conds))
      .orderBy(desc(skills.installs), desc(skills.createdAt))
      .limit(query.limit);
    return rows.map((r) => this.skillRow(r));
  }

  async recordSkillInstall(id: string, who: string) {
    const added = await this.db.insert(skillInstalls).values({ skillId: id, who }).onConflictDoNothing().returning({ who: skillInstalls.who }).catch(() => []);
    if (!added.length) return false;
    await this.db.update(skills).set({ installs: sql`${skills.installs} + 1` }).where(eq(skills.id, id));
    return true;
  }

  async reportSkill(id: string, who: string, reason: string) {
    const [exists] = await this.db.select({ id: skills.id }).from(skills).where(eq(skills.id, id));
    if (!exists) return 0;
    const added = await this.db
      .insert(skillReports)
      .values({ skillId: id, who, reason })
      .onConflictDoUpdate({ target: [skillReports.skillId, skillReports.who], set: { reason } })
      .returning({ fresh: sql<boolean>`xmax = 0` });
    if (added[0]?.fresh) await this.db.update(skills).set({ reports: sql`${skills.reports} + 1` }).where(eq(skills.id, id));
    const [r] = await this.db.select({ n: skills.reports }).from(skills).where(eq(skills.id, id));
    return r?.n ?? 0;
  }

  async setProNotify(userId: string, on: boolean) {
    await this.db
      .update(users)
      .set({ proNotifyAt: on ? sql`coalesce(${users.proNotifyAt}, now())` : null })
      .where(eq(users.id, userId));
  }

  async getProNotify(userId: string) {
    const [u] = await this.db.select({ at: users.proNotifyAt }).from(users).where(eq(users.id, userId));
    return !!u?.at;
  }

  async countProNotify() {
    const [r] = await this.db.select({ n: sql<number>`count(*)::int` }).from(users).where(sql`${users.proNotifyAt} is not null`);
    return Number(r?.n ?? 0);
  }
}
