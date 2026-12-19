import type { AuthProvider } from "@circle/shared/api";
import { account, AuthError, authedFetch, limits, signIn, signOut } from "../library/auth";
import {
  createFolder,
  ensureDefaultFolder,
  FolderLimitError,
  listFolders,
  markAllDirty,
  migrateLegacySaved,
  pruneHistory,
  recordHistory,
  saveItem,
  setChangeListener,
  updateItem,
  type NewHistory,
  type NewItem,
} from "../library/repo";
import { lastSyncedAt, resetSync, syncNow, type SyncStatus } from "../library/sync";
import { setTelemetryPlan, track } from "./telemetry";
import { listenForTrust, refreshMirrors } from "./trust";

const LAST_FOLDER = "circle.lastFolder";
let lastStatus: SyncStatus = { state: "off" };

/** Messages the page overlay and the side panel send to the background. */
export type LibraryMessage =
  | { type: "circle/lib/folders" }
  | { type: "circle/lib/save"; item: Omit<NewItem, "folderId">; folderId: string | null; newFolder?: string }
  | { type: "circle/lib/undo"; id: string }
  | { type: "circle/lib/history"; entry: NewHistory }
  | { type: "circle/account"; refresh?: boolean }
  | { type: "circle/signin"; provider: AuthProvider | "dev"; email?: string }
  | { type: "circle/signout" }
  | { type: "circle/sync" }
  | { type: "circle/checkout" }
  | { type: "circle/pro-notify"; on: boolean }
  | { type: "circle/export" }
  | { type: "circle/delete-account" };

let timer: ReturnType<typeof setTimeout> | undefined;
/** A few seconds after the last change, upload it. */
function scheduleSync() {
  clearTimeout(timer);
  timer = setTimeout(() => void runSync(), 3000);
}

async function runSync() {
  lastStatus = { state: "syncing" };
  lastStatus = await syncNow();
  if (lastStatus.state === "ok") await refreshMirrors(); // blocked sites or facts may have come from another device
  return lastStatus;
}

async function handle(msg: LibraryMessage): Promise<unknown> {
  switch (msg.type) {
    case "circle/lib/folders": {
      await ensureDefaultFolder();
      const [folders, lim, got] = await Promise.all([listFolders(), limits(), chrome.storage.local.get(LAST_FOLDER)]);
      const last = got[LAST_FOLDER] as string | undefined;
      return {
        folders: folders.map((f) => ({ id: f.id, name: f.name, count: f.count })),
        lastFolderId: folders.some((f) => f.id === last) ? last : folders[0]?.id ?? null,
        maxFolders: lim.folders,
      };
    }
    case "circle/lib/save": {
      let folderId = msg.folderId;
      let folderName: string | null = null;
      if (msg.newFolder?.trim()) {
        try {
          const f = await createFolder(msg.newFolder, (await limits()).folders);
          folderId = f.id;
          folderName = f.name;
        } catch (e) {
          return { ok: false, error: e instanceof FolderLimitError || e instanceof Error ? e.message : "That didn't save." };
        }
      }
      const item = await saveItem({ ...msg.item, folderId });
      void track("saved", { hasNote: !!msg.item.note });
      if (folderId) await chrome.storage.local.set({ [LAST_FOLDER]: folderId });
      folderName ??= (await listFolders()).find((f) => f.id === folderId)?.name ?? null;
      return { ok: true, id: item.id, folderName };
    }
    case "circle/lib/undo":
      await updateItem(msg.id, { deleted: true });
      void track("undo", { actionId: "save" });
      return { ok: true };
    case "circle/lib/history":
      await recordHistory(msg.entry);
      return { ok: true };
    case "circle/account": {
      const before = await account(false);
      const state = await account(msg.refresh !== false);
      if (state.signedIn && state.me) {
        setTelemetryPlan(state.me.plan);
        if (before.signedIn && before.me?.plan === "free" && state.me.plan === "pro") void track("upgraded", { plan: "pro" });
      }
      if (state.signedIn && msg.refresh !== false) void runSync();
      return { ...state, sync: lastStatus.state === "off" && state.signedIn ? { state: "ok", at: await lastSyncedAt() } : lastStatus };
    }
    case "circle/signin": {
      try {
        await signIn(msg.provider, msg.email);
      } catch (e) {
        return { ok: false, error: e instanceof AuthError ? e.message : "Sign-in didn't work. Please try again." };
      }
      // Everything saved on this device before goes up to the account, then the account comes down.
      await markAllDirty();
      await resetSync();
      await runSync();
      return { ok: true };
    }
    case "circle/signout":
      await signOut();
      await resetSync();
      lastStatus = { state: "off" };
      return { ok: true };
    case "circle/sync":
      return runSync();
    case "circle/checkout": {
      const res = await authedFetch("/billing/checkout", { method: "POST" });
      const body = (await res?.json().catch(() => null)) as { url?: string; error?: { message: string } } | null;
      if (!res?.ok || !body?.url) return { ok: false, error: body?.error?.message ?? "Please sign in first." };
      await chrome.tabs.create({ url: body.url });
      return { ok: true };
    }
    case "circle/pro-notify": {
      const res = await authedFetch("/pro/notify", { method: msg.on ? "POST" : "DELETE" });
      if (!res?.ok) return { ok: false, error: res ? "Couldn't save that right now. Try again in a moment." : "Please sign in first." };
      void track("pro_notify", { on: msg.on });
      await account(true); // so the panel and settings show the new state straight away
      return { ok: true };
    }
    case "circle/export": {
      const res = await authedFetch("/account/export");
      if (!res?.ok) return { ok: false, error: "Couldn't export right now." };
      return { ok: true, json: await res.text() };
    }
    case "circle/delete-account": {
      const res = await authedFetch("/account", { method: "DELETE" });
      if (!res?.ok) return { ok: false, error: "Couldn't delete the account right now." };
      await signOut();
      await resetSync();
      lastStatus = { state: "off" };
      return { ok: true };
    }
  }
}

export function listenForLibrary() {
  setChangeListener(scheduleSync);
  listenForTrust(scheduleSync);

  chrome.runtime.onMessage.addListener((msg: LibraryMessage, _sender, sendResponse) => {
    if (typeof msg?.type !== "string" || !(msg.type.startsWith("circle/lib/") || ["circle/account", "circle/signin", "circle/signout", "circle/sync", "circle/checkout", "circle/pro-notify", "circle/export", "circle/delete-account"].includes(msg.type))) return;
    handle(msg).then(sendResponse, (e: unknown) => sendResponse({ ok: false, error: String(e) }));
    return true;
  });

  chrome.alarms.create("circle-sync", { periodInMinutes: 10 });
  chrome.alarms.create("circle-prune", { periodInMinutes: 24 * 60, delayInMinutes: 1 });
  chrome.alarms.onAlarm.addListener((a) => {
    if (a.name === "circle-sync") void runSync();
    if (a.name === "circle-prune") void limits().then((l) => pruneHistory(l.historyDays));
  });

  void migrateLegacySaved().catch(() => 0);
  void runSync();
}
