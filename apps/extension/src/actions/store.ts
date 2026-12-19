import type { ActionId, SelectionType } from "@circle/shared/actions";
import type { PickCounts } from "./rank";

/**
 * Small on-device stores. Phase 3 moves saved items into the Library database (Dexie)
 * and syncs them; these keys are migrated then.
 */
const PICKS = "circle.picks";
const MEMORY = "circle.memory";

export interface Memory {
  firstName?: string;
  signoff?: string;
}

const area = () => chrome.storage.local;

/** crypto.randomUUID only exists on https pages; content scripts also run on http ones. */
export function newId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export async function getPicks(): Promise<PickCounts> {
  return ((await area().get(PICKS))[PICKS] as PickCounts | undefined) ?? {};
}

export async function recordPick(type: SelectionType, action: ActionId): Promise<void> {
  const picks = await getPicks();
  const forType = (picks[type] ??= {});
  forType[action] = (forType[action] ?? 0) + 1;
  await area().set({ [PICKS]: picks });
}

export async function getMemory(): Promise<Memory> {
  return ((await area().get(MEMORY))[MEMORY] as Memory | undefined) ?? {};
}
