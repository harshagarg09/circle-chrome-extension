/**
 * Version 1 actions and selection types.
 * The extension ranks actions per selection and shows the top 3 (keys 1, 2, 3;
 * Enter runs the first; Tab shows the rest). "S" always saves.
 */
export const actionIds = [
  "summarize",
  "explain",
  "ask",
  "draft-reply",
  "add-to-calendar",
  "copy-table",
  "save",
] as const;

export type ActionId = (typeof actionIds)[number];

export const selectionTypes = [
  "text",
  "table",
  "chart",
  "image",
  "price",
  "event",
  "address",
  "code",
  "email",
  "form",
] as const;

export type SelectionType = (typeof selectionTypes)[number];

export const selectionMethods = ["hover", "click", "box", "loop", "voice"] as const;
export type SelectionMethod = (typeof selectionMethods)[number];

/** Default label for each action; actions may make it specific ("Explain this chart"). */
export const actionLabels: Record<ActionId, string> = {
  summarize: "Summarize",
  explain: "Explain",
  ask: "Ask anything",
  "draft-reply": "Draft a reply",
  "add-to-calendar": "Add to calendar",
  "copy-table": "Copy as table",
  save: "Save to folder",
};

/** Keys that always work, regardless of ranking. */
export const fixedKeys = {
  save: "s",
  more: "Tab",
  runTop: "Enter",
  cancel: "Escape",
} as const;

/** How many ready actions the card shows. */
export const READY_ACTION_COUNT = 3;

/** Free plan limits (from the pricing plan). */
export const freePlan = {
  circlesPerDay: 25,
  folders: 3,
  historyDays: 30,
} as const;

export const proPlan = {
  priceUsdPerMonth: 5,
  /** Fair use: high enough that people never meet it, low enough to stop scripts. */
  circlesPerDay: 500,
  folders: null,
  historyDays: null,
} as const;

export type PlanId = "free" | "pro";
export const plans = { free: freePlan, pro: proPlan } as const;
