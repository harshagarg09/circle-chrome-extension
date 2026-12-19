import type { PublicSkill } from "@circle/shared/skills";

/** Installed community skills live in local storage, so the action card reads them without waking the service worker. */
export const SKILLS_KEY = "circle.skills";

export interface InstalledSkill extends PublicSkill {
  installedAt: number;
  /** Mine: I wrote it. */
  mine?: boolean;
}

export async function installedSkills(): Promise<InstalledSkill[]> {
  const list = (await chrome.storage.local.get(SKILLS_KEY))[SKILLS_KEY];
  return Array.isArray(list) ? (list as InstalledSkill[]) : [];
}
