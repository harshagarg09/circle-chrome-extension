import { useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import MiniSearch from "minisearch";
import type { MeResponse } from "@circle/shared/api";
import { bibliography, type CitationStyle } from "@circle/shared/cite";
import { freePlan, proPlan, type SelectionType } from "@circle/shared/actions";
import { Orb } from "../../src/character/Orb";
import { db, type HistoryEntry, type Item } from "../../src/library/db";
import {
  clearHistory,
  createFolder,
  deleteFolder,
  deleteHistory,
  FolderLimitError,
  listFolders,
  listHistory,
  listItems,
  renameFolder,
  updateItem,
} from "../../src/library/repo";

type View = "all" | "unfiled" | "history" | string;
type Sync = { state: "off" | "syncing" } | { state: "ok" | "offline"; at: number | null };
type Account =
  | { signedIn: false; available: { google: boolean; microsoft: boolean; dev: boolean }; sync: Sync }
  | { signedIn: true; me: MeResponse | null; sync: Sync };

const send = <T,>(msg: unknown) => chrome.runtime.sendMessage(msg) as Promise<T>;

const NOUN: Record<SelectionType, string> = {
  text: "passage", table: "table", chart: "chart", image: "image", code: "code snippet", email: "email",
  event: "event", price: "price", address: "address", form: "form",
};
const VERB: Record<string, string> = {
  explain: "Explained", summarize: "Summarized", ask: "Asked about", "draft-reply": "Drafted a reply to",
  "add-to-calendar": "Made an event from", "copy-table": "Copied", save: "Saved",
};
const article = (w: string) => (/^[aeiou]/i.test(w) ? "an" : "a");
const phrase = (h: HistoryEntry) => `${VERB[h.actionId] ?? "Used"} ${article(NOUN[h.type] ?? "item")} ${NOUN[h.type] ?? "item"}`;

function when(ms: number) {
  const d = new Date(ms);
  const today = new Date();
  const days = Math.round((new Date(today.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86400_000);
  if (days === 0) return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (days === 1) return "Yesterday";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) });
}

function ago(ms: number | null) {
  if (!ms) return "";
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return when(ms);
}

function download(name: string, text: string, type = "application/json") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------------------------------------------------------------------------

export function App() {
  const [view, setView] = useState<View>("all");
  const [query, setQuery] = useState("");
  const [style, setStyle] = useState<CitationStyle>(() => {
    try {
      return (localStorage.getItem("circle.citeStyle") as CitationStyle) || "apa";
    } catch {
      return "apa";
    }
  });
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const folders = useLiveQuery(() => listFolders(), []) ?? [];
  const allItems = useLiveQuery(() => listItems("all"), []) ?? [];
  const history = useLiveQuery(() => listHistory(), []) ?? [];

  const refreshAccount = (refresh = true) =>
    send<Account>({ type: "circle/account", refresh }).then(setAccount, () => undefined);
  useEffect(() => {
    void refreshAccount();
    const t = setInterval(() => void refreshAccount(false), 15_000);
    return () => clearInterval(t);
  }, []);

  const say = (text: string, undo?: () => void) => {
    clearTimeout(toastTimer.current);
    setToast({ text, undo });
    toastTimer.current = setTimeout(() => setToast(null), 5000);
  };

  const chooseStyle = (s: CitationStyle) => {
    setStyle(s);
    try {
      localStorage.setItem("circle.citeStyle", s);
    } catch {
      // per-viewer convenience only
    }
  };

  // Full-text search over everything saved (instant, on the device).
  const search = useMemo(() => {
    const ms = new MiniSearch<Item>({
      fields: ["content", "note", "sourceTitle", "siteName", "label"],
      storeFields: ["id"],
      searchOptions: { prefix: true, fuzzy: 0.2, boost: { note: 2, sourceTitle: 1.5 } },
    });
    ms.addAll(allItems);
    return ms;
  }, [allItems]);

  const visible = useMemo(() => {
    if (query.trim()) {
      const hits = new Set(search.search(query.trim()).map((r) => r.id as string));
      return allItems.filter((i) => hits.has(i.id));
    }
    if (view === "all") return allItems;
    if (view === "unfiled") return allItems.filter((i) => !i.folderId || !folders.some((f) => f.id === i.folderId));
    return allItems.filter((i) => i.folderId === view);
  }, [query, search, allItems, view, folders]);

  const unfiledCount = allItems.filter((i) => !i.folderId || !folders.some((f) => f.id === i.folderId)).length;
  const folder = folders.find((f) => f.id === view);
  const plan = account?.signedIn ? account.me?.plan ?? "free" : "free";
  const maxFolders = plan === "pro" ? proPlan.folders : freePlan.folders;
  const heading = query.trim() ? `Results for "${query.trim()}"` : view === "history" ? "History" : view === "all" ? "Everything" : view === "unfiled" ? "Unfiled" : folder?.name ?? "Folder";

  if (view !== "all" && view !== "unfiled" && view !== "history" && folders.length && !folder) setView("all");

  const copyCitations = async () => {
    const list = visible.map((i) => i.citation?.[style]).filter((c): c is string => !!c);
    if (!list.length) return say("No citations here yet.");
    await navigator.clipboard.writeText(bibliography(list));
    say(`Copied ${list.length} ${style.toUpperCase()} citation${list.length === 1 ? "" : "s"}.`);
  };

  const exportAll = async () => {
    const [f, i, h] = await Promise.all([db().folders.toArray(), db().items.toArray(), db().history.toArray()]);
    const strip = <T extends { times?: unknown; dirty?: unknown; deleted?: boolean }>(rows: T[]) =>
      rows.filter((r) => !r.deleted).map(({ times: _t, dirty: _d, deleted: _x, ...rest }) => rest);
    download("circle-library.json", JSON.stringify({ exportedAt: new Date().toISOString(), folders: strip(f), items: strip(i), history: strip(h) }, null, 2));
  };

  return (
    <main className="panel">
      <header className="panel-head">
        <Orb size={30} mode={account?.sync.state === "syncing" ? "thinking" : "rest"} className="breathe" />
        <h1>Library</h1>
        <SyncBadge account={account} />
      </header>

      <div className="search" role="search">
        <input
          type="search"
          placeholder="Search everything you saved"
          aria-label="Search your Library"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <nav className="chips" aria-label="Folders">
        <Chip on={view === "all" && !query} onClick={() => (setView("all"), setQuery(""))} label="All" count={allItems.length} />
        {folders.map((f) => (
          <Chip key={f.id} on={view === f.id && !query} onClick={() => (setView(f.id), setQuery(""))} label={f.name} count={f.count} />
        ))}
        {unfiledCount > 0 && <Chip on={view === "unfiled" && !query} onClick={() => (setView("unfiled"), setQuery(""))} label="Unfiled" count={unfiledCount} />}
        <Chip on={view === "history" && !query} onClick={() => (setView("history"), setQuery(""))} label="History" />
        <NewFolder
          disabled={maxFolders !== null && folders.length >= maxFolders}
          onCreate={async (name) => {
            try {
              const f = await createFolder(name, maxFolders);
              setView(f.id);
            } catch (e) {
              say(e instanceof FolderLimitError ? e.message : "That folder name didn't work.");
            }
          }}
        />
      </nav>

      {view === "history" && !query ? (
        <HistoryList
          entries={history}
          plan={plan}
          onDelete={(h) => void deleteHistory(h.id)}
          onClear={() => {
            if (window.confirm("Delete all history on this device and in your account? This can't be undone.")) void clearHistory().then(() => say("History deleted."));
          }}
        />
      ) : (
        <>
          <div className="section-head">
            {folder && !query ? (
              <FolderTitle
                name={folder.name}
                onRename={(n) => void renameFolder(folder.id, n)}
                onDelete={() => {
                  const id = folder.id;
                  void deleteFolder(id).then(() => {
                    setView("all");
                    say(`Deleted "${folder.name}". Its items are in Unfiled.`, () => void updateFolderBack(id));
                  });
                }}
              />
            ) : (
              <h2>{heading}</h2>
            )}
            <div className="cite-tools">
              <div className="seg" role="group" aria-label="Citation style">
                {(["apa", "mla"] as const).map((s) => (
                  <button key={s} type="button" className={style === s ? "on" : ""} aria-pressed={style === s} onClick={() => chooseStyle(s)}>
                    {s.toUpperCase()}
                  </button>
                ))}
              </div>
              <button type="button" className="link" onClick={() => void copyCitations()}>
                Copy citations
              </button>
            </div>
          </div>

          {visible.length === 0 ? (
            <Empty searching={!!query.trim()} total={allItems.length} />
          ) : (
            <ul className="items">
              {visible.map((i) => (
                <ItemCard
                  key={i.id}
                  item={i}
                  style={style}
                  folders={folders}
                  onCopied={(what) => say(`Copied the ${what}.`)}
                  onDelete={() => {
                    void updateItem(i.id, { deleted: true });
                    say("Removed from your Library.", () => void updateItem(i.id, { deleted: false }));
                  }}
                />
              ))}
            </ul>
          )}
        </>
      )}

      <AccountPanel account={account} onChange={() => void refreshAccount()} onExport={() => void exportAll()} say={say} />

      {toast && (
        <div className="toast" role="status">
          <span>{toast.text}</span>
          {toast.undo && (
            <button
              type="button"
              onClick={() => {
                toast.undo?.();
                setToast(null);
              }}
            >
              Undo
            </button>
          )}
        </div>
      )}
    </main>
  );
}

/** Undo a folder delete: bring the folder back (its items stay unfiled; the user can move them). */
async function updateFolderBack(id: string) {
  const { edit } = await import("../../src/library/repo");
  await edit("folder", id, { deleted: false });
}

function SyncBadge({ account }: { account: Account | null }) {
  if (!account?.signedIn) return null;
  const s = account.sync;
  const text = s.state === "syncing" ? "Syncing" : s.state === "offline" ? "Offline, saved here" : s.state === "ok" ? `Synced ${ago(s.at)}` : "";
  return (
    <span className={`sync ${s.state}`} aria-live="polite">
      {text}
    </span>
  );
}

function Chip({ on, onClick, label, count }: { on: boolean; onClick: () => void; label: string; count?: number }) {
  return (
    <button type="button" className={`chip${on ? " on" : ""}`} aria-pressed={on} onClick={onClick}>
      {label}
      {count !== undefined && <span className="n">{count}</span>}
    </button>
  );
}

function NewFolder({ disabled, onCreate }: { disabled: boolean; onCreate: (name: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  if (!editing) {
    return (
      <button
        type="button"
        className="chip add"
        title={disabled ? `Free has ${freePlan.folders} folders. Pro has as many as you like.` : "New folder"}
        aria-label="New folder"
        disabled={disabled}
        onClick={() => setEditing(true)}
      >
        + New folder
      </button>
    );
  }
  const done = () => {
    if (name.trim()) onCreate(name);
    setName("");
    setEditing(false);
  };
  return (
    <input
      className="chip-input"
      autoFocus
      aria-label="Folder name"
      placeholder="Folder name"
      value={name}
      maxLength={60}
      onChange={(e) => setName(e.target.value)}
      onBlur={done}
      onKeyDown={(e) => {
        if (e.key === "Enter") done();
        if (e.key === "Escape") (setName(""), setEditing(false));
      }}
    />
  );
}

function FolderTitle({ name, onRename, onDelete }: { name: string; onRename: (n: string) => void; onDelete: () => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  useEffect(() => setValue(name), [name]);
  if (editing) {
    const done = () => {
      if (value.trim() && value.trim() !== name) onRename(value);
      setEditing(false);
    };
    return (
      <input
        className="title-input"
        autoFocus
        aria-label="Folder name"
        value={value}
        maxLength={60}
        onChange={(e) => setValue(e.target.value)}
        onBlur={done}
        onKeyDown={(e) => e.key === "Enter" && done()}
      />
    );
  }
  return (
    <div className="folder-title">
      <h2>{name}</h2>
      <button type="button" className="link quiet" onClick={() => setEditing(true)}>
        Rename
      </button>
      <button type="button" className="link quiet" onClick={onDelete}>
        Delete
      </button>
    </div>
  );
}

function ItemCard({
  item,
  style,
  folders,
  onCopied,
  onDelete,
}: {
  item: Item;
  style: CitationStyle;
  folders: { id: string; name: string }[];
  onCopied: (what: string) => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState(item.note);
  useEffect(() => setNote(item.note), [item.note]);
  const long = item.content.length > 260;
  const source = item.siteName || (() => {
    try {
      return new URL(item.sourceUrl).hostname.replace(/^www\./, "");
    } catch {
      return "";
    }
  })();
  const citation = item.citation?.[style];

  const saveNote = () => {
    setEditing(false);
    if (note.trim() !== item.note) void updateItem(item.id, { note: note.trim() });
  };

  return (
    <li className="item">
      <div className="item-meta">
        <span className="pill">{item.label.split(" · ")[0]}</span>
        <span className="src">
          {source}
          {source ? " · " : ""}
          {when(item.createdAt)}
        </span>
          <select
            className="move"
            aria-label="Move to folder"
            value={folders.some((f) => f.id === item.folderId) ? item.folderId! : ""}
            onChange={(e) => void updateItem(item.id, { folderId: e.target.value || null })}
          >
            <option value="">Unfiled</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
      </div>
      <p className={`content${open || !long ? "" : " clamp"}`}>{item.content}</p>
      {long && (
        <button type="button" className="link quiet" onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Show more"}
        </button>
      )}

      {editing ? (
        <textarea
          className="note-edit"
          autoFocus
          aria-label="Note"
          rows={2}
          maxLength={2000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onBlur={saveNote}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              saveNote();
            }
            if (e.key === "Escape") (setNote(item.note), setEditing(false));
          }}
        />
      ) : item.note ? (
        <button type="button" className="note" onClick={() => setEditing(true)} title="Edit note">
          Note: {item.note}
        </button>
      ) : null}

      <div className="item-actions">
        {citation && (
          <button
            type="button"
            className="link"
            title={citation}
            onClick={() => void navigator.clipboard.writeText(citation).then(() => onCopied(`${style.toUpperCase()} citation`))}
          >
            Copy citation
          </button>
        )}
        {!item.note && !editing && (
          <button type="button" className="link quiet" onClick={() => setEditing(true)}>
            Add note
          </button>
        )}
        {item.sourceUrl && (
          <a className="link quiet" href={item.sourceUrl} target="_blank" rel="noreferrer noopener">
            Source
          </a>
        )}
        <button type="button" className="link quiet danger" aria-label="Delete item" onClick={onDelete}>
          Delete
        </button>
      </div>
      {citation && <p className="citation">{citation}</p>}
    </li>
  );
}

function HistoryList({ entries, plan, onDelete, onClear }: { entries: HistoryEntry[]; plan: "free" | "pro"; onDelete: (h: HistoryEntry) => void; onClear: () => void }) {
  return (
    <section className="history">
      <div className="section-head">
        <h2>History</h2>
        {entries.length > 0 && (
          <button type="button" className="link danger" onClick={onClear}>
            Delete all history
          </button>
        )}
      </div>
      <p className="hint">{plan === "pro" ? "Kept until you delete it." : `Kept for ${freePlan.historyDays} days on Free.`} Only you can see it.</p>
      {entries.length === 0 ? (
        <p className="hint">Nothing yet. Everything you circle shows up here.</p>
      ) : (
        <ul className="hist">
          {entries.map((h) => (
            <li key={h.id}>
              <div className="h-main">
                <div className="h-title">{phrase(h)}</div>
                <div className="h-sub">
                  {h.domain} · {when(h.createdAt)}
                </div>
                {h.snippet && <div className="h-snip">{h.snippet}</div>}
              </div>
              <button type="button" className="link quiet" aria-label={`Delete "${phrase(h)}"`} onClick={() => onDelete(h)}>
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Empty({ searching, total }: { searching: boolean; total: number }) {
  if (searching) return <p className="hint pad">Nothing matches. Try fewer words.</p>;
  return (
    <section className="empty">
      <Orb size={72} mode="curious" />
      <p className="empty-title">{total ? "This folder is empty." : "Nothing saved yet."}</p>
      <p className="empty-body">
        Hold <kbd>Alt</kbd>, circle anything on a page, then press <kbd>S</kbd> to save it here with a note and a citation.
      </p>
    </section>
  );
}

function AccountPanel({ account, onChange, onExport, say }: { account: Account | null; onChange: () => void; onExport: () => void; say: (t: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [open, setOpen] = useState(false);
  if (!account) return null;

  const act = async (msg: unknown, after?: string) => {
    setBusy(true);
    try {
      const res = await send<{ ok?: boolean; error?: string }>(msg);
      if (res && res.ok === false) say(res.error ?? "That didn't work.");
      else if (after) say(after);
    } finally {
      setBusy(false);
      onChange();
    }
  };

  if (!account.signedIn) {
    const { google, microsoft, dev } = account.available;
    if (!open) {
      return (
        <footer className="account compact">
          <span className="hint grow">Saved on this device only.</span>
          <button type="button" className="btn small" onClick={() => setOpen(true)}>
            Sign in to sync
          </button>
        </footer>
      );
    }
    return (
      <footer className="account">
        <div className="acc-row">
          <p className="acc-title grow">Keep your Library on every device</p>
          <button type="button" className="x" aria-label="Close" onClick={() => setOpen(false)}>
            ×
          </button>
        </div>
        <p className="hint">Sign in and everything you save syncs to your account. It's never sold or used for ads.</p>
        <div className="acc-buttons">
          {google && (
            <button type="button" className="btn" disabled={busy} onClick={() => void act({ type: "circle/signin", provider: "google" })}>
              Continue with Google
            </button>
          )}
          {microsoft && (
            <button type="button" className="btn" disabled={busy} onClick={() => void act({ type: "circle/signin", provider: "microsoft" })}>
              Continue with Microsoft
            </button>
          )}
        </div>
        {!google && !microsoft && !dev && <p className="hint">Sign-in isn't set up in this build yet. Your Library is saved on this device.</p>}
        {dev && (
          <form
            className="dev"
            onSubmit={(e) => {
              e.preventDefault();
              if (email.includes("@")) void act({ type: "circle/signin", provider: "dev", email }, "Signed in.");
            }}
          >
            <input type="email" aria-label="Developer sign-in email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            <button type="submit" className="btn" disabled={busy}>
              Sign in (development)
            </button>
          </form>
        )}
        <button type="button" className="link quiet" onClick={onExport}>
          Export my Library
        </button>
      </footer>
    );
  }

  const me = account.me;
  if (!open) {
    return (
      <footer className="account compact">
        <button type="button" className="acc-summary" aria-expanded={false} onClick={() => setOpen(true)}>
          <span className={`plan ${me?.plan ?? "free"}`}>{me?.plan === "pro" ? "Pro" : "Free"}</span>
          <span className="hint grow">{me ? `${me.usage.today} of ${me.usage.limit} answers today` : "Signed in"}</span>
          <span className="link">Account</span>
        </button>
      </footer>
    );
  }
  return (
    <footer className="account">
      <div className="acc-row">
        <div className="acc-who">
          <div className="acc-title">{me?.user.name || me?.user.email || "Signed in"}</div>
          {me?.user.name && <div className="hint">{me.user.email}</div>}
        </div>
        <span className={`plan ${me?.plan ?? "free"}`}>{me?.plan === "pro" ? "Pro" : "Free"}</span>
        <button type="button" className="x" aria-label="Close account" onClick={() => setOpen(false)}>
          ×
        </button>
      </div>
      {me && (
        <div className="usage" aria-label="Answers used today">
          <div className="bar">
            <span style={{ width: `${Math.min(100, (me.usage.today / me.usage.limit) * 100)}%` }} />
          </div>
          <span className="hint">
            {me.usage.today} of {me.usage.limit} answers today
          </span>
        </div>
      )}
      <div className="acc-buttons">
        {me?.plan !== "pro" && me?.pro?.onSale !== false && (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void act({ type: "circle/checkout" })}>
            Go Pro · ${proPlan.priceUsdPerMonth} a month
          </button>
        )}
        {me?.plan !== "pro" && me?.pro?.onSale === false && !me.pro.notify && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => void act({ type: "circle/pro-notify", on: true }, "Thanks. We'll email you when Pro launches.")}
          >
            Notify me when Pro launches
          </button>
        )}
        <button type="button" className="btn" disabled={busy} onClick={() => void act({ type: "circle/sync" }, "Synced.")}>
          Sync now
        </button>
      </div>
      {me?.plan !== "pro" && me?.pro?.onSale === false && me.pro.notify && (
        <p className="hint pro-note" data-testid="pro-notify-on">
          We'll email {me.user.email} once when Pro launches, with a founding price for beta users.{" "}
          <button type="button" className="link quiet" disabled={busy} onClick={() => void act({ type: "circle/pro-notify", on: false }, "Okay, no email about Pro.")}>
            Undo
          </button>
        </p>
      )}
      <div className="acc-links">
        <button type="button" className="link quiet" onClick={onExport}>
          Export my Library
        </button>
        <button type="button" className="link quiet" onClick={() => void act({ type: "circle/signout" }, "Signed out. Your Library stays on this device.")}>
          Sign out
        </button>
        {confirmDelete ? (
          <span className="confirm">
            Delete your account and its synced copy?{" "}
            <button type="button" className="link danger" onClick={() => void act({ type: "circle/delete-account" }, "Account deleted.").then(() => setConfirmDelete(false))}>
              Delete
            </button>{" "}
            <button type="button" className="link quiet" onClick={() => setConfirmDelete(false)}>
              Keep it
            </button>
          </span>
        ) : (
          <button type="button" className="link quiet danger" onClick={() => setConfirmDelete(true)}>
            Delete account
          </button>
        )}
      </div>
    </footer>
  );
}
