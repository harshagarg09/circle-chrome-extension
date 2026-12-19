import { SKILL_ID, skillOutputs } from "@circle/shared/skill-match";
import type { PublicSkill, SkillRecipeInput } from "@circle/shared/skills";
import { installedSkills, SKILLS_KEY, type InstalledSkill } from "../library/skills-store";

export { installedSkills, SKILLS_KEY, type InstalledSkill };
import { API_URL } from "../config";
import { authedFetch } from "../library/auth";
import { installId } from "./ai";
import { track } from "./telemetry";

/**
 * Community skills on this device. Installed skills are kept with their recipes so the
 * action card can match them instantly; running one sends only its id, and the server
 * loads the recipe. A daily refresh drops skills that were turned off or deleted.
 */

const REMOVED_KEY = "circle.skillsRemoved";

export type SkillMessage =
  | { type: "circle/skills/installed" }
  | { type: "circle/skills/install"; id: string }
  | { type: "circle/skills/remove"; id: string }
  | { type: "circle/skills/refresh" }
  | { type: "circle/skills/seen-removed" }
  | { type: "circle/skills/get"; id: string }
  | { type: "circle/skills/gallery"; q?: string; site?: string }
  | { type: "circle/skills/mine" }
  | { type: "circle/skills/save"; id?: string; recipe: SkillRecipeInput }
  | { type: "circle/skills/delete"; id: string }
  | { type: "circle/skills/list"; id: string }
  | { type: "circle/skills/report"; id: string; reason: string }
  | { type: "circle/skills/compose"; draft: Partial<SkillRecipeInput> };

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };


async function setInstalled(list: InstalledSkill[]) {
  await chrome.storage.local.set({ [SKILLS_KEY]: list });
}

/** Skills removed by the refresh because they were turned off, so settings can say so once. */
export async function removedSkillNames(): Promise<string[]> {
  return ((await chrome.storage.local.get(REMOVED_KEY))[REMOVED_KEY] as string[] | undefined) ?? [];
}

const OFFLINE = "Can't reach Circle right now. Try again in a moment.";

/** Calls the API as the signed-in user when there is one, else as this install. */
async function call(path: string, init: RequestInit = {}): Promise<Response | null> {
  const headers = { "Content-Type": "application/json", "X-Circle-Install": await installId(), ...(init.headers as Record<string, string> | undefined) };
  const req = { ...init, headers };
  try {
    return (await authedFetch(path, req)) ?? (await fetch(`${API_URL}${path}`, req));
  } catch {
    return null;
  }
}

async function errorOf(res: Response | null): Promise<string> {
  if (!res) return OFFLINE;
  const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
  return body?.error?.message ?? OFFLINE;
}

/**
 * A light shape check on a skill from the API (the API validates recipes; zod stays out
 * of the service worker to keep it small). Anything odd is dropped, never run.
 */
export function asSkill(x: unknown): PublicSkill | null {
  const s = x as Partial<PublicSkill> | null;
  const r = s?.recipe as Partial<PublicSkill["recipe"]> | undefined;
  const text = (v: unknown, max: number) => typeof v === "string" && v.length <= max;
  const list = (v: unknown) => Array.isArray(v) && v.every((i) => typeof i === "string");
  if (!s || !SKILL_ID.test(String(s.id)) || !r) return null;
  if (!text(r.name, 60) || !text(r.instruction, 1500) || !text(r.description ?? "", 200)) return null;
  if (!skillOutputs.includes(r.output as never) || !list(r.sites) || !list(r.types)) return null;
  if (r.input !== undefined && !text(r.input?.label, 80)) return null;
  if (typeof s.author !== "string" || typeof s.verified !== "boolean") return null;
  return s as PublicSkill;
}

async function readSkill(res: Response): Promise<PublicSkill | null> {
  const body = (await res.json().catch(() => null)) as { skill?: unknown } | null;
  return asSkill(body?.skill);
}

export async function installSkill(id: string, opts: { mine?: boolean } = {}): Promise<Result<{ skill: InstalledSkill }>> {
  const res = await call(`/skills/${id}/install`, { method: "POST", body: "{}" });
  if (!res?.ok) return { ok: false, error: await errorOf(res) };
  const skill = await readSkill(res);
  if (!skill) return { ok: false, error: "That skill couldn't be read." };
  const list = (await installedSkills()).filter((s) => s.id !== id);
  const entry: InstalledSkill = { ...skill, installedAt: Date.now(), ...(opts.mine ? { mine: true } : {}) };
  await setInstalled([entry, ...list]);
  void track("skill_installed", { verified: skill.verified });
  return { ok: true, skill: entry };
}

export async function removeSkill(id: string) {
  await setInstalled((await installedSkills()).filter((s) => s.id !== id));
}

/** Brings recipes up to date and drops skills that were turned off or deleted. */
export async function refreshSkills(): Promise<{ removed: string[] }> {
  const list = await installedSkills();
  if (!list.length) return { removed: [] };
  const res = await call("/skills/lookup", { method: "POST", body: JSON.stringify({ ids: list.map((s) => s.id) }) });
  if (!res?.ok) return { removed: [] };
  const body = (await res.json().catch(() => null)) as { skills?: unknown[]; gone?: string[] } | null;
  const fresh = new Map(
    (body?.skills ?? []).flatMap((s) => {
      const k = asSkill(s);
      return k ? [[k.id, k] as const] : [];
    }),
  );
  const gone = new Set(body?.gone ?? []);
  const removed = list.filter((s) => gone.has(s.id));
  await setInstalled(list.filter((s) => !gone.has(s.id)).map((s) => ({ ...s, ...(fresh.get(s.id) ?? {}) })));
  if (removed.length) {
    await chrome.storage.local.set({ [REMOVED_KEY]: [...(await removedSkillNames()), ...removed.map((s) => s.recipe.name)].slice(-10) });
  }
  return { removed: removed.map((s) => s.recipe.name) };
}

async function handle(msg: SkillMessage): Promise<unknown> {
  switch (msg.type) {
    case "circle/skills/installed":
      return { ok: true, skills: await installedSkills(), removed: await removedSkillNames() };
    case "circle/skills/install":
      return installSkill(msg.id);
    case "circle/skills/remove":
      await removeSkill(msg.id);
      return { ok: true };
    case "circle/skills/seen-removed":
      await chrome.storage.local.remove(REMOVED_KEY);
      return { ok: true };
    case "circle/skills/refresh":
      await chrome.storage.local.remove(REMOVED_KEY);
      return { ok: true, ...(await refreshSkills()) };
    case "circle/skills/get": {
      const res = await call(`/skills/${msg.id}`);
      if (!res?.ok) return { ok: false, error: await errorOf(res) };
      return { ok: true, skill: await readSkill(res) };
    }
    case "circle/skills/gallery": {
      const qs = new URLSearchParams();
      if (msg.q) qs.set("q", msg.q);
      if (msg.site) qs.set("site", msg.site);
      const res = await call(`/skills/gallery?${qs}`);
      if (!res?.ok) return { ok: false, error: await errorOf(res) };
      return { ok: true, ...((await res.json()) as object) };
    }
    case "circle/skills/mine": {
      const res = await authedFetch("/skills/mine").catch(() => null);
      if (!res) return { ok: false, error: "Sign in to write and share skills." };
      if (!res.ok) return { ok: false, error: await errorOf(res) };
      return { ok: true, ...((await res.json()) as object) };
    }
    case "circle/skills/save": {
      const res = await authedFetch(msg.id ? `/skills/${msg.id}` : "/skills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recipe: msg.recipe }),
      }).catch(() => null);
      if (!res) return { ok: false, error: "Sign in to write and share skills." };
      if (!res.ok) return { ok: false, error: await errorOf(res) };
      const skill = await readSkill(res);
      if (!skill) return { ok: false, error: "That skill couldn't be read." };
      // Your own skills are ready to use as soon as you save them.
      const installed = await installSkill(skill.id, { mine: true });
      if (!msg.id) void track("skill_created", { output: skill.recipe.output });
      return installed.ok ? { ok: true, skill: installed.skill } : { ok: true, skill };
    }
    case "circle/skills/delete": {
      const res = await authedFetch(`/skills/${msg.id}`, { method: "DELETE" }).catch(() => null);
      if (!res?.ok) return { ok: false, error: await errorOf(res) };
      await removeSkill(msg.id);
      return { ok: true };
    }
    case "circle/skills/list": {
      const res = await authedFetch(`/skills/${msg.id}/list`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => null);
      if (!res?.ok) return { ok: false, error: await errorOf(res) };
      return { ok: true, skill: await readSkill(res) };
    }
    case "circle/skills/report": {
      const res = await call(`/skills/${msg.id}/report`, { method: "POST", body: JSON.stringify({ reason: msg.reason }) });
      if (!res?.ok) return { ok: false, error: await errorOf(res) };
      return { ok: true };
    }
    case "circle/skills/compose": {
      const hash = `#skills/new?draft=${encodeURIComponent(JSON.stringify(msg.draft))}`;
      await chrome.tabs.create({ url: chrome.runtime.getURL(`/settings.html${hash}`) });
      return { ok: true };
    }
  }
}

export function listenForSkills() {
  chrome.runtime.onMessage.addListener((msg: SkillMessage, _sender, sendResponse) => {
    if (typeof msg?.type !== "string" || !msg.type.startsWith("circle/skills/")) return;
    handle(msg).then(sendResponse, (e: unknown) => sendResponse({ ok: false, error: String(e) }));
    return true;
  });
  chrome.alarms.create("circle-skills", { periodInMinutes: 12 * 60, delayInMinutes: 2 });
  chrome.alarms.onAlarm.addListener((a) => {
    if (a.name === "circle-skills") void refreshSkills();
  });
}
