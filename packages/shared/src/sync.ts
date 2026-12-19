/**
 * Sync rules shared by the extension and the API. No dependencies, so the
 * extension's background can use them without pulling in a validation library.
 *
 * Every synced record carries a time per field. Merging two copies keeps, for each
 * field, the value edited last. So a note edited on one laptop and a folder change
 * made on another both survive. Deleting is a field too ("deleted"), so a delete
 * wins over earlier edits and loses to later ones (for example, an undo).
 */

export const syncKinds = ["folder", "item", "history", "fact", "blocked"] as const;
export type SyncKind = (typeof syncKinds)[number];

export type FieldValue = string | number | boolean | null | FieldValue[] | { [k: string]: FieldValue };

export interface SyncRecord {
  id: string;
  kind: SyncKind;
  fields: Record<string, FieldValue>;
  /** Milliseconds since 1970 for each field's last edit. */
  times: Record<string, number>;
}

/** Fields every record has. */
export interface BaseFields {
  deleted: boolean;
  createdAt: number;
}

/** A stable order for two values edited at the same moment, so every device agrees. */
function tieBreak(a: FieldValue | undefined, b: FieldValue | undefined): boolean {
  return JSON.stringify(b ?? null) > JSON.stringify(a ?? null);
}

/** Merge an incoming copy into the current one. Returns a new record; neither input changes. */
export function mergeRecord(current: SyncRecord | undefined, incoming: SyncRecord): SyncRecord {
  if (!current) return { ...incoming, fields: { ...incoming.fields }, times: { ...incoming.times } };
  const fields = { ...current.fields };
  const times = { ...current.times };
  for (const key of Object.keys(incoming.fields)) {
    const t = incoming.times[key] ?? 0;
    const mine = times[key] ?? -1;
    if (t > mine || (t === mine && tieBreak(fields[key], incoming.fields[key]))) {
      fields[key] = incoming.fields[key]!;
      times[key] = t;
    }
  }
  return { id: current.id, kind: current.kind, fields, times };
}

/** True when merging `incoming` would change nothing (used to skip writes). */
export function sameRecord(a: SyncRecord, b: SyncRecord): boolean {
  const keys = new Set([...Object.keys(a.fields), ...Object.keys(b.fields)]);
  for (const k of keys) {
    if (JSON.stringify(a.fields[k] ?? null) !== JSON.stringify(b.fields[k] ?? null)) return false;
    if ((a.times[k] ?? 0) !== (b.times[k] ?? 0)) return false;
  }
  return true;
}

/** Apply a local edit: set fields and stamp them with `now`. */
export function editRecord(rec: SyncRecord, changes: Record<string, FieldValue>, now = Date.now()): SyncRecord {
  const fields = { ...rec.fields };
  const times = { ...rec.times };
  for (const [k, v] of Object.entries(changes)) {
    fields[k] = v;
    // Never go backwards in time, even if this device's clock is behind.
    times[k] = Math.max(now, (times[k] ?? 0) + 1);
  }
  return { ...rec, fields, times };
}

/** A new record with every field stamped now. */
export function newRecord(id: string, kind: SyncKind, fields: Record<string, FieldValue>, now = Date.now()): SyncRecord {
  const all: Record<string, FieldValue> = { deleted: false, createdAt: now, ...fields };
  return { id, kind, fields: all, times: Object.fromEntries(Object.keys(all).map((k) => [k, now])) };
}

export const isDeleted = (r: SyncRecord) => r.fields.deleted === true;

/** Limits that keep a single sync request reasonable. */
export const SYNC_PUSH_MAX = 200;
export const SYNC_PULL_PAGE = 500;
