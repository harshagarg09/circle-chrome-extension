import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

/** Website waitlist (phase 0). */
export const waitlist = pgTable(
  "waitlist",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    role: text("role"),
    source: text("source"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("waitlist_email_idx").on(t.email)],
);

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    name: text("name"),
    provider: text("provider").notNull(), // "google" | "microsoft"
    providerSubject: text("provider_subject").notNull(),
    telemetryEnabled: boolean("telemetry_enabled").notNull().default(true),
    learningEnabled: boolean("learning_enabled").notNull().default(true),
    deletionRequestedAt: timestamp("deletion_requested_at", { withTimezone: true }),
    /** When the user asked to hear about Pro launching; null when they haven't (or took it back). */
    proNotifyAt: timestamp("pro_notify_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("users_provider_subject_idx").on(t.provider, t.providerSubject)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    refreshTokenHash: text("refresh_token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("sessions_refresh_idx").on(t.refreshTokenHash)],
);

export const subscriptions = pgTable("subscriptions", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(), // merchant of record
  externalId: text("external_id").notNull().unique(),
  status: text("status").notNull(), // "active" | "past_due" | "canceled"
  currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
  updatedAt: updatedAt(),
});

export const usageDaily = pgTable(
  "usage_daily",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    circles: integer("circles").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day] })],
);

/**
 * Everything the Library syncs (folders, saved items, history; later learned facts and
 * blocked sites) lives in one table. Each row holds the record's fields and the time each
 * field was last edited, so the server can merge edits from several devices field by field.
 */
export const syncRecords = pgTable(
  "sync_records",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    id: uuid("id").notNull(), // generated on the device
    kind: text("kind").notNull(), // "folder" | "item" | "history"
    fields: jsonb("fields").notNull(),
    fieldTimes: jsonb("field_times").notNull(),
    deleted: boolean("deleted").notNull().default(false),
    /** Server time of the last change; pull cursors are based on it. */
    changedAt: timestamp("changed_at", { withTimezone: true, mode: "date", precision: 3 }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.id] }),
    index("sync_records_pull_idx").on(t.userId, t.changedAt, t.id),
    index("sync_records_kind_idx").on(t.kind, t.createdAt),
  ],
);

export const integrationTokens = pgTable("integration_tokens", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(), // "google" | "microsoft" (calendar access)
  encryptedRefreshToken: text("encrypted_refresh_token").notNull(),
  scopes: text("scopes").notNull(),
  accountEmail: text("account_email"),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.userId, t.provider] })]);

/**
 * Examples a user chose to share after a thumbs-down: the selection, Circle's answer and
 * their note, encrypted. Deleted after 90 days (see the daily job).
 */
export const sharedExamples = pgTable(
  "shared_examples",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    installId: text("install_id"),
    action: text("action").notNull(),
    domain: text("domain").notNull(),
    payload: text("payload").notNull(), // AES-GCM encrypted JSON
    createdAt: createdAt(),
  },
  (t) => [index("shared_examples_created_idx").on(t.createdAt)],
);

/**
 * Community skills: recipes, never code. author_id null = written by the Circle team.
 * Shared by link always; listed in the gallery only after review.
 */
export const skills = pgTable(
  "skills",
  {
    id: text("id").primaryKey(),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "cascade" }),
    authorName: text("author_name").notNull(),
    recipe: jsonb("recipe").notNull(),
    version: integer("version").notNull().default(1),
    listing: text("listing").notNull().default("none"), // none | pending | listed | rejected
    disabled: boolean("disabled").notNull().default(false),
    verified: boolean("verified").notNull().default(false),
    installs: integer("installs").notNull().default(0),
    reports: integer("reports").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("skills_author_idx").on(t.authorId), index("skills_listing_idx").on(t.listing, t.installs)],
);

/** One row per installer (user id or install id), so installs count people, not clicks. */
export const skillInstalls = pgTable(
  "skill_installs",
  {
    skillId: text("skill_id").notNull().references(() => skills.id, { onDelete: "cascade" }),
    who: text("who").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.skillId, t.who] })],
);

export const skillReports = pgTable(
  "skill_reports",
  {
    skillId: text("skill_id").notNull().references(() => skills.id, { onDelete: "cascade" }),
    who: text("who").notNull(),
    reason: text("reason").notNull(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.skillId, t.who] })],
);
