import Dexie, { type EntityTable } from "dexie";
import type { SelectionType } from "@circle/shared/actions";
import type { Citation } from "@circle/shared/cite";
import type { FieldValue, SyncKind, SyncRecord } from "@circle/shared/sync";

/**
 * The Library on this device (IndexedDB through Dexie). It lives in the extension's own
 * origin, so the background and the side panel share it; pages never see it.
 * Every row keeps a time per field and a dirty flag, for sync (see sync.ts).
 */

interface Row {
  id: string;
  createdAt: number;
  deleted: boolean;
  /** Last edit time of each field (ms). */
  times: Record<string, number>;
  /** 1 when this device has changes the server hasn't seen. */
  dirty: 0 | 1;
}

export interface Folder extends Row {
  name: string;
  position: number;
}

export interface Item extends Row {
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

export interface HistoryEntry extends Row {
  actionId: string;
  type: SelectionType;
  label: string;
  domain: string;
  url: string;
  title: string;
  /** The first words of what was circled, so the entry is recognisable. */
  snippet: string;
}

/** Something Circle learned about the user, shown (and deletable) on What I know. */
export interface Fact extends Row {
  kind: "signoff" | "name" | "topic" | "preference";
  value: string;
}

/** A site where Circle closes its eyes, added by the user. */
export interface BlockedSite extends Row {
  pattern: string;
}

export interface Meta {
  key: string;
  value: unknown;
}

export class CircleDb extends Dexie {
  folders!: EntityTable<Folder, "id">;
  items!: EntityTable<Item, "id">;
  history!: EntityTable<HistoryEntry, "id">;
  meta!: EntityTable<Meta, "key">;
  facts!: EntityTable<Fact, "id">;
  blocked!: EntityTable<BlockedSite, "id">;

  constructor(name = "circle") {
    super(name);
    this.version(1).stores({
      folders: "id, dirty",
      items: "id, folderId, createdAt, dirty",
      history: "id, createdAt, dirty",
      meta: "key",
    });
    this.version(2).stores({
      facts: "id, kind, dirty",
      blocked: "id, dirty",
    });
  }
}

let shared: CircleDb | undefined;
export const db = () => (shared ??= new CircleDb());

export const tableFor = { folder: "folders", item: "items", history: "history", fact: "facts", blocked: "blocked" } as const satisfies Record<SyncKind, string>;
export type AnyRow = Folder | Item | HistoryEntry | Fact | BlockedSite;

/** Row ⇄ sync record. Everything except id, times and dirty is a synced field. */
export function toRecord(kind: SyncKind, row: AnyRow): SyncRecord {
  const { id, times, dirty: _dirty, ...fields } = row;
  return { id, kind, fields: fields as unknown as Record<string, FieldValue>, times };
}

export function fromRecord<T extends AnyRow>(rec: SyncRecord, dirty: 0 | 1): T {
  return { ...(rec.fields as object), id: rec.id, times: rec.times, dirty } as T;
}

/** A fixed id, so a "Saved" folder made on two devices before sign-in becomes one folder after. */
export const DEFAULT_FOLDER_ID = "00000000-0000-4000-8000-00000000c1c1";
export const DEFAULT_FOLDER_NAME = "Saved";
