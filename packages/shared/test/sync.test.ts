import { describe, expect, it } from "vitest";
import { bibliography, cleanTitle, formatCitation } from "../src/cite";
import { editRecord, mergeRecord, newRecord, sameRecord } from "../src/sync";

const ID = "6f1c2b9e-1d2a-4c3b-9e8f-0a1b2c3d4e5f";

describe("sync merge: latest edit per field", () => {
  const base = newRecord(ID, "item", { note: "", folderId: "a", content: "Sleep helps memory." }, 1000);

  it("keeps both changes when two devices edit different fields", () => {
    const laptop = editRecord(base, { note: "Use in chapter 2" }, 2000);
    const phone = editRecord(base, { folderId: "b" }, 3000);
    const merged = mergeRecord(laptop, phone);
    expect(merged.fields).toMatchObject({ note: "Use in chapter 2", folderId: "b" });
    expect(mergeRecord(phone, laptop)).toEqual(merged); // order doesn't matter
  });

  it("the later edit of the same field wins", () => {
    const a = editRecord(base, { note: "first" }, 2000);
    const b = editRecord(base, { note: "second" }, 2500);
    expect(mergeRecord(a, b).fields.note).toBe("second");
    expect(mergeRecord(b, a).fields.note).toBe("second");
  });

  it("a delete wins over older edits and loses to a later undo", () => {
    const edited = editRecord(base, { note: "x" }, 2000);
    const deleted = editRecord(base, { deleted: true }, 3000);
    expect(mergeRecord(edited, deleted).fields).toMatchObject({ deleted: true, note: "x" });
    const undone = editRecord(deleted, { deleted: false }, 4000);
    expect(mergeRecord(deleted, undone).fields.deleted).toBe(false);
  });

  it("ties resolve the same way on every device", () => {
    const a = editRecord(base, { note: "apple" }, 2000);
    const b = editRecord(base, { note: "banana" }, 2000);
    expect(mergeRecord(a, b).fields.note).toBe(mergeRecord(b, a).fields.note);
  });

  it("never stamps an edit earlier than the previous one (slow clocks)", () => {
    const later = editRecord(base, { note: "x" }, 5000);
    const slowClock = editRecord(later, { note: "y" }, 4000);
    expect(slowClock.times.note).toBe(5001);
  });

  it("detects no-op merges", () => {
    expect(sameRecord(base, mergeRecord(base, base))).toBe(true);
    expect(sameRecord(base, editRecord(base, { note: "x" }, 2000))).toBe(false);
  });
});

describe("citations", () => {
  const meta = {
    url: "https://sciencenotes.org/sleep-and-memory",
    title: "Why sleep matters for memory | Science Notes",
    authors: ["Lena Ortiz", "Sam K. Lee"],
    siteName: "Science Notes",
    published: "2026-12-01T09:00:00Z",
    accessed: "2026-12-07",
  };

  it("APA 7", () => {
    expect(formatCitation(meta).apa).toBe(
      "Ortiz, L., & Lee, S. K. (2026, December 1). Why sleep matters for memory. Science Notes. https://sciencenotes.org/sleep-and-memory",
    );
  });
  it("MLA 9", () => {
    expect(formatCitation(meta).mla).toBe(
      'Ortiz, Lena, and Sam K. Lee. "Why sleep matters for memory." Science Notes, 1 Dec. 2026, sciencenotes.org/sleep-and-memory.',
    );
  });
  it("no author: the title leads (APA) and the site is named", () => {
    const c = formatCitation({ ...meta, authors: [] });
    expect(c.apa).toBe("Why sleep matters for memory. (2026, December 1). Science Notes. https://sciencenotes.org/sleep-and-memory");
    expect(c.mla.startsWith('"Why sleep matters for memory."')).toBe(true);
  });
  it("no date: n.d. with the retrieval date (APA) and Accessed (MLA)", () => {
    const c = formatCitation({ ...meta, published: undefined, authors: ["Lena Ortiz"] });
    expect(c.apa).toBe("Ortiz, L. (n.d.). Why sleep matters for memory. Science Notes. Retrieved December 7, 2026, from https://sciencenotes.org/sleep-and-memory");
    expect(c.mla).toMatch(/Accessed 7 Dec\. 2026\.$/);
  });
  it("organisation authors stay whole and are not repeated as the site", () => {
    const c = formatCitation({ ...meta, title: "Why sleep matters for memory", authors: ["World Health Organization"], siteName: "World Health Organization", url: "https://who.int/x" });
    expect(c.apa).toBe("World Health Organization. (2026, December 1). Why sleep matters for memory. https://who.int/x");
  });
  it("cleans site suffixes from titles and sorts bibliographies", () => {
    expect(cleanTitle("Sleep - Wikipedia", "Wikipedia")).toBe("Sleep");
    expect(bibliography(["b entry", "A entry", "b entry"])).toBe("A entry\n\nb entry");
  });
});
