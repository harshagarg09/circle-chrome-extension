import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { formatCitation } from "@circle/shared/cite";
import { editRecord, newRecord } from "@circle/shared/sync";
import { collectSourceMeta } from "../src/context/meta";
import { CircleDb, DEFAULT_FOLDER_ID, toRecord } from "../src/library/db";
import {
  applyRemote,
  createFolder,
  deleteFolder,
  dirtyRecords,
  ensureDefaultFolder,
  FolderLimitError,
  listFolders,
  listHistory,
  listItems,
  markClean,
  pruneHistory,
  recordHistory,
  saveItem,
} from "../src/library/repo";

let d: CircleDb;
let n = 0;
beforeEach(() => {
  d = new CircleDb(`test-${n++}`);
});

const item = (folderId: string | null, content = "Sleep helps memory.") => ({
  folderId,
  type: "text" as const,
  label: "Paragraph",
  content,
  note: "",
  sourceUrl: "https://sciencenotes.org/a",
  sourceTitle: "Why sleep matters",
  siteName: "Science Notes",
  citation: null,
});

describe("Library on the device", () => {
  it("makes one default folder, with the same id on every device", async () => {
    await ensureDefaultFolder(d);
    await ensureDefaultFolder(d);
    const folders = await listFolders(d);
    expect(folders.map((f) => [f.id, f.name])).toEqual([[DEFAULT_FOLDER_ID, "Saved"]]);
  });

  it("saves items with counts per folder, newest first", async () => {
    const thesis = await createFolder("Thesis", 3, d);
    await saveItem(item(thesis.id, "first"), d);
    await new Promise((r) => setTimeout(r, 3));
    await saveItem(item(thesis.id, "second"), d);
    await saveItem(item(null, "loose"), d);
    expect((await listFolders(d)).find((f) => f.id === thesis.id)!.count).toBe(2);
    expect((await listItems(thesis.id, d)).map((i) => i.content)).toEqual(["second", "first"]);
    expect((await listItems("unfiled", d)).map((i) => i.content)).toEqual(["loose"]);
  });

  it("Free has 3 folders; the same name twice is the same folder", async () => {
    await createFolder("A", 3, d);
    await createFolder("B", 3, d);
    await createFolder("C", 3, d);
    expect((await createFolder("a", 3, d)).name).toBe("A");
    await expect(createFolder("D", 3, d)).rejects.toBeInstanceOf(FolderLimitError);
    await expect(createFolder("D", null, d)).resolves.toMatchObject({ name: "D" });
  });

  it("deleting a folder keeps its items, unfiled", async () => {
    const f = await createFolder("Thesis", 3, d);
    await saveItem(item(f.id), d);
    await deleteFolder(f.id, d);
    expect(await listFolders(d)).toHaveLength(0);
    expect(await listItems("unfiled", d)).toHaveLength(1);
  });

  it("keeps 30 days of history on Free", async () => {
    await recordHistory({ actionId: "explain", type: "chart", label: "Chart", url: "https://www.sciencenotes.org/a", title: "t", snippet: "x".repeat(300) }, d);
    const [h] = await listHistory(d);
    expect(h).toMatchObject({ domain: "sciencenotes.org", actionId: "explain" });
    expect(h!.snippet).toHaveLength(140);
    await d.history.update(h!.id, { createdAt: Date.now() - 31 * 86400_000 });
    expect(await pruneHistory(null, d)).toBe(0); // Pro keeps everything
    expect(await pruneHistory(30, d)).toBe(1);
  });
});

describe("sync on the device", () => {
  it("uploads only what changed, and stays dirty if edited mid-upload", async () => {
    const a = await saveItem(item(null), d);
    const batch = await dirtyRecords(100, d);
    expect(batch.map((r) => r.id)).toEqual([a.id]);
    await d.items.update(a.id, { note: "edited during upload", times: { ...a.times, note: Date.now() + 5 } });
    await markClean(batch, d);
    expect(await dirtyRecords(100, d)).toHaveLength(1);
    await markClean(await dirtyRecords(100, d), d);
    expect(await dirtyRecords(100, d)).toHaveLength(0);
  });

  it("merges the server's copy field by field and keeps unsent local edits", async () => {
    const a = await saveItem(item(null), d);
    await markClean(await dirtyRecords(100, d), d);
    const local = toRecord("item", (await d.items.get(a.id))!);

    // This device edits the note (not uploaded yet); another device moved it to a folder.
    await d.items.put({ ...(await d.items.get(a.id))!, note: "mine", times: { ...local.times, note: 5000_000_000_000 }, dirty: 1 });
    const remote = editRecord(local, { folderId: "f-2" }, 4000_000_000_000);
    expect(await applyRemote([remote], d)).toBe(1);
    const row = (await d.items.get(a.id))!;
    expect(row).toMatchObject({ note: "mine", folderId: "f-2", dirty: 1 });

    // New records from elsewhere arrive clean; deletions hide them.
    const other = newRecord(crypto.randomUUID(), "item", { ...item(null, "from phone") }, 1000);
    await applyRemote([other], d);
    expect((await d.items.get(other.id))!.dirty).toBe(0);
    await applyRemote([editRecord(other, { deleted: true }, 2000)], d);
    expect((await listItems("all", d)).map((i) => i.content)).not.toContain("from phone");
  });
});

describe("citation details from the page", () => {
  it("reads scholarly tags first", () => {
    document.head.innerHTML = `
      <title>Why sleep matters | Science Notes</title>
      <meta name="citation_title" content="Why sleep matters for memory">
      <meta name="citation_author" content="Ortiz, Lena"><meta name="citation_author" content="Lee, Sam K.">
      <meta name="citation_publication_date" content="2026/12/01">
      <meta property="og:site_name" content="Science Notes">`;
    const m = collectSourceMeta(document, new Date("2026-12-07T10:00:00Z"));
    expect(m).toMatchObject({ title: "Why sleep matters for memory", authors: ["Ortiz, Lena", "Lee, Sam K."], siteName: "Science Notes", published: "2026-12-01", accessed: "2026-12-07" });
    expect(formatCitation(m).apa).toMatch(/^Ortiz, L\., & Lee, S\. K\. \(2026, December 1\)\./);
  });

  it("falls back to JSON-LD, then the page title", () => {
    document.head.innerHTML = `<title>Exam schedule - Registrar</title>
      <script type="application/ld+json">{"@graph":[{"@type":"NewsArticle","headline":"Finals week guide","author":[{"@type":"Person","name":"Anita Rao"}],"datePublished":"2026-11-20","publisher":{"name":"State University"}}]}</script>`;
    expect(collectSourceMeta(document)).toMatchObject({ title: "Finals week guide", authors: ["Anita Rao"], siteName: "State University", published: "2026-11-20" });
    document.head.innerHTML = `<title>Exam schedule</title><meta name="author" content="https://facebook.com/someone">`;
    expect(collectSourceMeta(document)).toMatchObject({ title: "Exam schedule", authors: [] });
  });

  it("splits 'A and B' bylines", () => {
    document.head.innerHTML = `<meta name="author" content="By Lena Ortiz and Sam Lee">`;
    expect(collectSourceMeta(document).authors).toEqual(["Lena Ortiz", "Sam Lee"]);
  });
});
