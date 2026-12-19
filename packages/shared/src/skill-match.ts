import type { SelectionType } from "./actions";

/**
 * The parts of community skills that the overlay and pages need, without zod, so they
 * stay small. The schemas live in ./skills, which re-exports everything here.
 */
export const SKILL_FORMAT = 1;

/** What a skill makes, mapped onto the built-in result pipelines. */
export const skillOutputs = ["answer", "draft", "table", "event"] as const;
export type SkillOutput = (typeof skillOutputs)[number];

export const skillOutputLabels: Record<SkillOutput, string> = {
  answer: "An answer",
  draft: "Text to paste (a draft)",
  table: "A table",
  event: "A calendar event",
};

/** Gallery state: shared by link always; listed publicly only after review. */
export const skillListings = ["none", "pending", "listed", "rejected"] as const;
export type SkillListing = (typeof skillListings)[number];

export const SKILL_ID = /^sk_[A-Za-z0-9]{16}$/;

/** Does this skill belong in the action card for this selection? */
export function skillMatches(recipe: { sites: readonly string[]; types: readonly SelectionType[] }, hostname: string, type: SelectionType): "site" | "any" | null {
  if (recipe.types.length && !recipe.types.includes(type)) return null;
  if (!recipe.sites.length) return "any";
  const host = hostname.toLowerCase().replace(/^www\./, "");
  return recipe.sites.some((s) => host === s || host.endsWith(`.${s}`)) ? "site" : null;
}

/** The built-in pipeline that makes each kind of result. */
export const skillPipeline = {
  answer: "ask",
  draft: "draft-reply",
  table: "copy-table",
  event: "add-to-calendar",
} as const satisfies Record<SkillOutput, string>;
