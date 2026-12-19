import { SYNC_PUSH_MAX, type SyncRecord } from "@circle/shared/sync";
import { authedFetch, isSignedIn } from "./auth";
import { applyRemote, dirtyRecords, getMeta, markClean, setMeta } from "./repo";

/**
 * Keeps this device and the account in step: upload local changes, then download
 * everything changed since the last pull. Safe to call any time; runs one at a time.
 */
const CURSOR = "sync.cursor";
const LAST = "sync.lastAt";

export type SyncStatus = { state: "off" } | { state: "syncing" } | { state: "ok"; at: number } | { state: "offline"; at: number | null };

let running: Promise<SyncStatus> | null = null;
let again = false;

export function syncNow(): Promise<SyncStatus> {
  if (running) {
    again = true; // something changed mid-sync: run once more after
    return running;
  }
  running = (async () => {
    let status: SyncStatus;
    do {
      again = false;
      status = await syncOnce();
    } while (again && status.state === "ok");
    return status;
  })().finally(() => {
    running = null;
  });
  return running;
}

async function syncOnce(): Promise<SyncStatus> {
  if (!(await isSignedIn())) return { state: "off" };
  const last = (await getMeta<number>(LAST)) ?? null;
  try {
    // Upload.
    for (let round = 0; round < 50; round++) {
      const batch = await dirtyRecords(SYNC_PUSH_MAX);
      if (!batch.length) break;
      const res = await authedFetch("/sync/push", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ records: batch }) });
      if (!res) return { state: "off" };
      if (!res.ok) return { state: "offline", at: last };
      await markClean(batch);
    }
    // Download.
    const since = (await getMeta<string>(CURSOR)) ?? "0";
    let path = `/sync/pull?since=${encodeURIComponent(since)}`;
    let cursor = since;
    for (let page = 0; page < 200; page++) {
      const res = await authedFetch(path);
      if (!res) return { state: "off" };
      if (!res.ok) return { state: "offline", at: last };
      const body = (await res.json()) as { records: SyncRecord[]; cursor: string; more: boolean; next: string | null };
      await applyRemote(body.records);
      cursor = body.cursor;
      if (!body.more || !body.next) break;
      path = `/sync/pull?since=${encodeURIComponent(since)}&after=${encodeURIComponent(body.next)}`;
    }
    await setMeta(CURSOR, cursor);
    const at = Date.now();
    await setMeta(LAST, at);
    return { state: "ok", at };
  } catch {
    return { state: "offline", at: last };
  }
}

/** Forget where we were, so the next sync downloads everything (after signing in). */
export async function resetSync(): Promise<void> {
  await setMeta(CURSOR, "0");
  await setMeta(LAST, null);
}

export async function lastSyncedAt(): Promise<number | null> {
  return (await getMeta<number>(LAST)) ?? null;
}
