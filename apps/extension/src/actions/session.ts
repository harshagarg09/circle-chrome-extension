import type { ActionId } from "@circle/shared/actions";
import type { AiActionId, AiRunRequest, AiStreamEvent, WebSource, CalendarEvent, TableData, Tone } from "@circle/shared/ai";
import { domainOf } from "@circle/shared/events";
import { buildPageContext, buildSelectionPayload, localNow } from "../context/build";
import { findTable, readTable, toCsv, toHtml, toMarkdown, toTsv, type Grid } from "../context/table";
import { visibleTextOf } from "../context/visible";
import { actionCard, button, chips, dayStrip, feedbackRow, icon, previewTable, renderText, resultCard, saveCard, sharePanel, type ActionCardParts, type CardAction, type ResultCardParts, type SaveCardParts, type SaveFolder } from "../overlay/card";
import { skillMatches, skillPipeline, type SkillOutput } from "@circle/shared/skill-match";
import { agentLog, calculate, daysBetween, findOnPage, runAgent, ToolError, type AgentEvent, type AgentTurn, type StepReply } from "@circle/shared/agent";
import type { PublicSkill } from "@circle/shared/skills";
import { installedSkills } from "../library/skills-store";
import { getSettings } from "../settings";
import { formatCitation } from "@circle/shared/cite";
import { collectSourceMeta } from "../context/meta";
import { learnSignoff, mailAdapterFor } from "../adapters/mail";
import { track } from "../overlay/track";
import { unionOf, type Rect } from "../overlay/geometry";
import type { CircleSelection } from "../overlay/types";
import type { OverlayUI } from "../overlay/ui";
import { copyRich } from "./clipboard";
import { describeWhen, downloadFile, googleCalendarUrl, outlookCalendarUrl, toIcs } from "./ics";
import { moreActions, rankActions, readyActions, type RankedAction } from "./rank";
import { getMemory, getPicks, recordPick } from "./store";

export interface SelectionSource {
  onSelection(listener: (s: CircleSelection | null) => void): () => void;
  clear(): void;
  /** When the current Alt hold began (performance.now()), for timing stats. */
  readonly activatedAt?: number;
}

type CalendarStatus = { signedIn: boolean; available: { google: boolean; microsoft: boolean }; connections: { provider: "google" | "microsoft"; email: string | null }[] };
const PROVIDER_NAME = { google: "Google Calendar", microsoft: "Outlook Calendar" } as const;

interface Options {
  doc: Document;
  hostname: string;
  testMode: boolean;
}

const TITLES: Record<ActionId, string> = {
  summarize: "Summarize",
  explain: "Explain",
  ask: "Answer",
  "draft-reply": "Draft a reply",
  "add-to-calendar": "Add to calendar",
  "copy-table": "Copy",
  save: "Save to folder",
};

const TONES: { id: Tone; label: string }[] = [
  { id: "friendly", label: "Friendly" },
  { id: "brief", label: "Brief" },
  { id: "formal", label: "Formal" },
];

/** A community skill as the action card knows it (what the background keeps for installed skills). */
type Skill = PublicSkill & { mine?: boolean };
type RunningSkill = { id: string; name: string; author: string; verified: boolean; output: SkillOutput };
type RunExtra = { question?: string; tone?: Tone; previousAnswer?: string; skill?: RunningSkill };

/** Light shape checks; the API has already validated these against the full schemas. */
function asTable(d: unknown): TableData | null {
  const t = d as TableData;
  return t && Array.isArray(t.columns) && Array.isArray(t.rows) && t.rows.every(Array.isArray) ? t : null;
}
function asEvent(d: unknown): CalendarEvent | null {
  const e = d as CalendarEvent;
  return e && typeof e.title === "string" && typeof e.start === "string" && /^\d{4}-\d{2}-\d{2}/.test(e.start) ? e : null;
}

const isEditable = (el: Element | null) =>
  !!el && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || (el as HTMLElement).isContentEditable);

/**
 * After a selection: show the 3 ready actions beside it, run the chosen one,
 * and show the result in place. Keys: 1, 2, 3, Enter (top action), Tab (more), S (save).
 */
export class ActionSession {
  private sel: CircleSelection | null = null;
  private ranked: RankedAction[] = [];
  /** The rows shown: built-in actions and matching community skills. */
  private ready: CardAction[] = [];
  private skills = new Map<string, Skill>();
  /** A skill waiting for its question to be answered in the card's box. */
  private pendingSkill: Skill | null = null;
  /** The skill behind the result being made, so table and event cards keep its name. */
  private activeSkill: RunningSkill | null = null;
  /** The agent run on screen; a newer one (or closing the card) makes older ones stop updating. */
  private agentRun: object | null = null;
  private card: ActionCardParts | null = null;
  private result: ResultCardParts | null = null;
  private saving: SaveCardParts | null = null;
  private port: chrome.runtime.Port | null = null;
  private primary: (() => void) | null = null;
  private lastAnswer = "";
  private frame = 0;
  /** For "reselect" stats: a new selection soon after an answer means the answer missed. */
  private lastResult: { actionId: ActionId; at: number } | null = null;

  constructor(
    private readonly source: SelectionSource,
    private readonly ui: OverlayUI,
    private readonly opts: Options,
  ) {
    source.onSelection((s) => (s ? void this.open(s) : this.close()));
    const win = opts.doc.defaultView!;
    win.addEventListener("keydown", this.onKey, true);
    win.addEventListener("scroll", this.reposition, { passive: true, capture: true });
    win.addEventListener("resize", this.reposition, { passive: true });
    // Typing in Circle's inputs must not reach page shortcuts (Gmail's j/k and similar).
    for (const type of ["keydown", "keyup", "keypress"]) {
      ui.cardSlot.addEventListener(type, (e) => {
        if ((e.target as Element | null)?.tagName === "INPUT") e.stopPropagation();
      });
    }
  }

  // ---------- card lifecycle ----------

  private async open(sel: CircleSelection) {
    this.cancel();
    this.sel = sel;
    this.result = null;
    const since = this.source.activatedAt ? performance.now() - this.source.activatedAt : undefined;
    if (this.lastResult && Date.now() - this.lastResult.at < 5000) track("reselect", { actionId: this.lastResult.actionId });
    this.lastResult = null;
    track("circle_started", { method: sel.method, domain: true });
    track("selection_made", { type: sel.type, ...(since !== undefined ? { ms: since } : {}) });
    const [picks, installed] = await Promise.all([
      getPicks().catch(() => ({})),
      installedSkills().catch(() => [] as Skill[]),
    ]);
    if (this.sel !== sel) return; // a newer selection replaced this one
    this.ranked = rankActions(
      { type: sel.type, text: sel.text, hostname: this.opts.hostname, blockCount: sel.elements.length },
      picks,
    );
    // Community skills join the card: one made for this site takes the third ready slot; others wait under More.
    this.skills = new Map(installed.map((k) => [k.id, k]));
    this.pendingSkill = null;
    const matches = installed.flatMap((k) => {
      const how = skillMatches(k.recipe, this.opts.hostname, sel.type);
      return how ? [{ k, how }] : [];
    });
    const asRow = (k: Skill): CardAction => ({ id: `skill:${k.id}`, label: k.recipe.name, hint: `Community skill by ${k.author}${k.verified ? " (checked by Circle)" : ""}` });
    const forSite = matches.filter((m) => m.how === "site").map((m) => m.k);
    const builtIn = readyActions(this.ranked);
    const ready: CardAction[] = forSite.length ? [...builtIn.slice(0, 2), asRow(forSite[0]!)] : [...builtIn];
    const more: CardAction[] = [
      ...(forSite.length ? builtIn.slice(2) : []),
      ...moreActions(this.ranked),
      ...forSite.slice(1).map(asRow),
      ...matches.filter((m) => m.how === "any").map((m) => asRow(m.k)),
    ];
    this.ready = ready;
    const card = actionCard(this.opts.doc, {
      label: sel.label,
      ready,
      more,
      orbHtml: this.ui.orbHtml(18, "curious"),
    });
    card.rows.forEach((b, i) => b.addEventListener("click", () => void this.choose(b.dataset.action!, String(i + 1))));
    card.moreRows.forEach((b) => b.addEventListener("click", () => void this.choose(b.dataset.action!, "tab")));
    card.input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && card.input.value.trim()) {
        e.preventDefault();
        const skill = this.pendingSkill;
        if (skill) void this.runSkill(skill, card.input.value.trim());
        else void this.run("ask", { question: card.input.value.trim() }, "typed");
      }
    });
    this.card = card;
    this.primary = () => ready[0] && void this.choose(ready[0].id, "1");
    this.ui.showCard(card.root, this.anchor());
    track("actions_offered", { actionIds: ready.map((a) => a.id), ...(since !== undefined ? { ms: since } : {}) });
    this.mark("actions", ready.map((a) => a.id).join(","));
    this.mark("more", more.map((a) => a.id).join(","));
    this.mark("labels", ready.map((a) => a.label).join("|"));
  }

  private close() {
    this.cancel();
    this.sel = null;
    this.card = null;
    this.result = null;
    this.saving = null;
    this.primary = null;
    this.ui.hideCard();
    for (const k of ["actions", "more", "skill-question", "labels", "result-action", "result-status", "result-text", "copied", "ics", "calendar-link", "sources", "agent-tools", "agent-steps", "agent-log", "saved-id", "save-folders"]) this.mark(k, null);
  }

  private cancel() {
    this.port?.disconnect();
    this.port = null;
    this.agentRun = null;
  }

  private anchor(): Rect {
    const rects = (this.sel?.elements ?? []).map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left - 6, y: r.top - 6, width: r.width + 12, height: r.height + 12 };
    });
    return unionOf(rects) ?? this.sel?.rect ?? { x: 0, y: 0, width: 0, height: 0 };
  }

  private readonly reposition = () => {
    if (!this.sel || this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (this.sel) this.ui.placeCard(this.anchor());
    });
  };

  // ---------- keys ----------

  private readonly onKey = (e: KeyboardEvent) => {
    if (!this.sel || this.ui.cardSlot.hidden || e.ctrlKey || e.metaKey) return;
    const inside = this.ui.focusedInside();
    if (inside?.tagName === "INPUT" || inside?.tagName === "TEXTAREA") return; // typing a question, a note or a folder name
    if (isEditable(this.opts.doc.activeElement) && this.opts.doc.activeElement !== this.ui.host) return;

    const key = e.key;
    const consume = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (this.saving) {
      if (key === "Enter") return consume(), this.primary?.();
      if (key === "ArrowDown" || key === "ArrowUp") return consume(), this.moveFolder(key === "ArrowDown" ? 1 : -1);
      if (key.length === 1 && !e.altKey) this.saving.note.focus();
      return;
    }
    if (this.card && !this.result) {
      const n = Number(key);
      if (n >= 1 && n <= this.ready.length) return consume(), void this.choose(this.ready[n - 1]!.id, String(n));
      if (key === "Enter") return consume(), this.primary?.();
      if (key === "Tab") return consume(), void this.card.toggleMore();
    } else if (this.result && key === "Enter") {
      return consume(), this.primary?.();
    }
    if ((key === "s" || key === "S") && !e.altKey) return consume(), void this.run("save", {}, "s");
    if (key.length === 1 && !e.altKey) {
      // Start typing a question: put the character in Circle's box ourselves, because
      // moving focus during keydown can drop it.
      const input = this.result?.input ?? this.card?.input;
      if (!input) return;
      consume();
      input.focus();
      input.setRangeText(key, input.selectionStart ?? input.value.length, input.selectionEnd ?? input.value.length, "end");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
  };

  // ---------- actions ----------

  /** A row was picked: a built-in action, or a community skill. */
  private async choose(id: string, position: string) {
    if (!id.startsWith("skill:")) return this.run(id as ActionId, {}, position);
    const skill = this.skills.get(id.slice(6));
    if (!skill) return;
    track("action_chosen", { actionId: "skill", position });
    const card = this.card;
    if (skill.recipe.input && card) {
      // Ask the skill's question in the card's own box; Enter runs it.
      this.pendingSkill = skill;
      card.input.value = "";
      card.input.placeholder = skill.recipe.input.label;
      card.input.setAttribute("aria-label", skill.recipe.input.label);
      card.input.focus();
      this.mark("skill-question", skill.recipe.input.label);
      return;
    }
    return this.runSkill(skill);
  }

  private async runSkill(skill: Skill, answer?: string) {
    const sel = this.sel;
    if (!sel) return;
    this.ui.releaseSelection();
    this.pendingSkill = null;
    const pipeline = skillPipeline[skill.recipe.output];
    track("skill_run", { verified: skill.verified, output: skill.recipe.output });
    this.mark("result-action", `skill:${skill.id}`);
    const running: RunningSkill = { id: skill.id, name: skill.recipe.name, author: skill.author, verified: skill.verified, output: skill.recipe.output };
    return this.runAi(pipeline, sel, { ...(answer ? { question: answer } : {}), skill: running });
  }

  async run(id: ActionId, extra: RunExtra = {}, position = "button") {
    this.activeSkill = null;
    const sel = this.sel;
    if (!sel) return;
    this.ui.releaseSelection();
    void recordPick(sel.type, id).catch(() => undefined);
    track("action_chosen", { actionId: id, position });
    this.mark("result-action", id);
    if (id === "save") return this.save(sel);
    this.remember(id, sel);
    if (id === "copy-table" && this.copyLocally(sel)) return;
    return this.runAi(id as AiActionId, sel, extra);
  }

  private openResult(title: string, sub: string) {
    const r = resultCard(this.opts.doc, { title, sub, orbHtml: this.ui.orbHtml(30, "thinking") });
    r.close.addEventListener("click", () => this.source.clear());
    r.input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && r.input.value.trim() && this.sel) {
        e.preventDefault();
        void this.runAi("ask", this.sel, { question: r.input.value.trim(), previousAnswer: this.lastAnswer });
      }
    });
    this.result = r;
    this.card = null;
    this.saving = null;
    this.primary = null;
    this.ui.showCard(r.root, this.anchor());
    return r;
  }

  private setOrb(r: ResultCardParts, mode: Parameters<OverlayUI["orbHtml"]>[1]) {
    r.orb.innerHTML = this.ui.orbHtml(30, mode);
  }

  private sub(sel: CircleSelection) {
    return `${sel.label} · ${domainOf(this.opts.doc.location.href) ?? this.opts.hostname}`;
  }

  private copyAndOffer(r: ResultCardParts, text: string, html?: string) {
    const ok = copyRich(text, html, this.opts.doc);
    this.mark("copied", text);
    if (!ok) {
      const b = button(this.opts.doc, "Copy", { primary: true });
      b.addEventListener("click", () => copyRich(text, html, this.opts.doc));
      r.buttons.prepend(b);
    }
    return ok;
  }

  /** Real tables and plain text copy locally: instant, free, no AI. */
  private copyLocally(sel: CircleSelection): boolean {
    const table = findTable(sel.elements);
    const grid = table ? readTable(table) : null;
    if (grid) {
      this.showTable(sel, grid);
      return true;
    }
    if (sel.type === "chart" || sel.type === "image") return false; // needs the model to read it
    const text = visibleTextOf(sel.elements);
    const r = this.openResult("Copied as clean text", this.sub(sel));
    this.setOrb(r, "done");
    this.copyAndOffer(r, text);
    const words = text.split(/\s+/).filter(Boolean).length;
    r.body.replaceChildren(renderText(this.opts.doc, `${words} words, without links, ads or formatting. Paste anywhere.`));
    this.addSave(r);
    this.finish(r, text);
    return true;
  }

  private showTable(sel: CircleSelection, grid: Grid) {
    const r = this.openResult(this.activeSkill?.name ?? "Copied as a table", `${grid.rows.length + 1} rows · ${grid.columns.length} columns`);
    this.setOrb(r, "done");
    this.copyAndOffer(r, toTsv(grid), toHtml(grid));
    r.body.replaceChildren(renderText(this.opts.doc, "Paste anywhere: Sheets, Excel, Docs or Notion keep the columns."));
    r.extras.append(
      previewTable(this.opts.doc, grid.columns, grid.rows),
      chips(
        this.opts.doc,
        [
          { id: "tsv", label: "For spreadsheets" },
          { id: "md", label: "As Markdown" },
          { id: "csv", label: "As CSV" },
        ],
        "tsv",
        (fmt) => {
          if (fmt === "md") this.copyAndOffer(r, toMarkdown(grid));
          else if (fmt === "csv") this.copyAndOffer(r, toCsv(grid));
          else this.copyAndOffer(r, toTsv(grid), toHtml(grid));
        },
      ),
    );
    this.addSave(r);
    this.finish(r, toTsv(grid));
    void sel;
  }

  /** History of what was circled: the Library's History tab (30 days on Free). */
  private remember(actionId: ActionId, sel: CircleSelection) {
    const doc = this.opts.doc;
    void chrome.runtime
      .sendMessage({
        type: "circle/lib/history",
        entry: { actionId, type: sel.type, label: sel.label, url: doc.location.href, title: doc.title, snippet: sel.text.slice(0, 140) },
      })
      .catch(() => undefined);
  }

  private moveFolder(step: number) {
    const s = this.saving;
    if (!s) return;
    const n = s.rows.length;
    // -1 is "New folder", after the last folder.
    const order = [...Array(n).keys(), -1];
    const at = order.indexOf(s.selected());
    s.select(order[(at + step + order.length) % order.length]!);
    if (s.selected() !== -1) s.note.focus();
  }

  /** Save with S: pick a folder, add a note, Enter. A citation and the source link come along. */
  private async save(sel: CircleSelection) {
    this.cancel();
    const doc = this.opts.doc;
    let data: { folders: SaveFolder[]; lastFolderId: string | null; maxFolders: number | null } | undefined;
    try {
      data = await chrome.runtime.sendMessage({ type: "circle/lib/folders" });
    } catch {
      data = undefined;
    }
    if (this.sel !== sel) return;
    if (!data?.folders) {
      const r = this.openResult("Save to folder", this.sub(sel));
      return this.fail(r, "Your Library isn't reachable right now. Try again.", () => void this.save(sel));
    }
    const source = collectSourceMeta(doc);
    const citation = formatCitation(source);
    const card = saveCard(doc, {
      folders: data.folders,
      selectedId: data.lastFolderId,
      canAddFolder: data.maxFolders === null || data.folders.length < data.maxFolders,
      limitNote: `Free has ${data.maxFolders} folders. Pro has more.`,
      citeLine: "Citation added (APA) · Source link kept",
      orbHtml: this.ui.orbHtml(22, "curious"),
    });
    card.close.addEventListener("click", () => this.source.clear());
    this.saving = card;
    this.result = null;
    this.card = null;
    this.ui.showCard(card.root, this.anchor());
    card.note.focus();
    this.mark("save-folders", data.folders.map((f) => f.name).join("|"));

    const submit = async () => {
      if (this.saving !== card) return;
      const i = card.selected();
      const newFolder = i === -1 ? card.newInput.value.trim() : "";
      if (i === -1 && !newFolder) {
        card.newInput.focus();
        return;
      }
      card.save.disabled = true;
      const item = {
        type: sel.type,
        label: sel.label,
        content: visibleTextOf(sel.elements).slice(0, 20000),
        note: card.note.value.trim(),
        sourceUrl: source.url,
        sourceTitle: source.title,
        siteName: source.siteName ?? "",
        citation,
      };
      let res: { ok: boolean; id?: string; folderName?: string | null; error?: string } | undefined;
      try {
        res = await chrome.runtime.sendMessage({ type: "circle/lib/save", item, folderId: i === -1 ? null : data!.folders[i]!.id, newFolder });
      } catch {
        res = undefined;
      }
      if (this.saving !== card) return;
      if (!res?.ok) {
        card.save.disabled = false;
        card.error.hidden = false;
        card.error.textContent = res?.error ?? "That didn't save. Try again.";
        return;
      }
      this.remember("save", sel);
      this.saved(sel, res.id!, res.folderName ?? null, !!item.note);
    };
    card.save.addEventListener("click", () => void submit());
    for (const input of [card.note, card.newInput] as HTMLElement[]) {
      input.addEventListener("keydown", (e: KeyboardEvent) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          void submit();
        } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && (input === (card.newInput as HTMLElement) || !card.note.value.includes("\n"))) {
          e.preventDefault();
          this.moveFolder(e.key === "ArrowDown" ? 1 : -1);
        }
      });
    }
    this.primary = () => void submit();
  }

  private saved(sel: CircleSelection, id: string, folderName: string | null, withNote: boolean) {
    const r = this.openResult(folderName ? `Saved to ${folderName}` : "Saved", this.sub(sel));
    this.setOrb(r, "done");
    r.body.replaceChildren(
      renderText(this.opts.doc, `${withNote ? "With your note, an" : "With an"} APA citation and a link back to this page. Open your Library with Alt+Shift+L.`),
    );
    const undo = button(this.opts.doc, "Undo");
    undo.addEventListener("click", () => {
      void chrome.runtime.sendMessage({ type: "circle/lib/undo", id }).catch(() => undefined);
      r.title.textContent = "Removed";
      r.body.replaceChildren(renderText(this.opts.doc, "It's out of your Library."));
      r.buttons.replaceChildren();
      this.mark("saved-id", null);
    });
    r.buttons.replaceChildren(undo);
    this.mark("saved-id", id);
    this.finish(r, "Saved");
  }

  private addSave(r: ResultCardParts) {
    const b = button(this.opts.doc, "Save", { key: "S" });
    b.addEventListener("click", () => void this.run("save"));
    r.buttons.append(b);
  }

  private finish(r: ResultCardParts, text: string) {
    this.mark("result-status", "done");
    this.mark("result-text", text);
    void r;
  }

  private fail(r: ResultCardParts, message: string, retry?: () => void, code = "failed", actionId?: string) {
    track("error", { code, ...(actionId ? { actionId } : {}), domain: true });
    this.setOrb(r, "oops");
    r.body.classList.add("err");
    r.body.textContent = message;
    if (retry) {
      const b = button(this.opts.doc, "Try again", { primary: true });
      b.addEventListener("click", retry);
      r.buttons.replaceChildren(b);
      this.primary = retry;
    }
    this.mark("result-status", "error");
    this.mark("result-text", message);
  }

  private async capture(): Promise<string | undefined> {
    // Hide Circle's own drawing so the screenshot shows only the page.
    this.ui.setVisible(false);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    try {
      const a = this.anchor();
      const res = (await chrome.runtime.sendMessage({
        type: "circle/capture",
        rect: { x: a.x + 6, y: a.y + 6, width: a.width - 12, height: a.height - 12 },
        dpr: this.opts.doc.defaultView?.devicePixelRatio ?? 1,
      })) as { image?: string } | undefined;
      return res?.image;
    } catch {
      return undefined;
    } finally {
      this.ui.setVisible(true);
    }
  }

  private async runAi(action: AiActionId, sel: CircleSelection, extra: RunExtra) {
    this.cancel();
    const skill = extra.skill;
    this.activeSkill = skill ?? null;
    const r = this.openResult(skill ? skill.name : action === "copy-table" ? "Copy as table" : TITLES[action], this.sub(sel));
    r.body.replaceChildren(renderText(this.opts.doc, "", true));
    this.mark("result-status", "thinking");

    const image = sel.type === "chart" || sel.type === "image" ? await this.capture() : undefined;
    if (this.result !== r) return;
    if (action === "draft-reply" && !skill) await this.learnFromThread();
    if (this.result !== r) return;
    // A skill's result follows its recipe alone: no learned sign-off or tone.
    const memory = skill ? {} : ((await getMemory().catch(() => ({}))) as { signoff?: string; firstName?: string });
    const tone = skill ? undefined : (extra.tone ?? (action === "draft-reply" ? "friendly" : undefined));
    const web = action === "ask" && !skill && (await getSettings().catch(() => null))?.webSearch !== false;
    if (this.result !== r) return;
    const request: AiRunRequest = {
      action,
      ...(skill ? { skillId: skill.id } : {}),
      selection: buildSelectionPayload(sel, image),
      page: buildPageContext(sel, action, this.opts.doc),
      ...(extra.question ? { question: extra.question } : {}),
      ...(extra.previousAnswer ? { previousAnswer: extra.previousAnswer.slice(0, 4000) } : {}),
      ...(tone ? { tone } : {}),
      ...(skill ? {} : { memory }),
      ...(web ? { web: true } : {}),
      now: localNow(),
    };

    // A question the user typed goes to the agent: it can use tools in a loop before answering.
    if (action === "ask" && !skill && extra.question) {
      const { web: _web, ...plain } = request;
      return this.runAgentUi(r, sel, plain, web);
    }

    let sources: WebSource[] = [];

    let text = "";
    const started = performance.now();
    let firstWordMs: number | undefined;
    const port = chrome.runtime.connect({ name: "circle-ai" });
    this.port = port;
    port.onMessage.addListener((e: AiStreamEvent) => {
      if (this.port !== port) return;
      if (e.event === "delta") {
        if (!text) {
          this.setOrb(r, "rest");
          firstWordMs = performance.now() - started;
        }
        text += e.data.text;
        r.body.replaceChildren(renderText(this.opts.doc, text, true));
        this.mark("result-status", "streaming");
      } else if (e.event === "status") {
        if (!text) r.body.replaceChildren(renderText(this.opts.doc, "Searching the web…", true));
        this.mark("result-status", "searching");
      } else if (e.event === "sources") {
        sources = e.data.sources;
      } else if (e.event === "json") {
        this.handleJson(action, sel, r, e.data);
      } else if (e.event === "done") {
        this.port = null;
        port.disconnect();
        track("result_shown", { actionId: action, model: e.data.model, firstWordMs: firstWordMs ?? performance.now() - started, totalMs: performance.now() - started });
        this.lastResult = { actionId: action, at: Date.now() };
        if (text) {
          this.setOrb(r, "done");
          r.body.replaceChildren(renderText(this.opts.doc, text));
          if (sources.length) this.showSources(r, sources);
          this.lastAnswer = text;
          this.textButtons(action, sel, r, text, memory, skill);
          this.addFeedback(r, action, sel, text);
          if (skill) this.skillCredit(r, skill);
          else if (action === "ask" && extra.question) this.offerSaveAsSkill(r, sel, extra.question);
          this.finish(r, text);
        } else if (skill && this.result) {
          // Tables and events open their own card; credit the skill there.
          this.skillCredit(this.result, skill);
        }
      } else if (e.event === "error") {
        this.port = null;
        port.disconnect();
        if (e.data.code === "limit") track("upgrade_shown", { plan: "free" });
        if (skill && (e.data.code === "skill_off" || e.data.code === "skill_missing")) {
          // Drop it from this device now rather than at the next daily refresh.
          void chrome.runtime.sendMessage({ type: "circle/skills/remove", id: skill.id }).catch(() => undefined);
          return this.fail(r, e.data.message, undefined, e.data.code, action);
        }
        this.fail(r, e.data.message, () => void this.runAi(action, sel, extra), e.data.code, action);
      }
    });
    port.onDisconnect.addListener(() => {
      if (this.port === port) {
        this.port = null;
        this.fail(r, "Can't reach Circle right now. Try again in a moment.", () => void this.runAi(action, sel, extra));
      }
    });
    port.postMessage({ type: "run", request });
  }

  /**
   * The agent, on screen: each step's words stream in, each tool call and its result appear
   * as they happen, then the answer. Every step sends the whole conversation so far.
   */
  private async runAgentUi(r: ResultCardParts, sel: CircleSelection, request: AiRunRequest, webOn: boolean) {
    const doc = this.opts.doc;
    const chain = doc.createElement("ol");
    chain.className = "chain";
    chain.setAttribute("aria-label", "How Circle worked it out");
    chain.hidden = true;
    const answerBox = doc.createElement("div");
    r.body.replaceChildren(chain, answerBox);
    const events: AgentEvent[] = [];
    const started = performance.now();
    let live: HTMLElement | null = null;
    let liveText = "";
    const rows = new Map<string, HTMLElement>();
    const item = (cls: string) => {
      const li = doc.createElement("li");
      li.className = cls;
      chain.append(li);
      chain.hidden = false;
      return li;
    };
    const onEvent = (e: AgentEvent) => {
      events.push(e);
      if (e.type === "step") {
        live = null;
        liveText = "";
      } else if (e.type === "tool_call") {
        const li = item("tool");
        const name = doc.createElement("code");
        name.textContent = e.name;
        const args = doc.createElement("span");
        args.className = "args";
        args.textContent = ` ${Object.entries(e.input).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join(", ")}`;
        li.append(name, args);
        rows.set(e.id, li);
        this.mark("agent-tools", events.filter((x) => x.type === "tool_call").map((x) => (x as { name: string }).name).join(","));
      } else if (e.type === "tool_result") {
        const out = doc.createElement("div");
        out.className = e.ok ? "out" : "out bad";
        out.textContent = `${e.ok ? "→" : "✗"} ${summariseResult(e.name, e.result)}`;
        rows.get(e.id)?.append(out);
      }
    };
    const run = {};
    this.agentRun = run;
    try {
      const { answer } = await runAgent({
        step: (turns) =>
          this.agentRun !== run
            ? Promise.reject({ code: "cancelled" }) // the card moved on: stop the loop
            : this.agentStep(request, turns, (t) => {
            if (this.agentRun !== run) return;
            liveText += t;
            if (!live) live = item("think");
            live.textContent = liveText;
            this.mark("result-status", "streaming");
          }),
        runTool: (name, input) => this.runAgentTool(name, input, request, webOn),
        onEvent: (e) => this.agentRun === run && onEvent(e),
      });
      if (this.agentRun !== run || this.result !== r) return;
      // The last step's words are the answer: move them out of the chain.
      (live as HTMLElement | null)?.remove();
      chain.hidden = !chain.children.length;
      this.setOrb(r, "done");
      answerBox.replaceChildren(renderText(doc, answer));
      const tools = events.filter((e): e is Extract<AgentEvent, { type: "tool_call" }> => e.type === "tool_call");
      this.mark("agent-steps", String(events.filter((e) => e.type === "step").length));
      const sources = events.flatMap((e) => {
        if (e.type !== "tool_result" || e.name !== "search_web" || !e.ok) return [];
        try {
          return ((JSON.parse(e.result) as { sources?: WebSource[] }).sources ?? []) as WebSource[];
        } catch {
          return [];
        }
      });
      track("result_shown", { actionId: "ask", model: "agent", firstWordMs: performance.now() - started, totalMs: performance.now() - started });
      this.lastResult = { actionId: "ask", at: Date.now() };
      this.lastAnswer = answer;
      this.textButtons("ask", sel, r, answer);
      if (sources.length) this.showSources(r, sources.slice(0, 5));
      if (tools.length) {
        // The whole run as Markdown: the question, every step, tool call and result, the answer.
        const log = button(doc, "Copy log");
        log.addEventListener("click", () => {
          const md = agentLog(request.question ?? "", events, { page: request.page.url, selection: request.selection.text.slice(0, 600) });
          this.copyAndOffer(r, md);
          this.mark("agent-log", md);
        });
        r.buttons.append(log);
      }
      this.addFeedback(r, "ask", sel, answer);
      if (request.question) this.offerSaveAsSkill(r, sel, request.question);
      this.finish(r, answer);
    } catch (e) {
      if (this.agentRun !== run || this.result !== r) return;
      const err = e as { code?: string; message?: string };
      if (err.code === "limit") track("upgrade_shown", { plan: "free" });
      this.fail(r, err.message ?? "Couldn't work that out right now.", () => void this.runAi("ask", sel, { question: request.question, previousAnswer: request.previousAnswer }), err.code ?? "failed", "ask");
    }
  }

  /** One agent step through the background: the question and all turns so far in, the next reply out. */
  private agentStep(request: AiRunRequest, turns: AgentTurn[], onText: (t: string) => void): Promise<StepReply> {
    return new Promise((resolve, reject) => {
      const port = chrome.runtime.connect({ name: "circle-ai" });
      this.port = port;
      let settled = false;
      port.onMessage.addListener((e: { event: string; data: any }) => {
        if (this.port !== port) return;
        if (e.event === "delta") onText(String(e.data.text ?? ""));
        else if (e.event === "step" || e.event === "error") {
          settled = true;
          this.port = null;
          port.disconnect();
          if (e.event === "step") resolve({ content: e.data.content, stop: e.data.stop });
          else reject(e.data);
        }
      });
      port.onDisconnect.addListener(() => {
        if (settled) return;
        if (this.port === port) this.port = null;
        reject({ code: "network", message: "Can't reach Circle right now. Try again in a moment." });
      });
      port.postMessage({ type: "agent", body: { request, turns } });
    });
  }

  /** Runs one tool. The page's tools run here; the ones that need the internet, in the background. */
  private async runAgentTool(name: string, input: Record<string, unknown>, request: AiRunRequest, webOn: boolean): Promise<unknown> {
    const today = (request.now?.iso ?? localNow().iso).slice(0, 10);
    if (name === "calculate") return calculate(String(input.expression ?? ""));
    if (name === "days_between") return daysBetween(input, today);
    if (name === "find_on_page") return findOnPage(input, this.opts.doc.body?.innerText ?? "");
    if (name === "search_web" && !webOn) throw new ToolError("The user turned web search off in Settings. Answer from the page and the other tools, and say that a web search could help.");
    if (name === "convert_currency" || name === "search_web") {
      const res = (await chrome.runtime.sendMessage({ type: "circle/agent/tool", name, input, now: request.now })) as { ok: boolean; result?: unknown; error?: string } | undefined;
      if (!res?.ok) throw new ToolError(res?.error ?? "That tool isn't available right now. Answer without it.");
      return res.result;
    }
    throw new ToolError(`There is no tool called "${name}". Use one of: calculate, days_between, convert_currency, find_on_page, search_web.`);
  }

  private textButtons(action: AiActionId, sel: CircleSelection, r: ResultCardParts, text: string, memory: { signoff?: string } = {}, skill?: RunningSkill) {
    const doc = this.opts.doc;
    if (action === "draft-reply") {
      if (!skill && !r.extras.querySelector(".chips")) {
        r.extras.append(chips(doc, TONES, "friendly", (tone) => void this.runAi("draft-reply", sel, { tone: tone as Tone })));
      }
      if (memory.signoff && !r.extras.querySelector(".learned")) {
        const used = doc.createElement("div");
        used.className = "rsub learned";
        used.textContent = "Used your usual sign-off";
        r.extras.append(used);
      }
      const mail = mailAdapterFor(this.opts.hostname);
      const tone = (r.extras.querySelector(".chipb.on") as HTMLElement | null)?.textContent?.toLowerCase() ?? "friendly";
      const copy = button(doc, "Copy", mail ? {} : { primary: true, key: "Enter" });
      copy.addEventListener("click", () => this.copyAndOffer(r, text));
      const buttons: HTMLButtonElement[] = [copy];
      this.primary = () => this.copyAndOffer(r, text);
      if (mail) {
        const put = button(doc, `Put in ${mail.name}`, { primary: true, key: "Enter" });
        const insert = async () => {
          put.disabled = true;
          const ok = await mail.insert(doc, text, sel.elements[0] ?? null).catch(() => false);
          if (ok) {
            track("draft_inserted", { tone, edited: false });
            this.mark("inserted", "1");
            r.title.textContent = `In your ${mail.name} reply`;
            r.body.replaceChildren(renderText(doc, `Review it in ${mail.name}, change anything you like, then press Send.`));
            r.buttons.replaceChildren();
            this.primary = null;
            // The reply box has focus now; Circle steps aside.
            setTimeout(() => this.source.clear(), 1200);
          } else {
            this.copyAndOffer(r, text);
            this.mark("inserted", "copied");
            r.body.replaceChildren(renderText(doc, `I couldn't reach ${mail.name}'s reply box, so I copied the draft. Paste it with Ctrl+V.`));
            put.disabled = false;
          }
        };
        put.addEventListener("click", () => void insert());
        this.primary = () => void insert();
        buttons.unshift(put);
      }
      r.buttons.replaceChildren(...buttons);
      if (!mail) this.addSave(r); // in webmail the card keeps to Put in and Copy; S still saves
      if (!r.extras.querySelector(".never")) {
        const note = doc.createElement("div");
        note.className = "rsub never";
        note.textContent = mail ? `I never send. You review it in ${mail.name} and press Send.` : "I never send. You paste it, review it and press Send.";
        r.extras.append(note);
      }
      return;
    }
    const copy = button(doc, "Copy");
    copy.addEventListener("click", () => this.copyAndOffer(r, text));
    r.buttons.replaceChildren(copy);
    this.addSave(r);
  }

  /** The web pages an answer came from, as links that open in a new tab. */
  private showSources(r: ResultCardParts, sources: WebSource[]) {
    const doc = this.opts.doc;
    r.extras.querySelector(".sources")?.remove();
    const box = doc.createElement("div");
    box.className = "sources";
    const head = doc.createElement("div");
    head.className = "rsub";
    head.textContent = "From the web";
    const list = doc.createElement("ol");
    for (const s of sources) {
      let url: URL;
      try {
        url = new URL(s.url);
      } catch {
        continue;
      }
      if (url.protocol !== "https:" && url.protocol !== "http:") continue;
      const li = doc.createElement("li");
      const a = doc.createElement("a");
      a.href = url.href;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = s.title || url.hostname;
      const host = doc.createElement("span");
      host.className = "srchost";
      host.textContent = ` ${url.hostname.replace(/^www\./, "")}`;
      li.append(a, host);
      list.append(li);
    }
    if (!list.children.length) return;
    box.append(head, list);
    r.extras.prepend(box);
    this.mark("sources", sources.map((s) => s.url).join(" "));
  }

  /** Who wrote the skill, and a way to report it. */
  private skillCredit(r: ResultCardParts, skill: RunningSkill) {
    if (r.extras.querySelector(".skillby")) return;
    const doc = this.opts.doc;
    const line = doc.createElement("div");
    line.className = "rsub skillby";
    line.textContent = `Community skill by ${skill.author}${skill.verified ? ", checked by Circle" : ""}. `;
    const report = doc.createElement("button");
    report.type = "button";
    report.className = "linkb";
    report.textContent = "Report";
    report.addEventListener("click", () => {
      report.disabled = true;
      void chrome.runtime
        .sendMessage({ type: "circle/skills/report", id: skill.id, reason: "Reported from a result" })
        .then((res: { ok?: boolean } | undefined) => (report.textContent = res?.ok ? "Reported. Thank you." : "Couldn't report it right now."))
        .catch(() => (report.textContent = "Couldn't report it right now."));
    });
    line.append(report);
    r.extras.append(line);
  }

  /** After a typed question: keep it as a skill to reuse on pages like this one. */
  private offerSaveAsSkill(r: ResultCardParts, sel: CircleSelection, question: string) {
    if (r.extras.querySelector(".saveskill")) return;
    const doc = this.opts.doc;
    const b = doc.createElement("button");
    b.type = "button";
    b.className = "linkb saveskill";
    b.textContent = "Save as skill";
    b.addEventListener("click", () => {
      const host = this.opts.hostname.replace(/^www\./, "");
      const draft = {
        name: question.replace(/[?.!]+$/, "").slice(0, 60),
        instruction: question.length >= 10 ? question : `${question} (about what I circled)`,
        output: "answer",
        sites: /\./.test(host) ? [host] : [],
        types: [sel.type],
      };
      void chrome.runtime.sendMessage({ type: "circle/skills/compose", draft }).catch(() => undefined);
    });
    r.extras.append(b);
  }

  /** In webmail, learn the user's sign-off from messages they wrote in this thread (if learning is on). */
  private async learnFromThread() {
    const mail = mailAdapterFor(this.opts.hostname);
    if (!mail) return;
    const email = mail.accountEmail(this.opts.doc);
    if (!email) return;
    const learned = learnSignoff(mail.myMessages(this.opts.doc, email));
    if (!learned) return;
    await chrome.runtime.sendMessage({ type: "circle/learn", kind: "signoff", value: learned.signoff }).catch(() => undefined);
    await chrome.runtime.sendMessage({ type: "circle/learn", kind: "name", value: learned.name }).catch(() => undefined);
  }

  /** Thumbs under an answer; thumbs-down offers to share this one example, showing what would be sent. */
  private addFeedback(r: ResultCardParts, action: AiActionId, sel: CircleSelection, answer: string) {
    const doc = this.opts.doc;
    r.root.querySelector(".fb")?.remove();
    r.root.querySelector(".share")?.remove();
    const row = feedbackRow(doc, (up) => {
      track("result_feedback", { actionId: action, value: up ? "up" : "down" });
      r.root.querySelector(".share")?.remove();
      if (up) return;
      const selection = visibleTextOf(sel.elements).slice(0, 8000);
      const panel = sharePanel(doc, { selection, answer });
      panel.skip.addEventListener("click", () => panel.root.remove());
      panel.share.addEventListener("click", async () => {
        panel.share.disabled = true;
        const res = (await chrome.runtime
          .sendMessage({
            type: "circle/feedback/share",
            example: { action, type: sel.type, domain: this.opts.hostname, selection, answer: answer.slice(0, 8000), note: panel.note.value.trim() },
          })
          .catch(() => null)) as { ok?: boolean } | null;
        panel.root.replaceChildren(renderText(doc, res?.ok ? "Thanks. Shared once, and deleted after 90 days." : "That didn't send. Nothing was shared."));
        if (res?.ok) this.mark("shared", "1");
      });
      row.after(panel.root);
      panel.note.focus();
    });
    r.buttons.after(row);
  }

  private handleJson(action: AiActionId, sel: CircleSelection, r: ResultCardParts, data: unknown) {
    const doc = this.opts.doc;
    if (action === "copy-table") {
      const t = asTable(data);
      if (!t) return this.fail(r, "I couldn't read a table there.");
      this.showTable(sel, t);
      return;
    }
    if (action === "add-to-calendar") {
      this.lastResult = { actionId: action, at: Date.now() };
      const ev = asEvent(data);
      if (!ev) return this.fail(r, "I couldn't find a date and time there.");
      this.showEvent(r, ev);
      void doc;
    }
  }

  private showEvent(r: ResultCardParts, ev: CalendarEvent) {
    const doc = this.opts.doc;
    this.setOrb(r, "done");
    r.title.textContent = this.activeSkill?.name ?? "Add to calendar";
    r.body.replaceChildren(renderText(doc, "Here's the event I found. Check it, then add it."));
    const box = doc.createElement("div");
    box.className = "event";
    const t = doc.createElement("div");
    t.className = "etitle";
    t.textContent = ev.title;
    const row = (iconName: "add-to-calendar" | "pin", text: string) => {
      const d = doc.createElement("div");
      d.className = "erow";
      d.append(icon(doc, iconName, "#1F55C9"), doc.createTextNode(text));
      return d;
    };
    box.append(t, row("add-to-calendar", describeWhen(ev)));
    if (ev.location) box.append(row("pin", ev.location));
    r.extras.replaceChildren(box);

    const fileName = `${ev.title.replace(/[^\p{L}\p{N} _-]/gu, "").trim() || "Event"}.ics`;
    const ics = toIcs(ev);
    const line = (cls: string, text: string, color = "#2E9D6A") => {
      r.extras.querySelectorAll(".ok, .warn").forEach((n) => n.remove());
      const ok = doc.createElement("div");
      ok.className = cls;
      ok.append(icon(doc, "check", color), doc.createTextNode(text));
      r.extras.append(ok);
    };
    const download = () => {
      downloadFile(fileName, ics, "text/calendar", doc);
      this.mark("ics", ics);
      line("ok", "Downloaded. Open it to add the event to your calendar.");
    };
    // Without a connected calendar, the quickest way in is the calendar's own "new event" page,
    // already filled in: one click there saves it. Outlook on Outlook sites, Google elsewhere.
    const host = this.opts.hostname;
    const outlook = /(^|\.)outlook\.(live|office|office365)\.com$/.test(host);
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const link = outlook ? outlookCalendarUrl(ev, host) : googleCalendarUrl(ev, tz);
    const openCalendar = () => {
      this.mark("calendar-link", link);
      if (!this.opts.testMode) window.open(link, "_blank", "noopener");
      line("ok", `Opened in ${outlook ? "Outlook" : "Google Calendar"}. Check it there and press Save.`);
    };
    const add = button(doc, outlook ? "Add to Outlook" : "Add to Google Calendar", { primary: true, key: "Enter" });
    add.addEventListener("click", openCalendar);
    const dl = button(doc, "Download event");
    dl.addEventListener("click", download);
    const copy = button(doc, "Copy details");
    copy.addEventListener("click", () => this.copyAndOffer(r, `${ev.title}\n${describeWhen(ev)}${ev.location ? `\n${ev.location}` : ""}`));
    r.buttons.replaceChildren(add, dl, copy);
    this.primary = openCalendar;
    this.mark("calendar", "link");
    this.finish(r, JSON.stringify(ev));

    // With a connected calendar: check free time and add it directly. Otherwise the file is the way.
    void (chrome.runtime.sendMessage({ type: "circle/calendar/status" }) as Promise<CalendarStatus | undefined>)
      .then((status) => {
        if (this.result !== r || !status) return;
        const conn = status.connections[0];
        if (conn) return this.calendarConnected(r, ev, conn, download);
        const provider = status.available.google ? "google" : status.available.microsoft ? "microsoft" : null;
        if (!provider) return;
        if (!status.signedIn) return; // the calendar's own page works without signing in
        const why = doc.createElement("div");
        why.className = "rsub";
        why.textContent = "To add events directly, Circle needs to see when you're busy and add events you confirm. Nothing else.";
        const connect = button(doc, `Connect ${PROVIDER_NAME[provider]}`, { primary: true });
        const dl2 = button(doc, outlook ? "Open in Outlook" : "Open in Google Calendar");
        dl2.addEventListener("click", openCalendar);
        connect.addEventListener("click", async () => {
          connect.disabled = true;
          const res = (await chrome.runtime.sendMessage({ type: "circle/calendar/connect", provider }).catch(() => null)) as { ok?: boolean; email?: string | null; error?: string } | null;
          if (this.result !== r) return;
          if (res?.ok) {
            why.remove();
            void this.calendarConnected(r, ev, { provider, email: res.email ?? null }, download);
          } else {
            connect.disabled = false;
            line("warn", res?.error ?? "Couldn't connect the calendar.", "#A86B00");
          }
        });
        r.extras.append(why);
        r.buttons.replaceChildren(connect, dl2);
        this.primary = () => connect.click();
        this.mark("calendar", "connect");
      })
      .catch(() => undefined);
  }

  /** Connected: show the day around the event with busy times, then Add on Enter. */
  private async calendarConnected(r: ResultCardParts, ev: CalendarEvent, conn: CalendarStatus["connections"][number], download: () => void) {
    const doc = this.opts.doc;
    const allDay = ev.allDay || ev.start.length === 10;
    const start = new Date(allDay ? `${ev.start.slice(0, 10)}T00:00` : ev.start);
    const end = ev.end ? new Date(ev.end) : new Date(start.getTime() + (allDay ? 86400_000 : 3600_000));
    const win = allDay ? { start, end: new Date(start.getTime() + 86400_000) } : { start: new Date(start.getTime() - 2 * 3600_000), end: new Date(end.getTime() + 3600_000) };
    const checking = doc.createElement("div");
    checking.className = "rsub";
    checking.textContent = "Checking your calendar…";
    r.extras.append(checking);

    const fb = (await chrome.runtime.sendMessage({ type: "circle/calendar/freebusy", start: win.start.toISOString(), end: win.end.toISOString() }).catch(() => null)) as
      | { ok: true; busy: { start: string; end: string }[] }
      | { ok: false; error: string }
      | null;
    if (this.result !== r) return;
    checking.remove();
    const busy = fb?.ok ? fb.busy.map((b) => ({ start: new Date(b.start), end: new Date(b.end) })) : [];
    const clash = busy.some((b) => b.start < end && b.end > start);
    if (!allDay && fb?.ok) r.extras.append(dayStrip(doc, win, { start, end }, busy));
    const status = doc.createElement("div");
    if (!fb?.ok) {
      status.className = "warn";
      status.textContent = "I couldn't check your calendar, but I can still add the event.";
    } else {
      status.className = clash ? "warn" : "ok";
      status.append(icon(doc, "check", clash ? "#A86B00" : "#2E9D6A"), doc.createTextNode(clash ? "You have something else at that time" : "You're free then · Reminder 15 min before"));
    }
    const who = doc.createElement("div");
    who.className = "rsub";
    who.textContent = `${PROVIDER_NAME[conn.provider]}${conn.email ? ` · ${conn.email}` : ""}`;
    r.extras.append(status, who);
    this.mark("calendar", clash ? "busy" : "free");

    const add = button(doc, "Add", { primary: true, key: "Enter" });
    const dl = button(doc, "Download instead");
    dl.addEventListener("click", download);
    const doAdd = async () => {
      add.disabled = true;
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const res = (await chrome.runtime.sendMessage({ type: "circle/calendar/add", event: ev, timeZone: tz }).catch(() => null)) as { ok: boolean; link?: string | null; error?: string } | null;
      if (this.result !== r) return;
      if (res?.ok) {
        r.title.textContent = `Added to ${PROVIDER_NAME[conn.provider]}`;
        status.replaceChildren(icon(doc, "check", "#2E9D6A"), doc.createTextNode("Added, with a reminder 15 minutes before."));
        status.className = "ok";
        const buttons: HTMLButtonElement[] = [];
        if (res.link) {
          const open = button(doc, "Open in calendar");
          open.addEventListener("click", () => doc.defaultView?.open(res.link!, "_blank", "noopener"));
          buttons.push(open);
        }
        r.buttons.replaceChildren(...buttons);
        this.primary = null;
        this.mark("calendar", "added");
      } else {
        add.disabled = false;
        status.className = "warn";
        status.textContent = res?.error ?? "That didn't add. Try again, or download it instead.";
      }
    };
    add.addEventListener("click", () => void doAdd());
    r.buttons.replaceChildren(add, dl);
    this.primary = () => void doAdd();
  }

  // ---------- test pages only ----------

  private mark(key: string, value: string | null) {
    if (!this.opts.testMode) return;
    const attr = `data-${key}`;
    if (value === null) this.ui.host.removeAttribute(attr);
    else this.ui.host.setAttribute(attr, value);
  }
}

/** A tool result in a few words, for the chain on screen (the model gets the whole result). */
function summariseResult(name: string, raw: string): string {
  try {
    const r = JSON.parse(raw) as Record<string, any>;
    if (name === "calculate") return `${r.result}`;
    if (name === "days_between") return `${r.days} days (${r.from_weekday} ${r.from} to ${r.to_weekday} ${r.to})`;
    if (name === "convert_currency") return `${r.amount} ${r.from} = ${r.result} ${r.to} (rate ${r.rate}${r.date ? `, ${r.date}` : ""})`;
    if (name === "find_on_page") return `${r.matches.length} ${r.matches.length === 1 ? "match" : "matches"}: ${String(r.matches[0]).slice(0, 120)}`;
    if (name === "search_web") return `${String(r.answer).slice(0, 140)}${r.sources?.length ? ` (${r.sources.length} sources)` : ""}`;
  } catch {
    /* an error message, as text */
  }
  return raw.length > 160 ? `${raw.slice(0, 160)}…` : raw;
}
