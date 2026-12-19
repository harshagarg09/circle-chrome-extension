import { z } from "zod";
import { selectionTypes } from "./actions";
import { SKILL_FORMAT, skillListings, skillOutputs } from "./skill-match";

export * from "./skill-match";

/**
 * Community skills. A skill is a recipe, never code: Chrome's rules ban running code
 * downloaded from a server, and a recipe can only steer the same gateway, guard and
 * result kinds as the built-in actions.
 *
 * Version 1 recipes make one result from what was circled. Later versions add steps
 * (open, fill, submit) through the browser action language; `format` lets old recipes
 * keep working when that arrives.
 */

/** A site rule is a bare hostname; it matches the host and its subdomains ("linkedin.com" matches "www.linkedin.com"). */
const hostname = z
  .string()
  .trim()
  .toLowerCase()
  .transform((s) => s.replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, ""))
  .pipe(z.string().regex(/^(?=.{3,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/, "Use a site name like linkedin.com"));

/** Links are not allowed in a skill's own words, so a skill can't steer people to another site. */
const NO_LINKS = /(https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(com|in|io|net|org|ly|co|app|xyz|link)\/\S*/i;

const words = (min: number, max: number, what: string) =>
  z
    .string()
    .trim()
    .min(min, `${what} is too short`)
    .max(max, `${what} is too long`)
    .refine((s) => !NO_LINKS.test(s), `${what} can't contain links`);

export const skillRecipe = z.object({
  format: z.literal(SKILL_FORMAT).default(SKILL_FORMAT),
  name: words(3, 60, "The name"),
  description: words(0, 200, "The description").default(""),
  /** What to do with the circled content, in plain words. */
  instruction: words(10, 1500, "The instruction"),
  output: z.enum(skillOutputs),
  /** Where it shows up. Empty = any site. */
  sites: z.array(hostname).max(10).default([]),
  /** What it shows up for. Empty = anything. */
  types: z.array(z.enum(selectionTypes)).max(selectionTypes.length).default([]),
  /** One question asked before running, answered in the action card's box. */
  input: z.object({ label: words(2, 80, "The question") }).optional(),
});
export type SkillRecipe = z.infer<typeof skillRecipe>;
export type SkillRecipeInput = z.input<typeof skillRecipe>;

/** What anyone with the link can see. */
export const publicSkill = z.object({
  id: z.string(),
  recipe: skillRecipe,
  author: z.string(),
  /** Written or checked by the Circle team. */
  verified: z.boolean(),
  listing: z.enum(skillListings),
  installs: z.number().int(),
  version: z.number().int(),
  updatedAt: z.string(),
});
export type PublicSkill = z.infer<typeof publicSkill>;

/** The first problem with a draft recipe, in words a person can act on. */
export function recipeProblem(input: unknown): string | null {
  const r = skillRecipe.safeParse(input);
  return r.success ? null : (r.error.issues[0]?.message ?? "That skill isn't valid.");
}
