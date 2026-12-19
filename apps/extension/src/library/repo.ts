import type { SelectionType } from "@circle/shared/actions";
import type { Citation } from "@circle/shared/cite";
import { editRecord, mergeRecord, newRecord, sameRecord, type FieldValue, type SyncKind, type SyncRecord } from "@circle/shared/sync";
import { newId } from "../actions/store";
import {
  db,
  DEFAULT_FOLDER_ID,
  DEFAULT_FOLDER_NAME,
  fromRecord,
  tableFor,
  toRecord,
  type AnyRow,
  type CircleDb,
  type BlockedSite,
  type Fact,
  type Folder,
  type HistoryEntry,
  type Item,
} from "./db";

/** Called after every local change, so the background can schedule a sync. */
let onChange: () => void = () => undefined;
export const setChangeListener = (fn: () => void) => {
  onChange = fn;
};

const table = (d: CircleDb, kind: SyncKind) => d.table<AnyRow, string>(tableFor[kind]);

async function create<T extends AnyRow>(kind: SyncKind, fields: Record<string, FieldValue>, id = newId(), d = db()): Promise<T> {
  const row = fromRecord<T>(newRecord(id, kind, fields), 1);
  await table(d, kind).put(row);
  onChange();
  return row;
}

/** Change fields of a row, stamping each with the edit time. */
export async function edit(kind: SyncKind, id: string, changes: Record<string, FieldValue>, d = db()): Promise<void> {
  await d.transaction("rw", table(d, kind), async () => {
    const row = await table(d, kind).get(id);
    if (!row) return;
    await table(d, kind).put(fromRecord(editRecord(toRecord(kind, row), changes), 1));
  });
  onChange();
}

// ---------- folders ----------

export interface FolderView extends Folder {
  count: number;
}

export async function listFolders(d = db()): Promise<FolderView[]> {
  const [folders, items] = await Promise.all([d.folders.toArray(), d.items.toArray()]);
  const counts = new Map<string, number>();
  for (const i of items) if (!i.deleted && i.folderId) counts.set(i.folderId, (counts.get(i.folderId) ?? 0) + 1);
  return folders
    .filter((f) => !f.deleted)
    .sort((a, b) => a.position - b.position || a.createdAt - b.createdAt)
    .map((f) => ({ ...f, count: counts.get(f.id) ?? 0 }));
}

/** The folder new saves go to when the user has none yet. */
export async function ensureDefaultFolder(d = db()): Promise<void> {
  const live = (await d.folders.toArray()).filter((f) => !f.deleted);
  if (live.length) return;
  const existing = await d.folders.get(DEFAULT_FOLDER_ID);
  if (existing) await edit("folder", DEFAULT_FOLDER_ID, { deleted: false }, d);
  else await create<Folder>("folder", { name: DEFAULT_FOLDER_NAME, position: 0 }, DEFAULT_FOLDER_ID, d);
}

export class FolderLimitError extends Error {}

export async function createFolder(name: string, maxFolders: number | null, d = db()): Promise<Folder> {
  const clean = name.replace(/\s+/g, " ").trim().slice(0, 60);
  if (!clean) throw new Error("A folder needs a name.");
  const folders = await listFolders(d);
  const same = folders.find((f) => f.name.toLowerCase() === clean.toLowerCase());
  if (same) return same;
  if (maxFolders !== null && folders.length >= maxFolders) throw new FolderLimitError(`Free has ${maxFolders} folders. Pro has as many as you like.`);
  return create<Folder>("folder", { name: clean, position: folders.length }, newId(), d);
}

export const renameFolder = (id: string, name: string) => edit("folder", id, { name: name.trim().slice(0, 60) });

/** Deleting a folder keeps its items: they move to no folder ("Unfiled"). */
export async function deleteFolder(id: string, d = db()): Promise<void> {
  const items = await d.items.where("folderId").equals(id).toArray();
  for (const i of items) await edit("item", i.id, { folderId: null }, d);
  await edit("folder", id, { deleted: true }, d);
}

// ---------- items ----------

export interface NewItem {
  folderId: string | null;
  type: SelectionType;
  label: string;
  content: string;
  note: string;
  sourceUrl: string;
  sourceTitle: string;
  siteName: string;
  citation: Citation | null;
}

export async function saveItem(input: NewItem, d = db()): Promise<Item> {
  const fields: Record<string, FieldValue> = {
    ...input,
    content: input.content.slice(0, 20000),
    note: input.note.slice(0, 2000),
    citation: input.citation as unknown as FieldValue,
  };
  return create<Item>("item", fields, newId(), d);
}

export const updateItem = (id: string, changes: Partial<Pick<Item, "note" | "folderId" | "deleted">>) =>
  edit("item", id, changes as Record<string, FieldValue>);

export async function listItems(folderId: string | "all" | "unfiled", d = db()): Promise<Item[]> {
  const all = await d.items.orderBy("createdAt").reverse().toArray();
  return all.filter(
    (i) => !i.deleted && (folderId === "all" || (folderId === "unfiled" ? !i.folderId : i.folderId === folderId)),
  );
}

// ---------- history ----------

export interface NewHistory {
  actionId: string;
  type: SelectionType;
  label: string;
  url: string;
  title: string;
  snippet: string;
}

export async function recordHistory(entry: NewHistory, d = db()): Promise<void> {
  let domain = "";
  try {
    domain = new URL(entry.url).hostname.replace(/^www\./, "");
  } catch {
    // keep empty
  }
  await create<HistoryEntry>("history", { ...entry, domain, snippet: entry.snippet.slice(0, 140) }, newId(), d);
}

export async function listHistory(d = db()): Promise<HistoryEntry[]> {
  return (await d.history.orderBy("createdAt").reverse().toArray()).filter((h) => !h.deleted);
}

export const deleteHistory = (id: string) => edit("history", id, { deleted: true });

export async function clearHistory(d = db()): Promise<void> {
  for (const h of await listHistory(d)) await edit("history", h.id, { deleted: true }, d);
}

/** Free keeps 30 days of history. Old entries are removed here; the server removes its copy daily. */
export async function pruneHistory(days: number | null, d = db()): Promise<number> {
  if (days === null) return 0;
  const cutoff = Date.now() - days * 86400_000;
  return d.history.where("createdAt").below(cutoff).delete();
}

// ---------- what Circle learned ----------

export async function listFacts(d = db()): Promise<Fact[]> {
  return (await d.facts.toArray()).filter((f) => !f.deleted).sort((a, b) => a.createdAt - b.createdAt);
}

/** One fact per kind for sign-off and name: learning again updates it rather than adding another. */
export async function learnFact(kind: Fact["kind"], value: string, d = db()): Promise<void> {
  const clean = value.replace(/\s+/g, " ").trim().slice(0, 120);
  if (!clean) return;
  const same = await d.facts.where("kind").equals(kind).toArray();
  // Something the user deleted stays forgotten: never learn the same thing back.
  if (same.some((f) => f.deleted && f.value === clean)) return;
  const live = same.find((f) => !f.deleted);
  if (live) {
    if (live.value !== clean) await edit("fact", live.id, { value: clean }, d);
    return;
  }
  await create<Fact>("fact", { kind, value: clean }, newId(), d);
}

export const forgetFact = (id: string) => edit("fact", id, { deleted: true });

export async function forgetAllFacts(d = db()): Promise<void> {
  for (const f of await listFacts(d)) await edit("fact", f.id, { deleted: true }, d);
}

// ---------- sites where Circle closes its eyes ----------

/** "https://www.mybank.com/login" → "mybank.com"; "*.bank.com" stays a pattern. */
export function siteFromInput(input: string): string | null {
  let s = input.trim().toLowerCase();
  if (!s) return null;
  if (s.startsWith("*.")) return /^\*\.[a-z0-9.-]+\.[a-z]{2,}$/.test(s) ? s : null;
  try {
    s = new URL(s.includes("://") ? s : `https://${s}`).hostname;
  } catch {
    return null;
  }
  s = s.replace(/^www\./, "");
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(s) ? s : null;
}

export async function listBlocked(d = db()): Promise<BlockedSite[]> {
  return (await d.blocked.toArray()).filter((b) => !b.deleted).sort((a, b) => a.createdAt - b.createdAt);
}

export async function blockSite(input: string, d = db()): Promise<string | null> {
  const pattern = siteFromInput(input);
  if (!pattern) return null;
  const existing = (await d.blocked.toArray()).find((b) => b.pattern === pattern);
  if (existing) {
    if (existing.deleted) await edit("blocked", existing.id, { deleted: false }, d);
  } else {
    await create<BlockedSite>("blocked", { pattern }, newId(), d);
  }
  return pattern;
}

export const unblockSite = (id: string) => edit("blocked", id, { deleted: true });

// ---------- sync support ----------

const kinds: SyncKind[] = ["folder", "item", "history", "fact", "blocked"];
const syncTables = (d: CircleDb) => [d.folders, d.items, d.history, d.facts, d.blocked];

/** Changes this device hasn't uploaded yet. */
export async function dirtyRecords(limit: number, d = db()): Promise<SyncRecord[]> {
  const out: SyncRecord[] = [];
  for (const kind of kinds) {
    if (out.length >= limit) break;
    const rows = await table(d, kind).where("dirty").equals(1).limit(limit - out.length).toArray();
    out.push(...rows.map((r) => toRecord(kind, r)));
  }
  return out;
}

/** After an upload: clear the dirty flag, unless the row changed again in the meantime. */
export async function markClean(pushed: SyncRecord[], d = db()): Promise<void> {
  await d.transaction("rw", syncTables(d), async () => {
    for (const rec of pushed) {
      const t = table(d, rec.kind);
      const row = await t.get(rec.id);
      if (row && sameRecord(toRecord(rec.kind, row), rec)) await t.update(rec.id, { dirty: 0 });
    }
  });
}

/** Merge records from the server into this device. Local edits the server hasn't seen stay dirty. */
export async function applyRemote(records: SyncRecord[], d = db()): Promise<number> {
  let changed = 0;
  await d.transaction("rw", syncTables(d), async () => {
    for (const rec of records) {
      if (!kinds.includes(rec.kind)) continue;
      const t = table(d, rec.kind);
      const row = await t.get(rec.id);
      const local = row ? toRecord(rec.kind, row) : undefined;
      const merged = mergeRecord(local, rec);
      if (local && sameRecord(local, merged)) {
        // Nothing new here; if the server now matches us exactly, we're clean.
        if (row!.dirty && sameRecord(merged, rec)) await t.update(rec.id, { dirty: 0 });
        continue;
      }
      const stillDirty: 0 | 1 = row?.dirty && !sameRecord(merged, rec) ? 1 : 0;
      await t.put(fromRecord(merged, stillDirty));
      changed++;
    }
  });
  return changed;
}

/** On first sign-in, everything saved before goes up to the account. */
export async function markAllDirty(d = db()): Promise<void> {
  await d.transaction("rw", syncTables(d), async () => {
    for (const kind of kinds) await table(d, kind).toCollection().modify({ dirty: 1 });
  });
}

export async function getMeta<T>(key: string, d = db()): Promise<T | undefined> {
  return (await d.meta.get(key))?.value as T | undefined;
}

export async function setMeta(key: string, value: unknown, d = db()): Promise<void> {
  await d.meta.put({ key, value });
}

/** Phase 2 kept saved items in chrome.storage; move them into the Library once. */
export async function migrateLegacySaved(d = db()): Promise<number> {
  const KEY = "circle.saved";
  const got = (await chrome.storage.local.get(KEY))[KEY] as
    | Array<{ id: string; savedAt: string; type: SelectionType; label: string; text: string; url: string; title: string; note: string }>
    | undefined;
  if (!got?.length) return 0;
  await ensureDefaultFolder(d);
  for (const s of got) {
    await create<Item>(
      "item",
      {
        folderId: DEFAULT_FOLDER_ID,
        type: s.type,
        label: s.label,
        content: s.text,
        note: s.note,
        sourceUrl: s.url,
        sourceTitle: s.title,
        siteName: "",
        citation: null,
        createdAt: Date.parse(s.savedAt) || Date.now(),
      },
      s.id,
      d,
    );
  }
  await chrome.storage.local.remove(KEY);
  return got.length;
}
