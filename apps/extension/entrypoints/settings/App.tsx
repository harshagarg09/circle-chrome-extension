import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import type { MeResponse } from "@circle/shared/api";
import { freePlan, proPlan } from "@circle/shared/actions";
import { Orb } from "../../src/character/Orb";
import { db, type Fact, type HistoryEntry } from "../../src/library/db";
import { blockSite, clearHistory, deleteHistory, forgetAllFacts, forgetFact, listBlocked, listFacts, listFolders, listHistory, listItems, unblockSite } from "../../src/library/repo";
import { DEFAULT_SETTINGS, getSettings, isPaused, onSettings, setSettings, type Settings } from "../../src/settings";
import { SkillsSection } from "./Skills";

type Section = "know" | "shortcuts" | "skills" | "account";
const SECTIONS: Section[] = ["know", "shortcuts", "skills", "account"];
type Account = { signedIn: false } | { signedIn: true; me: MeResponse | null };
type Calendar = { signedIn: boolean; available: { google: boolean; microsoft: boolean }; connections: { provider: "google" | "microsoft"; email: string | null }[] };

const send = <T,>(msg: unknown) => chrome.runtime.sendMessage(msg) as Promise<T>;
const VERB: Record<string, string> = {
  explain: "Explained", summarize: "Summarized", ask: "Asked about", "draft-reply": "Drafted a reply to",
  "add-to-calendar": "Made an event from", "copy-table": "Copied", save: "Saved",
};
const NOUN: Record<string, string> = { text: "passage", table: "table", chart: "chart", image: "image", code: "code snippet", email: "email", event: "event", price: "price", address: "address", form: "form" };
const phrase = (h: HistoryEntry) => {
  const n = NOUN[h.type] ?? "item";
  return `${VERB[h.actionId] ?? "Used"} ${/^[aeiou]/.test(n) ? "an" : "a"} ${n}`;
};
const factText = (f: Fact) =>
  f.kind === "signoff" ? `You sign emails “${f.value}”` : f.kind === "name" ? `Your name is ${f.value}` : f.value;
const time = (ms: number) => {
  const d = new Date(ms);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
};
/** Circle's own list, always on (src/config.ts); shown by kind. */
const BUILT_IN = ["Banking", "Payments", "Password managers", "Sign-in pages"];

function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className={`switch${on ? " on" : ""}`} disabled={disabled} onClick={() => onChange(!on)}>
      <span />
    </button>
  );
}

export function App() {
  const [section, setSection] = useState<Section>(() => {
    const h = location.hash.slice(1).split("/")[0] as Section;
    return SECTIONS.includes(h) ? h : "know";
  });
  const [settings, setLocal] = useState<Settings>(DEFAULT_SETTINGS);
  const [account, setAccount] = useState<Account | null>(null);
  const [toast, setToast] = useState("");

  const reloadAccount = () => void send<Account>({ type: "circle/account", refresh: false }).then(setAccount, () => undefined);
  useEffect(() => {
    void getSettings().then(setLocal);
    void send<Account>({ type: "circle/account" }).then(setAccount, () => undefined);
    return onSettings(setLocal);
  }, []);
  useEffect(() => {
    // Keep a deeper skills address (a draft from "Save as skill") until that page has read it.
    if (!location.hash.startsWith(`#${section}/`)) history.replaceState(null, "", `#${section}`);
  }, [section]);

  const say = (t: string) => {
    setToast(t);
    setTimeout(() => setToast(""), 4000);
  };
  const change = async (c: Partial<Settings>) => setLocal(await setSettings(c));

  return (
    <div className="shell">
      <nav className="side" aria-label="Settings">
        <div className="brand">
          <Orb size={28} />
          <span>Circle</span>
        </div>
        <button type="button" className="nav" onClick={() => void chrome.sidePanel?.open?.({ windowId: chrome.windows.WINDOW_ID_CURRENT })}>
          Library
        </button>
        {(
          [
            ["know", "What I know"],
            ["shortcuts", "Actions and shortcuts"],
            ["skills", "Skills"],
            ["account", "Account and plan"],
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" className={`nav${section === id ? " on" : ""}`} aria-current={section === id ? "page" : undefined} onClick={() => setSection(id)}>
            {label}
          </button>
        ))}
      </nav>
      <main className="content">
        {section === "know" && <WhatIKnow settings={settings} change={change} account={account} say={say} />}
        {section === "shortcuts" && <Shortcuts settings={settings} change={change} say={say} />}
        {section === "skills" && <SkillsSection signedIn={!!account?.signedIn} say={say} />}
        {section === "account" && <AccountSection account={account} say={say} onChange={reloadAccount} />}
      </main>
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

function WhatIKnow({ settings, change, account, say }: { settings: Settings; change: (c: Partial<Settings>) => Promise<void>; account: Account | null; say: (t: string) => void }) {
  const history = useLiveQuery(() => listHistory(), []) ?? [];
  const facts = useLiveQuery(() => listFacts(), []) ?? [];
  const blocked = useLiveQuery(() => listBlocked(), []) ?? [];
  const items = useLiveQuery(() => listItems("all"), []) ?? [];
  const folders = useLiveQuery(() => listFolders(), []) ?? [];
  const [site, setSite] = useState("");
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [recentStats, setRecentStats] = useState<{ event: string; properties: Record<string, unknown> }[]>([]);
  const [calendar, setCalendar] = useState<Calendar | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const load = () => chrome.storage.local.get("circle.telemetry.recent").then((r) => setRecentStats((r["circle.telemetry.recent"] as typeof recentStats | undefined) ?? []));
    void load();
    void send<Calendar>({ type: "circle/calendar/status" }).then(setCalendar, () => undefined);
    const t = setInterval(() => {
      setNow(Date.now());
      void load();
    }, 5000);
    return () => clearInterval(t);
  }, []);

  const signedIn = account?.signedIn === true;
  const plan = signedIn ? account.me?.plan ?? "free" : "free";
  const paused = isPaused(settings, now);

  const addSite = async () => {
    const added = await blockSite(site);
    if (!added) return say("That doesn't look like a web address.");
    setSite("");
    say(`I'll close my eyes on ${added}.`);
  };

  const wipe = async () => {
    if (signedIn) {
      const r = await send<{ ok: boolean; error?: string }>({ type: "circle/delete-account" });
      if (!r.ok) return say(r.error ?? "Couldn't delete your account right now. Nothing was deleted.");
    }
    const d = db();
    await d.transaction("rw", [d.folders, d.items, d.history, d.facts, d.blocked, d.meta], async () => {
      for (const t of [d.folders, d.items, d.history, d.facts, d.blocked, d.meta]) await t.clear();
    });
    await chrome.storage.local.remove(["circle.picks", "circle.memory", "circle.lastFolder", "circle.telemetry.recent", "circle.blocked", "circle.saved"]);
    void send({ type: "circle/changed" });
    setConfirmWipe(false);
    say(signedIn ? "Deleted everything, including your account." : "Deleted everything on this device.");
  };

  return (
    <>
      <header className="head">
        <h1>What I know</h1>
        <p>Everything I've read, saved or learned about you. Delete anything, anytime.</p>
      </header>
      <div className="grid">
        <section className="card" aria-labelledby="recent">
          <div className="row">
            <h2 id="recent">Recent activity</h2>
            <button type="button" className="link" onClick={() => void chrome.sidePanel?.open?.({ windowId: chrome.windows.WINDOW_ID_CURRENT })}>
              See all
            </button>
          </div>
          {history.length === 0 && <p className="muted">Nothing yet.</p>}
          <ul className="list">
            {history.slice(0, 5).map((h) => (
              <li key={h.id}>
                <div className="grow">
                  <div>{phrase(h)}</div>
                  <div className="muted small">
                    {h.domain} · {time(h.createdAt)}
                  </div>
                </div>
                <button type="button" className="link quiet" aria-label={`Delete ${phrase(h)}`} onClick={() => void deleteHistory(h.id)}>
                  Delete
                </button>
              </li>
            ))}
          </ul>
          <p className="muted small">
            {plan === "pro" ? "Kept until you delete it." : `Kept for ${freePlan.historyDays} days on Free.`}{" "}
            {history.length > 0 && (
              <button
                type="button"
                className="link danger"
                onClick={() => {
                  if (confirm("Delete all history? This can't be undone.")) void clearHistory().then(() => say("History deleted."));
                }}
              >
                Delete all history
              </button>
            )}
          </p>
        </section>

        <section className="card" aria-labelledby="learned">
          <div className="row">
            <h2 id="learned">Things I've learned</h2>
            <Toggle on={settings.learning} label="Learn about me" onChange={(v) => void change({ learning: v })} />
          </div>
          <p className="muted small">
            {settings.learning
              ? "Used to make drafts sound like you. I learn only from emails you wrote, when you ask me to reply."
              : "Off: I don't learn anything new or use what I learned."}
          </p>
          <div className="chips">
            {facts.length === 0 && <span className="muted small">Nothing yet.</span>}
            {facts.map((f) => (
              <span key={f.id} className="chip">
                {factText(f)}
                <button type="button" aria-label={`Forget: ${factText(f)}`} onClick={() => void forgetFact(f.id)}>
                  ×
                </button>
              </span>
            ))}
          </div>
          {facts.length > 1 && (
            <button type="button" className="link danger small" onClick={() => void forgetAllFacts().then(() => say("Forgotten."))}>
              Forget all of it
            </button>
          )}
        </section>

        <section className="card" aria-labelledby="eyes">
          <h2 id="eyes">Where I close my eyes</h2>
          <p className="muted small">I never read these sites, even if you circle them.</p>
          <div className="chips">
            {BUILT_IN.map((b) => (
              <span key={b} className="chip fixed">
                {b}
              </span>
            ))}
            {blocked.map((b) => (
              <span key={b.id} className="chip">
                {b.pattern}
                <button type="button" aria-label={`Stop blocking ${b.pattern}`} onClick={() => void unblockSite(b.id)}>
                  ×
                </button>
              </span>
            ))}
          </div>
          <form
            className="add"
            onSubmit={(e) => {
              e.preventDefault();
              void addSite();
            }}
          >
            <input aria-label="Add a site" placeholder="Add a site, like mybank.com" value={site} onChange={(e) => setSite(e.target.value)} />
            <button type="submit" className="btn small">
              Add
            </button>
          </form>
          <div className="row opt">
            <div className="grow">
              <div>Suggestions on their own</div>
              <div className="muted small">Off. I speak up only when you ask. (Coming in a later version.)</div>
            </div>
            <Toggle on={false} label="Suggestions on their own" disabled onChange={() => undefined} />
          </div>
        </section>

        <section className="card" aria-labelledby="data">
          <h2 id="data">Your data</h2>
          <p>
            Library: {items.length} item{items.length === 1 ? "" : "s"} in {folders.length} folder{folders.length === 1 ? "" : "s"}
          </p>
          <p className="muted small">
            {signedIn && account.me ? `Synced to ${account.me.user.email}.` : "Saved on this device only."} Never sold, never used for ads.
          </p>
          <div className="buttons">
            {paused ? (
              <button type="button" className="btn small" onClick={() => void change({ pausedUntil: 0 }).then(() => say("Circle is awake again."))}>
                Paused until {new Date(settings.pausedUntil).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })} · Resume
              </button>
            ) : (
              <button type="button" className="btn small" onClick={() => void change({ pausedUntil: Date.now() + 3600_000 }).then(() => say("Paused for an hour. Holding Alt does nothing until then."))}>
                Pause Circle for 1 hour
              </button>
            )}
            <button type="button" className="btn small" onClick={() => void chrome.sidePanel?.open?.({ windowId: chrome.windows.WINDOW_ID_CURRENT })}>
              Export from the Library
            </button>
          </div>
          {confirmWipe ? (
            <p className="confirm">
              Delete your Library, history, what I learned{signedIn ? " and your account" : ""}? This can't be undone.{" "}
              <button type="button" className="link danger" onClick={() => void wipe()}>
                Delete everything
              </button>{" "}
              <button type="button" className="link quiet" onClick={() => setConfirmWipe(false)}>
                Keep it
              </button>
            </p>
          ) : (
            <button type="button" className="link danger" onClick={() => setConfirmWipe(true)}>
              Delete all my data
            </button>
          )}
        </section>

        <section className="card" aria-labelledby="improve">
          <div className="row">
            <h2 id="improve">Help improve Circle</h2>
            <Toggle on={settings.telemetry} label="Help improve Circle" onChange={(v) => void change({ telemetry: v })} />
          </div>
          <p className="muted small">
            Anonymous usage stats: which actions you pick and how fast they are, with the site's domain. Never page content, titles or full addresses. Kept 13 months.
          </p>
          <p className="muted small">
            Examples are shared only when you choose, after a thumbs-down, and you see exactly what's sent. They're deleted after 90 days.
          </p>
          {settings.telemetry && recentStats.length > 0 && (
            <details>
              <summary>The last {recentStats.length} stats, exactly as sent</summary>
              <pre className="stats">{recentStats.map((e) => `${e.event} ${JSON.stringify(e.properties)}`).join("\n")}</pre>
            </details>
          )}
        </section>

        <section className="card" aria-labelledby="cal">
          <h2 id="cal">Connected calendars</h2>
          {!calendar?.signedIn && <p className="muted small">Sign in from the Library to add events straight to your calendar. Until then, events download as files.</p>}
          {calendar?.signedIn && calendar.connections.length === 0 && <p className="muted small">None. I'll ask the first time you add an event, and only to see when you're busy and add events you confirm.</p>}
          <ul className="list">
            {calendar?.connections.map((c) => (
              <li key={c.provider}>
                <div className="grow">
                  <div>{c.provider === "google" ? "Google Calendar" : "Outlook Calendar"}</div>
                  {c.email && <div className="muted small">{c.email}</div>}
                </div>
                <button
                  type="button"
                  className="link danger"
                  onClick={() =>
                    void send({ type: "circle/calendar/disconnect", provider: c.provider }).then(() => {
                      say("Disconnected. I can't see or change that calendar any more.");
                      void send<Calendar>({ type: "circle/calendar/status" }).then(setCalendar);
                    })
                  }
                >
                  Disconnect
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------

const SHORTCUTS: [string, string][] = [
  ["Hold Alt", "Wake Circle; point, click, drag a box or draw a loop"],
  ["1, 2, 3", "Run one of the 3 ready actions"],
  ["Enter", "Run the top action, or the main button on a result"],
  ["Tab", "Show the other actions"],
  ["S", "Save to a folder"],
  ["Start typing", "Ask anything about the selection"],
  ["Esc", "Close"],
  ["Alt+Shift+L", "Open the Library"],
];

function Shortcuts({ settings, change, say }: { settings: Settings; change: (c: Partial<Settings>) => Promise<void>; say: (t: string) => void }) {
  const turnOnVoice = async (on: boolean) => {
    if (!on) return change({ voice: false });
    try {
      // Asks Chrome once for the microphone, for Circle (not for every site).
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      await change({ voice: true });
      say("Voice is on. Hold Alt over something for a moment, then speak.");
    } catch {
      say("The microphone is blocked. Allow it for Circle in Chrome's settings, then try again.");
    }
  };
  return (
    <>
      <header className="head">
        <h1>Actions and shortcuts</h1>
        <p>Everything works from the keyboard. Results open beside what you circled.</p>
      </header>
      <section className="card wide">
        <table className="keys">
          <tbody>
            {SHORTCUTS.map(([k, d]) => (
              <tr key={k}>
                <th>
                  <kbd>{k}</kbd>
                </th>
                <td>{d}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <button type="button" className="link" onClick={() => void chrome.tabs.create({ url: "chrome://extensions/shortcuts" })}>
          Change the Library shortcut
        </button>
      </section>
      <section className="card wide">
        <div className="row">
          <div className="grow">
            <h2>Hold Alt and speak</h2>
            <p className="muted small">
              Hold Alt over something for a moment and ask out loud; let go of Alt to ask. The microphone is on only while you hold Alt. Chrome turns your speech into text.
            </p>
          </div>
          <Toggle on={settings.voice} label="Hold Alt and speak" onChange={(v) => void turnOnVoice(v)} />
        </div>
      </section>
      <section className="card wide">
        <div className="row">
          <div className="grow">
            <h2>Search the web</h2>
            <p className="muted small">
              When you ask a question the page can't answer, I can search the web and show my sources. Search words never include personal details such as names, emails, phone
              numbers or account and booking numbers.
            </p>
          </div>
          <Toggle on={settings.webSearch} label="Search the web for my questions" onChange={(v) => void change({ webSearch: v })} />
        </div>
      </section>
    </>
  );
}

function ProNotify({ notify, email, say, onChange }: { notify: boolean; email: string; say: (t: string) => void; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const toggle = async (on: boolean) => {
    setBusy(true);
    const r = await send<{ ok: boolean; error?: string }>({ type: "circle/pro-notify", on }).catch(() => ({ ok: false, error: undefined }));
    setBusy(false);
    if (!r.ok) return say(r.error ?? "Couldn't save that right now.");
    say(on ? "Thanks. We'll email you when Pro launches." : "Okay, no email about Pro.");
    onChange();
  };
  if (notify) {
    return (
      <p className="muted small" data-testid="pro-notify-on">
        We'll email {email} once when Pro launches, with a founding price for beta users.{" "}
        <button type="button" className="link" disabled={busy} onClick={() => void toggle(false)}>
          Undo
        </button>
      </p>
    );
  }
  return (
    <>
      <p className="muted small">Circle is free while it's in beta. Pro is coming, and beta users will get a founding price.</p>
      <button type="button" className="btn btn-primary small" disabled={busy} onClick={() => void toggle(true)}>
        Notify me when Pro launches
      </button>
    </>
  );
}

function AccountSection({ account, say, onChange }: { account: Account | null; say: (t: string) => void; onChange: () => void }) {
  if (!account) return null;
  return (
    <>
      <header className="head">
        <h1>Account and plan</h1>
      </header>
      <section className="card wide">
        {account.signedIn && account.me ? (
          <>
            <p>
              <strong>{account.me.user.name ?? account.me.user.email}</strong> · {account.me.user.email}
            </p>
            <p>
              {account.me.plan === "pro" ? "Pro" : "Free"} plan · {account.me.usage.today} of {account.me.usage.limit} answers today
            </p>
            {account.me.plan === "free" && account.me.pro?.onSale !== false && (
              <button type="button" className="btn btn-primary small" onClick={() => void send<{ ok: boolean; error?: string }>({ type: "circle/checkout" }).then((r) => !r.ok && say(r.error ?? "Checkout isn't open yet."))}>
                Go Pro · ${proPlan.priceUsdPerMonth} a month
              </button>
            )}
            {account.me.plan === "free" && account.me.pro?.onSale === false && (
              <ProNotify notify={account.me.pro.notify} email={account.me.user.email} say={say} onChange={onChange} />
            )}
          </>
        ) : (
          <p className="muted">Not signed in. Your Library is saved on this device. Sign in from the Library to sync it.</p>
        )}
      </section>
    </>
  );
}
