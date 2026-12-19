import { beforeEach, describe, expect, it } from "vitest";
import { countSentences, detect, detectOne, isDataTable } from "../src/overlay/detect";
import { findTable } from "../src/context/table";
import { snapTarget } from "../src/overlay/snap";

const html = (s: string) => {
  document.body.innerHTML = s;
};
const $ = (sel: string) => document.querySelector(sel)!;

beforeEach(() => html(""));

describe("type detection", () => {
  it("tables, with row counts", () => {
    html("<table><tr><td>a</td><td>1</td></tr><tr><td>b</td><td>2</td></tr></table>");
    expect(detectOne($("table"))).toEqual({ type: "table", label: "Table · 2 rows" });
  });
  it("charts in figures", () => {
    html('<figure><figcaption>Figure 1. Words recalled</figcaption><div class="bar"></div><div class="bar"></div></figure>');
    expect(detectOne($("figure"))).toEqual({ type: "chart", label: "Chart · 2 bars" });
  });
  it("prices", () => {
    html('<span class="p">$129.99</span>');
    expect(detectOne($(".p")).type).toBe("price");
    html('<span class="p">₹1,499</span>');
    expect(detectOne($(".p")).label).toBe("Price · ₹1,499");
  });
  it("dates with times become events", () => {
    html("<p>Office hours move to Thursday, Dec 10, 3 to 4 pm, in Room 214.</p>");
    expect(detectOne($("p")).type).toBe("event");
  });
  it("addresses", () => {
    html("<p>Visit us at 221 Baker Street, London.</p>");
    expect(detectOne($("p")).type).toBe("address");
  });
  it("code", () => {
    html("<pre>const a = 1;\nconst b = 2;</pre>");
    expect(detectOne($("pre"))).toEqual({ type: "code", label: "Code · 2 lines" });
  });
  it("forms", () => {
    html('<form><input name="a"><input name="b"><textarea></textarea></form>');
    expect(detectOne($("form")).label).toBe("Form · 3 fields");
  });
  it("paragraphs count sentences", () => {
    html("<p>One. Two? Three.</p>");
    expect(detectOne($("p")).label).toBe("Paragraph · 3 sentences");
    expect(countSentences("No punctuation here")).toBe(1);
  });
  it("email only on mail hosts", () => {
    html('<div data-message-id="x"><div class="m">Hi Maya, could you send the draft?</div></div>');
    expect(detectOne($(".m"), "mail.google.com").type).toBe("email");
    expect(detectOne($(".m"), "example.com").type).toBe("text");
  });
  it("several list items read as a list", () => {
    html("<ul><li>a</li><li>b</li><li>c</li></ul>");
    expect(detect(Array.from(document.querySelectorAll("li"))).label).toBe("List · 3 items");
  });
});

describe("snapping (structure only; sizes are checked in the browser tests)", () => {
  const ctx = { viewportArea: 0 };
  it("a word in a paragraph snaps to the paragraph", () => {
    html("<article><p id='p'>Students who <em>sleep</em> well remember more.</p></article>");
    expect(snapTarget($("em"), ctx)).toBe($("#p"));
  });
  it("a table cell snaps to the table", () => {
    html("<table id='t'><tr><th>Course</th><th>Time</th></tr><tr><td><b>BIO 210</b></td><td>9:30 am</td></tr></table>");
    expect(snapTarget($("b"), ctx)).toBe($("#t"));
  });
  it("an image in a figure snaps to the figure", () => {
    html("<figure id='f'><img src='x.png'><figcaption>Cat</figcaption></figure>");
    expect(snapTarget($("img"), ctx)).toBe($("#f"));
  });
  it("a price snaps to just the price", () => {
    html("<div class='card'><h3>Running shoe</h3><div class='price'><span>$</span><span>129.99</span></div></div>");
    expect(snapTarget($(".price span"), ctx)).toBe($(".price"));
  });
  it("a card snaps as a whole when hovering its plain text", () => {
    html("<div class='product-card' id='c'><div><span>Trail runner, waterproof</span></div></div>");
    expect(snapTarget($("span"), ctx)).toBe($("#c"));
  });
  it("never snaps to body or our own overlay", () => {
    html("<circle-overlay id='h'><div id='x'>a</div></circle-overlay>");
    expect(snapTarget(document.body, ctx)).toBeNull();
    expect(snapTarget($("#x"), { ...ctx, host: $("#h") })).toBeNull();
  });
});

describe("phase 1 fixes", () => {
  it("inline code in a sentence is still text", () => {
    html("<ul><li id='l'>Call <code>c.explain(text)</code> with the text.</li></ul>");
    expect(detectOne($("#l")).type).toBe("text");
  });
  it("on Gmail, a line inside a message selects the whole message body", () => {
    html("<div class='adn'><div class='a3s' id='b'><div>Hi Maya,</div><div>Could you send the draft?</div></div></div>");
    expect(snapTarget($("#b div"), { viewportArea: 0, hostname: "mail.google.com" })).toBe($("#b"));
  });
  it("text inside a comment card selects the card", () => {
    html("<div class='comment' id='c'><div class='meta'>owl</div><div class='body'>Spaced repetition plus actual sleep works better than anything else I tried.</div></div>");
    expect(snapTarget($(".body"), { viewportArea: 0 })).toBe($("#c"));
  });
});

describe("layout tables are not data tables (Gmail and older sites)", () => {
  const vp = { viewportArea: 1280 * 800 };

  const newsletter = `<div class="adn"><div class="a3s" id="nl">
    <table role="presentation"><tr><td><table><tr><td><img src="x.png"><p id="np">Our spring sale starts Friday with new arrivals in every store and online.</p></td></tr></table></td></tr></table>
  </div></div>`;
  const dataTable = `<table id="dt"><tr><td>BIO 210</td><td>9:30 am</td></tr><tr><td>PSY 101</td><td>11:00 am</td></tr></table>`;

  it("tells data tables from layout tables", () => {
    document.body.innerHTML = newsletter + dataTable + `<table id="one"><tr><td>Only one row</td><td>x</td></tr></table>
      <table id="lay"><tr><td><div>Header block</div></td><td><div>Logo</div></td></tr><tr><td><p>${"Long paragraph text. ".repeat(10)}</p></td><td><p>More</p></td></tr></table>`;
    expect(isDataTable(document.getElementById("dt")!)).toBe(true);
    expect(isDataTable(document.querySelector("#nl table")!)).toBe(false); // presentation, nested
    expect(isDataTable(document.getElementById("one")!)).toBe(false);
    expect(isDataTable(document.getElementById("lay")!)).toBe(false);
  });

  it("on Gmail, an email built from tables is an email, and Copy as table ignores the layout", () => {
    document.body.innerHTML = newsletter;
    const body = document.getElementById("nl")!;
    expect(detectOne(body, "mail.google.com")).toEqual({ type: "email", label: "Email" });
    expect(snapTarget(document.getElementById("np"), { ...vp, hostname: "mail.google.com" })).toBe(body);
    expect(findTable([body])).toBeNull();
  });

  it("in the inbox, one row is one email, not the whole list", () => {
    document.body.innerHTML = `<table class="F" role="grid"><tbody>
      <tr class="zA" id="r1" role="row"><td><span id="who">Prof. Anita Mehta</span></td><td>Chapter 2 draft and office hours</td><td>10:42 AM</td></tr>
      <tr class="zA" id="r2" role="row"><td>Library</td><td>Your book is due Friday</td><td>9:10 AM</td></tr></tbody></table>`;
    const row = document.getElementById("r1")!;
    expect(snapTarget(document.getElementById("who"), { ...vp, hostname: "mail.google.com" })).toBe(row);
    expect(detectOne(row, "mail.google.com")).toEqual({ type: "email", label: "Email in your inbox" });
  });

  it("elsewhere, a cell of a layout table snaps to its paragraph, and real tables still snap whole", () => {
    document.body.innerHTML = `<table><tr><td><table><tr><td><p id="lp">${"A real paragraph inside an old layout table. ".repeat(3)}</p></td></tr></table></td></tr></table>${dataTable}`;
    expect(snapTarget(document.getElementById("lp"), vp)?.id).toBe("lp");
    expect(snapTarget(document.querySelector("#dt td"), vp)?.id).toBe("dt");
    expect(detectOne(document.getElementById("dt")!).type).toBe("table");
  });
});
