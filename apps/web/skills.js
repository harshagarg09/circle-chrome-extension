// The skill gallery (/skills) and one shared skill (/skill?id=…).
// "Add to Circle" buttons carry data-circle-skill; the extension's script on this site
// handles them and fetches the skill itself, so this page can't change what gets added.
const api = document.querySelector('meta[name="circle-api"]')?.content ?? "https://api.circleme.ai";
const status = document.getElementById("skill-status");
const OUTPUT = { answer: "An answer", draft: "A draft to send", table: "A table", event: "A calendar event" };
const TYPES = { text: "text", table: "tables", chart: "charts", image: "images", price: "prices", event: "dates", address: "addresses", code: "code", email: "emails", form: "forms" };
const INSTALL = "https://chromewebstore.google.com/search/circleme.ai";

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") n.className = v;
    else if (k.startsWith("data-")) n.setAttribute(k, v);
    else n[k] = v;
  }
  for (const kid of kids) if (kid != null && kid !== false) n.append(kid);
  return n;
}

const hasCircle = () => document.documentElement.dataset.circleExtension === "1";
const where = (r) => [r.sites.length ? `on ${r.sites.join(", ")}` : "on any site", r.types.length ? `for ${r.types.map((t) => TYPES[t] ?? t).join(", ")}` : ""].filter(Boolean).join(", ");
const people = (n) => `${n} ${n === 1 ? "person uses" : "people use"} it`;

function addButton(s) {
  // Without the extension the button is a plain link to install Circle first.
  const b = el("button", { class: "btn btn-primary small", type: "button", "data-circle-skill": s.id }, "Add to Circle");
  b.addEventListener("click", () => {
    if (!hasCircle()) location.href = INSTALL;
  });
  return b;
}

function card(s) {
  const r = s.recipe;
  return el(
    "li",
    { class: "skill-card" },
    el("h2", {}, el("a", { href: `/skill?id=${s.id}` }, r.name)),
    s.verified ? el("span", { class: "skill-badge" }, "Checked by Circle") : null,
    el("p", {}, r.description || r.instruction.slice(0, 140)),
    el("p", { class: "skill-meta" }, `${OUTPUT[r.output] ?? ""} · ${where(r)} · by ${s.author} · ${people(s.installs)}`),
    addButton(s),
  );
}

async function gallery(q = "") {
  status.textContent = "Loading skills…";
  try {
    const res = await fetch(`${api}/skills/gallery${q ? `?q=${encodeURIComponent(q)}` : ""}`);
    const body = await res.json();
    if (!body.ok) throw new Error(body.error?.message);
    const list = document.getElementById("skill-list");
    list.replaceChildren(...body.skills.map(card));
    status.textContent = body.skills.length ? "" : q ? `No skills match "${q}" yet.` : "No skills in the gallery yet.";
  } catch {
    status.textContent = "Can't load skills right now. Try again in a minute.";
  }
}

async function one(id) {
  const box = document.getElementById("skill");
  if (!/^sk_[A-Za-z0-9]{16}$/.test(id ?? "")) {
    status.textContent = "This link doesn't point to a skill.";
    return;
  }
  try {
    const res = await fetch(`${api}/skills/${id}`);
    const body = await res.json();
    if (!body.ok) {
      status.textContent = body.error?.code === "skill_off" ? "This skill was turned off." : "That skill isn't available any more.";
      return;
    }
    const s = body.skill;
    const r = s.recipe;
    document.title = `${r.name}, a skill for Circle`;
    box.replaceChildren(
      el("h1", {}, r.name),
      s.verified ? el("span", { class: "skill-badge" }, "Checked by Circle") : null,
      el("p", { class: "lead" }, r.description),
      el("p", { class: "skill-meta" }, `By ${s.author} · ${people(s.installs)}`),
      el("h2", {}, "Exactly what it tells Circle"),
      el("blockquote", { class: "skill-words" }, r.instruction),
      el(
        "dl",
        { class: "skill-facts" },
        el("dt", {}, "Makes"),
        el("dd", {}, OUTPUT[r.output] ?? r.output),
        el("dt", {}, "Shows up"),
        el("dd", {}, where(r)),
        r.input ? el("dt", {}, "Asks you first") : null,
        r.input ? el("dd", {}, r.input.label) : null,
      ),
      addButton(s),
      el("p", { class: "skill-note" }, s.listing === "listed" ? "This skill is in the gallery." : "Shared by link. Circle hasn't reviewed it for the gallery, so read the words above before adding it."),
    );
    box.hidden = false;
    status.textContent = "";
  } catch {
    status.textContent = "Can't load this skill right now. Try again in a minute.";
  }
}

const form = document.getElementById("skill-search");
if (form) {
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void gallery(new FormData(form).get("q")?.toString().trim() ?? "");
  });
  void gallery();
} else {
  void one(new URLSearchParams(location.search).get("id"));
}
