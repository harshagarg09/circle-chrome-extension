/**
 * Page adapters for webmail: put a drafted reply into the site's own reply box, so the
 * user reviews it and presses Send themselves. No Gmail API (no restricted scopes).
 * Mail sites change their markup without notice, so every step checks itself and
 * anything unexpected falls back to Copy: never a wrong insert.
 */
export interface MailAdapter {
  name: "Gmail" | "Outlook";
  /** Puts text at the start of the reply box, opening it if needed. True only if it verifiably landed. */
  insert(doc: Document, text: string, scope: Element | null): Promise<boolean>;
  /** The signed-in account's email, if the page shows it. */
  accountEmail(doc: Document): string | null;
  /** Bodies of messages in the open thread that the user wrote. */
  myMessages(doc: Document, email: string): string[];
}

const visible = (el: Element) => {
  const r = (el as HTMLElement).getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};

async function waitFor<T>(fn: () => T | null, ms = 2500): Promise<T | null> {
  const end = performance.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (performance.now() > end) return null;
    await new Promise((r) => setTimeout(r, 60));
  }
}

const firstLine = (text: string) => text.split("\n").find((l) => l.trim())?.trim() ?? "";

/** Type into a rich-text editor the way a user would, so the site's undo and autosave keep working. */
function typeInto(doc: Document, box: HTMLElement, text: string): boolean {
  box.focus();
  const sel = doc.getSelection();
  if (sel) {
    const range = doc.createRange();
    range.setStart(box, 0);
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
  }
  const before = box.innerText ?? "";
  // execCommand is deprecated but is still the only way to insert with native undo in contenteditable.
  let ok = doc.execCommand("insertText", false, text);
  if (!ok || (box.innerText ?? "") === before) {
    const lines = text.split("\n");
    const frag = doc.createDocumentFragment();
    lines.forEach((l, i) => {
      const div = doc.createElement("div");
      if (l) div.textContent = l;
      else div.appendChild(doc.createElement("br"));
      frag.appendChild(div);
      void i;
    });
    box.insertBefore(frag, box.firstChild);
    box.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
    ok = true;
  }
  return ok && (box.innerText ?? "").includes(firstLine(text));
}

function makeAdapter(opts: {
  name: MailAdapter["name"];
  boxes: string;
  replyButtons: string;
  accountEmail: (doc: Document) => string | null;
  messages: string;
  sender: string;
  body: string;
}): MailAdapter {
  const openBoxes = (doc: Document) => [...doc.querySelectorAll<HTMLElement>(opts.boxes)].filter((b) => b.isContentEditable && visible(b));
  return {
    name: opts.name,
    accountEmail: opts.accountEmail,
    async insert(doc, text) {
      let boxes = openBoxes(doc);
      if (boxes.length === 0) {
        const reply = [...doc.querySelectorAll<HTMLElement>(opts.replyButtons)].filter(visible).pop();
        if (!reply) return false;
        reply.click();
        boxes = (await waitFor(() => {
          const b = openBoxes(doc);
          return b.length ? b : null;
        })) ?? [];
      }
      // Two open drafts (a reply and a new message, say): which one is meant is unclear, so copy instead.
      if (boxes.length !== 1) return false;
      return typeInto(doc, boxes[0]!, text);
    },
    myMessages(doc, email) {
      const me = email.toLowerCase();
      return [...doc.querySelectorAll(opts.messages)]
        .filter((m) => m.querySelector(opts.sender)?.getAttribute("email")?.toLowerCase() === me)
        .map((m) => ((m.querySelector(opts.body) as HTMLElement | null)?.innerText ?? "").trim())
        .filter(Boolean);
    },
  };
}

const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;

export const gmail = makeAdapter({
  name: "Gmail",
  boxes: 'div[contenteditable="true"][aria-label="Message Body"], div[contenteditable="true"][g_editable="true"]',
  replyButtons: '[role="button"][data-tooltip="Reply"], [role="link"].ams.bkH, [aria-label="Reply"][role="button"]',
  // Gmail's tab title is "Subject - you@example.com - Gmail".
  accountEmail: (doc) => doc.title.match(new RegExp(`(${EMAIL_RE.source})\\s*-\\s*Gmail$`))?.[1]?.toLowerCase() ?? null,
  messages: ".adn",
  sender: "span.gD[email]",
  body: ".a3s",
});

export const outlook = makeAdapter({
  name: "Outlook",
  boxes: 'div[role="textbox"][contenteditable="true"][aria-label^="Message body"]',
  replyButtons: 'button[aria-label="Reply"], button[title="Reply"]',
  accountEmail: () => null,
  messages: '[aria-label="Message body"]',
  sender: "[email]",
  body: "div",
});

export function mailAdapterFor(hostname: string): MailAdapter | null {
  const h = hostname.toLowerCase();
  if (h === "mail.google.com") return gmail;
  if (/^outlook\.(live|office|office365)\.com$/.test(h)) return outlook;
  return null;
}

// ---------- learning the user's sign-off ----------

const CLOSINGS = /^(best|best wishes|best regards|kind regards|warm regards|regards|thanks|thank you|many thanks|thanks so much|cheers|warmly|sincerely|all the best|take care|talk soon|love)\s*,?$/i;
const NAME = /^[\p{Lu}][\p{L}'’-]{0,30}(?:\s[\p{Lu}][\p{L}'’.-]{0,30}){0,2}$/u;

/**
 * The sign-off the user actually uses, from messages they wrote: a closing line followed by a
 * short name ("Best," / "Maya"). Needs the same closing in most of their messages, so one odd
 * message doesn't teach the wrong thing.
 */
export function learnSignoff(myBodies: string[]): { signoff: string; name: string } | null {
  const found: { signoff: string; name: string }[] = [];
  for (const body of myBodies) {
    // Ignore quoted history ("On Tue, ... wrote:") below the user's own text.
    const own = body.split(/\n\s*On .{5,200}wrote:\s*\n/)[0]!;
    const lines = own.split("\n").map((l) => l.trim()).filter(Boolean).slice(-4);
    for (let i = lines.length - 2; i >= 0; i--) {
      const closing = lines[i]!;
      const name = lines[i + 1]!;
      if (CLOSINGS.test(closing) && NAME.test(name)) {
        found.push({ signoff: closing.replace(/\s*,?$/, ","), name });
        break;
      }
    }
  }
  if (!found.length) return null;
  const counts = new Map<string, number>();
  for (const f of found) counts.set(`${f.signoff}\n${f.name}`, (counts.get(`${f.signoff}\n${f.name}`) ?? 0) + 1);
  const [best, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]!;
  if (found.length > 1 && n * 2 <= found.length) return null; // a tie or no clear habit: learn nothing
  const [signoff, name] = best.split("\n");
  return { signoff: signoff!, name: name! };
}
