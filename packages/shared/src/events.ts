/**
 * Telemetry events (tier 1 of "Learning from users").
 * Rule: no event may carry page text, titles or full URLs. Domain only.
 * Adding an event here is the only way to ship one, so every new event is reviewed.
 */
export const telemetryEvents = {
  circle_started: ["method", "domain"],
  selection_made: ["type", "snapLevel", "ms"],
  actions_offered: ["actionIds", "ms"],
  action_chosen: ["actionId", "position"],
  result_shown: ["actionId", "model", "firstWordMs", "totalMs"],
  result_feedback: ["actionId", "value"],
  undo: ["actionId"],
  reselect: ["actionId"],
  draft_inserted: ["tone", "edited"],
  saved: ["hasNote"],
  event_added: ["provider"],
  error: ["code", "actionId", "domain"],
  onboarding_step: ["step", "consentGiven"],
  upgrade_shown: ["plan"],
  upgraded: ["plan"],
  pro_notify: ["on"],
  skill_installed: ["verified"],
  skill_created: ["output"],
  skill_run: ["verified", "output"],
} as const;

export type TelemetryEventName = keyof typeof telemetryEvents;

/** Reduce a URL to its domain before it can go into an event. */
export function domainOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}
