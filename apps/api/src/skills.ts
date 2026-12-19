import type { Context, Hono } from "hono";
import { z } from "zod";
import type { ErrorResponse } from "@circle/shared";
import { SKILL_ID, skillRecipe, type PublicSkill, type SkillRecipe } from "@circle/shared/skills";
import type { SkillRow, Store, User } from "./accounts/store";
import { safeEqual } from "./accounts/tokens";
import { SEED_SKILLS } from "./skills-seed";

/**
 * Community skills: recipes people write, share by link and, after review, list in the
 * gallery. The server is the only source of a recipe's instruction: the extension sends a
 * skill id, never the words, so a turned-off skill stops everywhere at once.
 */

/** Distinct reports that take an unchecked skill out of the gallery until it is reviewed again. */
export const REPORTS_TO_UNLIST = 5;
const MAX_SKILLS_PER_AUTHOR = 100;

const lookupRequest = z.object({ ids: z.array(z.string().regex(SKILL_ID)).max(100) });
const reportRequest = z.object({ reason: z.string().trim().min(3).max(500) });
const reviewRequest = z.object({ verdict: z.enum(["approve", "reject"]), verified: z.boolean().optional() });
const disableRequest = z.object({ disabled: z.boolean() });

type Env = { Variables: { user: User } };
type Fail = (code: string, message: string) => ErrorResponse;

export interface SkillDeps {
  store: Store;
  currentUser: (c: Context) => Promise<User | null>;
  requireUser: (c: Context<Env>, next: () => Promise<void>) => Promise<Response | void>;
  readJson: (c: Context) => Promise<{ ok: true; value: unknown } | { ok: false }>;
  fail: Fail;
  /** Bearer token for /admin/skills. Without it, the review routes are off. */
  adminToken?: string;
}

/** A new, unguessable skill id: "sk_" + 16 letters and digits. */
export function newSkillId(): string {
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `sk_${Array.from(bytes, (b) => abc[b % 62]).join("")}`;
}

/** Shown as the author: first name and last initial, never an email address. */
export function authorName(user: Pick<User, "name" | "email">): string {
  const parts = (user.name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "A Circle user";
  return parts.length > 1 ? `${parts[0]} ${parts.at(-1)![0]!.toUpperCase()}.` : parts[0]!;
}

export function publicView(s: SkillRow): PublicSkill {
  return {
    id: s.id,
    recipe: s.recipe,
    author: s.authorName,
    verified: s.verified,
    listing: s.listing,
    installs: s.installs,
    version: s.version,
    updatedAt: s.updatedAt.toISOString(),
  };
}

const ownerView = (s: SkillRow) => ({ ...publicView(s), disabled: s.disabled, reports: s.reports });

/** What /ai/run needs from a skill, or why it can't run. */
export async function skillForRun(
  store: Store,
  id: string,
): Promise<{ ok: true; skill: { name: string; instruction: string; output: SkillRecipe["output"] } } | { ok: false; status: 404 | 410; message: string }> {
  const s = await store.getSkill(id);
  if (!s) return { ok: false, status: 404, message: "That skill isn't available any more." };
  if (s.disabled) return { ok: false, status: 410, message: "This skill was turned off." };
  return { ok: true, skill: { name: s.recipe.name, instruction: s.recipe.instruction, output: s.recipe.output } };
}

export function mountSkills(app: Hono<Env>, deps: SkillDeps) {
  const { store, fail } = deps;

  const parseRecipe = async (c: Context) => {
    const body = await deps.readJson(c);
    if (!body.ok) return { ok: false as const, error: fail("bad_json", "The request body must be JSON.") };
    const parsed = skillRecipe.safeParse((body.value as { recipe?: unknown } | null)?.recipe);
    if (!parsed.success) return { ok: false as const, error: fail("invalid", parsed.error.issues[0]?.message ?? "That skill isn't valid.") };
    return { ok: true as const, recipe: parsed.data };
  };

  const ownSkill = async (c: Context<Env>) => {
    const s = await store.getSkill(c.req.param("id") ?? "");
    return s && s.authorId === c.get("user").id ? s : null;
  };

  /** Who is installing or reporting: the account, else the install. */
  const who = async (c: Context) => {
    const user = await deps.currentUser(c);
    if (user) return `u:${user.id}`;
    const install = c.req.header("X-Circle-Install") ?? "";
    return /^[0-9a-f-]{36}$/i.test(install) ? `i:${install}` : null;
  };

  // ---------- authors ----------

  app.post("/skills", deps.requireUser, async (c) => {
    const user = c.get("user");
    const r = await parseRecipe(c);
    if (!r.ok) return c.json(r.error, 400);
    if ((await store.listSkillsByAuthor(user.id)).length >= MAX_SKILLS_PER_AUTHOR) {
      return c.json(fail("limit", `You can keep up to ${MAX_SKILLS_PER_AUTHOR} skills. Delete one to make another.`), 429);
    }
    const s = await store.putSkill({
      id: newSkillId(),
      authorId: user.id,
      authorName: authorName(user),
      recipe: r.recipe,
      version: 1,
      listing: "none",
      disabled: false,
      verified: false,
    });
    return c.json({ ok: true as const, skill: ownerView(s) }, 201);
  });

  app.get("/skills/mine", deps.requireUser, async (c) => {
    const mine = await store.listSkillsByAuthor(c.get("user").id);
    return c.json({ ok: true as const, skills: mine.map(ownerView) });
  });

  app.post("/skills/:id{sk_[A-Za-z0-9]+}", deps.requireUser, async (c) => {
    const s = await ownSkill(c);
    if (!s) return c.json(fail("not_found", "That skill isn't yours, or it's gone."), 404);
    const r = await parseRecipe(c);
    if (!r.ok) return c.json(r.error, 400);
    // A listed skill goes back to review when its words change.
    const listing = s.listing === "listed" || s.listing === "pending" ? "pending" : "none";
    const next = await store.putSkill({ ...s, recipe: r.recipe, version: s.version + 1, listing, verified: false });
    return c.json({ ok: true as const, skill: ownerView(next) });
  });

  app.delete("/skills/:id{sk_[A-Za-z0-9]+}", deps.requireUser, async (c) => {
    const s = await ownSkill(c);
    if (!s) return c.json(fail("not_found", "That skill isn't yours, or it's gone."), 404);
    await store.deleteSkill(s.id);
    return c.json({ ok: true as const });
  });

  app.post("/skills/:id{sk_[A-Za-z0-9]+}/list", deps.requireUser, async (c) => {
    const s = await ownSkill(c);
    if (!s) return c.json(fail("not_found", "That skill isn't yours, or it's gone."), 404);
    if (s.listing === "listed") return c.json({ ok: true as const, skill: ownerView(s) });
    const next = await store.putSkill({ ...s, listing: "pending" });
    return c.json({ ok: true as const, skill: ownerView(next) });
  });

  // ---------- anyone with the link ----------

  app.get("/skills/gallery", async (c) => {
    const q = c.req.query("q")?.slice(0, 80);
    const site = c.req.query("site")?.toLowerCase().replace(/^www\./, "").slice(0, 253);
    const list = await store.listSkills({ listing: "listed", q, site, limit: 60 });
    return c.json({ ok: true as const, skills: list.map(publicView) });
  });

  app.post("/skills/lookup", async (c) => {
    const body = await deps.readJson(c);
    const parsed = body.ok ? lookupRequest.safeParse(body.value) : null;
    if (!parsed?.success) return c.json(fail("invalid", "Send up to 100 skill ids."), 400);
    const found = await store.getSkills(parsed.data.ids);
    const live = found.filter((s) => !s.disabled);
    const liveIds = new Set(live.map((s) => s.id));
    return c.json({ ok: true as const, skills: live.map(publicView), gone: parsed.data.ids.filter((id) => !liveIds.has(id)) });
  });

  app.get("/skills/:id{sk_[A-Za-z0-9]+}", async (c) => {
    const s = await store.getSkill(c.req.param("id") ?? "");
    if (!s) return c.json(fail("not_found", "That skill isn't available any more."), 404);
    if (s.disabled) return c.json(fail("skill_off", "This skill was turned off."), 410);
    return c.json({ ok: true as const, skill: publicView(s) });
  });

  app.post("/skills/:id{sk_[A-Za-z0-9]+}/install", async (c) => {
    const id = await who(c);
    if (!id) return c.json(fail("unauthorized", "Missing install id."), 401);
    const s = await store.getSkill(c.req.param("id") ?? "");
    if (!s) return c.json(fail("not_found", "That skill isn't available any more."), 404);
    if (s.disabled) return c.json(fail("skill_off", "This skill was turned off."), 410);
    await store.recordSkillInstall(s.id, id);
    const fresh = (await store.getSkill(s.id))!;
    return c.json({ ok: true as const, skill: publicView(fresh) });
  });

  app.post("/skills/:id{sk_[A-Za-z0-9]+}/report", async (c) => {
    const id = await who(c);
    if (!id) return c.json(fail("unauthorized", "Missing install id."), 401);
    const body = await deps.readJson(c);
    const parsed = body.ok ? reportRequest.safeParse(body.value) : null;
    if (!parsed?.success) return c.json(fail("invalid", "Say briefly what's wrong."), 400);
    const s = await store.getSkill(c.req.param("id") ?? "");
    if (!s) return c.json(fail("not_found", "That skill isn't available any more."), 404);
    const count = await store.reportSkill(s.id, id, parsed.data.reason);
    if (count >= REPORTS_TO_UNLIST && !s.verified && s.listing === "listed") await store.putSkill({ ...s, listing: "pending" });
    return c.json({ ok: true as const });
  });

  // ---------- review (Circle team) ----------

  const requireAdmin = async (c: Context, next: () => Promise<void>) => {
    const h = c.req.header("Authorization") ?? "";
    if (!deps.adminToken || !h.startsWith("Bearer ") || !safeEqual(h.slice(7), deps.adminToken)) {
      return c.json(fail("unauthorized", "Not allowed."), 401);
    }
    await next();
  };

  app.get("/admin/skills/pending", requireAdmin, async (c) => {
    const list = await store.listSkills({ listing: "pending", limit: 200 });
    return c.json({ ok: true as const, skills: list.map(ownerView) });
  });

  app.post("/admin/skills/:id{sk_[A-Za-z0-9]+}/review", requireAdmin, async (c) => {
    const body = await deps.readJson(c);
    const parsed = body.ok ? reviewRequest.safeParse(body.value) : null;
    if (!parsed?.success) return c.json(fail("invalid", 'Send {"verdict":"approve"|"reject"}.'), 400);
    const s = await store.getSkill(c.req.param("id") ?? "");
    if (!s) return c.json(fail("not_found", "No such skill."), 404);
    const approve = parsed.data.verdict === "approve";
    const next = await store.putSkill({ ...s, listing: approve ? "listed" : "rejected", verified: approve ? (parsed.data.verified ?? s.verified) : false });
    return c.json({ ok: true as const, skill: ownerView(next) });
  });

  /** The off switch: a disabled skill stops running and disappears from every device at its next refresh. */
  app.post("/admin/skills/:id{sk_[A-Za-z0-9]+}/disable", requireAdmin, async (c) => {
    const body = await deps.readJson(c);
    const parsed = body.ok ? disableRequest.safeParse(body.value) : null;
    if (!parsed?.success) return c.json(fail("invalid", 'Send {"disabled":true|false}.'), 400);
    const s = await store.getSkill(c.req.param("id") ?? "");
    if (!s) return c.json(fail("not_found", "No such skill."), 404);
    const next = await store.putSkill({ ...s, disabled: parsed.data.disabled });
    return c.json({ ok: true as const, skill: ownerView(next) });
  });

  /** Writes the Circle team's skills (fixed ids, so it can run again after edits). */
  app.post("/admin/skills/seed", requireAdmin, async (c) => {
    const written = await writeSeedSkills(store);
    return c.json({ ok: true as const, total: SEED_SKILLS.length, written });
  });
}

/** Inserts or updates the Circle team's starter skills; returns how many changed. */
export async function writeSeedSkills(store: Store): Promise<number> {
  let written = 0;
  for (const seed of SEED_SKILLS) {
    const recipe = skillRecipe.parse(seed.recipe);
    const old = await store.getSkill(seed.id);
    const changed = !old || JSON.stringify(old.recipe) !== JSON.stringify(recipe);
    if (!changed) continue;
    await store.putSkill({
      id: seed.id,
      authorId: null,
      authorName: "Circle team",
      recipe,
      version: old ? old.version + 1 : 1,
      listing: "listed",
      disabled: old?.disabled ?? false,
      verified: true,
    });
    written++;
  }
  return written;
}
