import { useEffect, useState } from "react";
import { selectionTypes, type SelectionType } from "@circle/shared/actions";
import { skillOutputLabels, skillOutputs, type SkillOutput } from "@circle/shared/skill-match";
import type { PublicSkill, SkillRecipeInput } from "@circle/shared/skills";
import { SITE_URL, skillLink } from "../../src/config";

type Installed = PublicSkill & { installedAt: number; mine?: boolean };
type Mine = PublicSkill & { disabled: boolean; reports: number };
type Res<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const send = <T,>(msg: unknown) => chrome.runtime.sendMessage(msg) as Promise<T>;

const TYPE_LABEL: Record<SelectionType, string> = {
  text: "Text", table: "Tables", chart: "Charts", image: "Images", price: "Prices", event: "Dates",
  address: "Addresses", code: "Code", email: "Emails", form: "Forms",
};
const LISTING: Record<PublicSkill["listing"], string> = {
  none: "Shared by link only",
  pending: "Waiting for review",
  listed: "In the gallery",
  rejected: "Not accepted for the gallery",
};

interface Draft {
  name: string;
  description: string;
  instruction: string;
  output: SkillOutput;
  sites: string;
  types: SelectionType[];
  question: string;
}
const EMPTY: Draft = { name: "", description: "", instruction: "", output: "answer", sites: "", types: [], question: "" };

const fromRecipe = (r: Partial<SkillRecipeInput>): Draft => ({
  name: r.name ?? "",
  description: r.description ?? "",
  instruction: r.instruction ?? "",
  output: (r.output as SkillOutput | undefined) ?? "answer",
  sites: (r.sites ?? []).join(", "),
  types: (r.types ?? []) as SelectionType[],
  question: r.input?.label ?? "",
});
const toRecipe = (d: Draft): SkillRecipeInput => ({
  name: d.name,
  description: d.description,
  instruction: d.instruction,
  output: d.output,
  sites: d.sites.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean),
  types: d.types,
  ...(d.question.trim() ? { input: { label: d.question } } : {}),
});

/** A draft handed over from "Save as skill" in the overlay: #skills/new?draft=… */
function draftFromHash(): Draft | null {
  const m = location.hash.match(/^#skills\/new\?draft=(.*)$/);
  if (!m) return null;
  try {
    return fromRecipe(JSON.parse(decodeURIComponent(m[1]!)) as Partial<SkillRecipeInput>);
  } catch {
    return fromRecipe({});
  }
}

export function SkillsSection({ signedIn, say }: { signedIn: boolean; say: (t: string) => void }) {
  const [installed, setInstalled] = useState<Installed[]>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  const [mine, setMine] = useState<Mine[]>([]);
  const [editing, setEditing] = useState<{ id?: string; draft: Draft } | null>(() => {
    const d = draftFromHash();
    return d ? { draft: d } : null;
  });

  const reload = async () => {
    const r = await send<{ skills?: Installed[]; removed?: string[] }>({ type: "circle/skills/installed" }).catch(() => null);
    setInstalled(r?.skills ?? []);
    setRemoved(r?.removed ?? []);
    if (signedIn) {
      const m = await send<Res<{ skills: Mine[] }>>({ type: "circle/skills/mine" }).catch(() => null);
      setMine(m?.ok ? m.skills : []);
    }
  };
  useEffect(() => {
    void reload();
  }, [signedIn]);

  const copyLink = async (id: string) => {
    await navigator.clipboard.writeText(skillLink(id)).catch(() => undefined);
    say("Link copied. Anyone with it can add this skill.");
  };

  return (
    <>
      <header className="head">
        <h1>Skills</h1>
        <p>Recipes from the community that join your ready actions on the sites they're made for. A skill only describes what to make; it can't run code.</p>
      </header>

      {removed.length > 0 && (
        <section className="card wide notice" role="status">
          <p>
            Removed because they were turned off: {removed.join(", ")}.{" "}
            <button type="button" className="link" onClick={() => void send({ type: "circle/skills/seen-removed" }).then(reload)}>
              OK
            </button>
          </p>
        </section>
      )}

      {editing ? (
        <Editor
          key={editing.id ?? "new"}
          initial={editing.draft}
          id={editing.id}
          signedIn={signedIn}
          onCancel={() => {
            setEditing(null);
            history.replaceState(null, "", "#skills");
          }}
          onSaved={(name) => {
            setEditing(null);
            history.replaceState(null, "", "#skills");
            say(`Saved "${name}". It's ready in your actions.`);
            void reload();
          }}
        />
      ) : (
        <section className="card wide" aria-labelledby="yours">
          <div className="row">
            <h2 id="yours">Your skills</h2>
            <button type="button" className="btn small" onClick={() => setEditing({ draft: EMPTY })}>
              New skill
            </button>
          </div>
          {!signedIn && <p className="muted small">Sign in (Account and plan) to write skills and share them.</p>}
          {signedIn && mine.length === 0 && <p className="muted small">None yet. Make one here, or press "Save as skill" after asking Circle a question.</p>}
          <ul className="list">
            {mine.map((s) => (
              <li key={s.id} data-testid="my-skill">
                <div className="grow">
                  <div>{s.recipe.name}</div>
                  <div className="muted small">
                    {LISTING[s.listing]}
                    {s.disabled ? " · turned off" : ""} · {s.installs} {s.installs === 1 ? "person uses" : "people use"} it
                  </div>
                </div>
                <button type="button" className="link" onClick={() => setEditing({ id: s.id, draft: fromRecipe(s.recipe) })}>
                  Edit
                </button>
                <button type="button" className="link" onClick={() => void copyLink(s.id)}>
                  Copy link
                </button>
                {(s.listing === "none" || s.listing === "rejected") && (
                  <button
                    type="button"
                    className="link"
                    onClick={() =>
                      void send<Res>({ type: "circle/skills/list", id: s.id }).then((r) => {
                        say(r.ok ? "Sent for review. It joins the gallery once it's checked." : r.error);
                        void reload();
                      })
                    }
                  >
                    Submit to gallery
                  </button>
                )}
                <button
                  type="button"
                  className="link danger"
                  onClick={() =>
                    void send<Res>({ type: "circle/skills/delete", id: s.id }).then((r) => {
                      say(r.ok ? `Deleted "${s.recipe.name}".` : r.error);
                      void reload();
                    })
                  }
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card wide" aria-labelledby="added">
        <h2 id="added">Added skills</h2>
        {installed.length === 0 && <p className="muted small">No skills added yet. Browse the gallery below.</p>}
        <ul className="list">
          {installed.map((s) => (
            <li key={s.id} data-testid="installed-skill">
              <div className="grow">
                <div>
                  {s.recipe.name} {s.verified && <span className="badge">Checked by Circle</span>}
                </div>
                <div className="muted small">
                  {s.mine ? "Yours" : `By ${s.author}`} · makes {skillOutputLabels[s.recipe.output].toLowerCase()}
                  {s.recipe.sites.length ? ` · on ${s.recipe.sites.join(", ")}` : " · on any site"}
                </div>
              </div>
              <button type="button" className="link" onClick={() => void copyLink(s.id)}>
                Copy link
              </button>
              <button
                type="button"
                className="link"
                onClick={() =>
                  void send({ type: "circle/skills/remove", id: s.id }).then(() => {
                    say(`Removed "${s.recipe.name}".`);
                    void reload();
                  })
                }
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      </section>

      <Gallery installed={new Set(installed.map((s) => s.id))} onAdded={(name) => (say(`Added "${name}".`), void reload())} />
    </>
  );
}

function Gallery({ installed, onAdded }: { installed: Set<string>; onAdded: (name: string) => void }) {
  const [q, setQ] = useState("");
  const [list, setList] = useState<PublicSkill[] | null>(null);
  const [error, setError] = useState("");
  const load = async (query: string) => {
    const r = await send<Res<{ skills: PublicSkill[] }>>({ type: "circle/skills/gallery", q: query }).catch(() => null);
    if (r?.ok) {
      setList(r.skills);
      setError("");
    } else setError(r?.error ?? "Can't reach Circle right now.");
  };
  useEffect(() => {
    void load("");
  }, []);
  return (
    <section className="card wide" aria-labelledby="gallery">
      <div className="row">
        <h2 id="gallery">Gallery</h2>
        <a className="link" href={`${SITE_URL}/skills`} target="_blank" rel="noreferrer">
          Open on circleme.ai
        </a>
      </div>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void load(q);
        }}
      >
        <input className="input grow" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search skills, such as invoice or job" aria-label="Search the skill gallery" />
        <button type="submit" className="btn small">
          Search
        </button>
      </form>
      {error && <p className="muted small">{error}</p>}
      <ul className="list">
        {(list ?? []).map((s) => (
          <li key={s.id} data-testid="gallery-skill">
            <div className="grow">
              <div>
                {s.recipe.name} {s.verified && <span className="badge">Checked by Circle</span>}
              </div>
              <div className="muted small">
                {s.recipe.description} · {s.installs} {s.installs === 1 ? "person uses" : "people use"} it
              </div>
            </div>
            {installed.has(s.id) ? (
              <span className="muted small">Added</span>
            ) : (
              <button
                type="button"
                className="btn small"
                aria-label={`Add ${s.recipe.name}`}
                onClick={() => void send<Res>({ type: "circle/skills/install", id: s.id }).then((r) => (r.ok ? onAdded(s.recipe.name) : setError(r.error)))}
              >
                Add
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Editor({ initial, id, signedIn, onCancel, onSaved }: { initial: Draft; id?: string; signedIn: boolean; onCancel: () => void; onSaved: (name: string) => void }) {
  const [d, setD] = useState<Draft>(initial);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const save = async () => {
    setBusy(true);
    const r = await send<Res<{ skill: PublicSkill }>>({ type: "circle/skills/save", ...(id ? { id } : {}), recipe: toRecipe(d) }).catch(() => null);
    setBusy(false);
    if (r?.ok) onSaved(r.skill.recipe.name);
    else setError(r?.error ?? "Couldn't save it right now.");
  };
  return (
    <section className="card wide editor" aria-labelledby="edit">
      <h2 id="edit">{id ? "Edit skill" : "New skill"}</h2>
      {!signedIn && <p className="muted small">Sign in (Account and plan) to save skills.</p>}
      <label className="field">
        <span>Name</span>
        <input className="input" value={d.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} placeholder="Job post to tracker row" />
      </label>
      <label className="field">
        <span>What it does, in one line</span>
        <input className="input" value={d.description} maxLength={200} onChange={(e) => set({ description: e.target.value })} placeholder="Turns a job post into one row for your tracker" />
      </label>
      <label className="field">
        <span>Instruction for Circle</span>
        <textarea
          className="input"
          rows={4}
          value={d.instruction}
          maxLength={1500}
          onChange={(e) => set({ instruction: e.target.value })}
          placeholder="Make a table with one row: Company, Role, Location, Apply by. Leave a cell empty when the post doesn't say."
        />
      </label>
      <label className="field">
        <span>It makes</span>
        <select className="input" value={d.output} onChange={(e) => set({ output: e.target.value as SkillOutput })}>
          {skillOutputs.map((o) => (
            <option key={o} value={o}>
              {skillOutputLabels[o]}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Sites it's for (leave empty for any site)</span>
        <input className="input" value={d.sites} onChange={(e) => set({ sites: e.target.value })} placeholder="linkedin.com, naukri.com" />
      </label>
      <fieldset className="field">
        <legend>What it's for (leave all off for anything)</legend>
        <div className="chips">
          {selectionTypes.map((t) => (
            <label key={t} className={`chip toggle${d.types.includes(t) ? " on" : ""}`}>
              <input type="checkbox" checked={d.types.includes(t)} onChange={(e) => set({ types: e.target.checked ? [...d.types, t] : d.types.filter((x) => x !== t) })} />
              {TYPE_LABEL[t]}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="field">
        <span>A question to ask first (optional)</span>
        <input className="input" value={d.question} maxLength={80} onChange={(e) => set({ question: e.target.value })} placeholder="Which tone?" />
      </label>
      <p className="muted small">Skills can't contain links. Anyone you share a skill with sees exactly these words before adding it.</p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="row">
        <button type="button" className="link" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary small" disabled={busy || !signedIn} onClick={() => void save()}>
          {id ? "Save changes" : "Save skill"}
        </button>
      </div>
    </section>
  );
}
