/**
 * Citations from page metadata: APA 7 and MLA 9 for web pages.
 * Pure functions; the extension collects the metadata, these format it.
 */

export interface SourceMeta {
  url: string;
  title: string;
  /** Person names ("Lena Ortiz") or an organisation ("World Health Organization"). */
  authors: string[];
  siteName?: string;
  /** ISO date, at least YYYY. */
  published?: string;
  /** ISO date the user saved it. */
  accessed: string;
}

export interface Citation {
  apa: string;
  mla: string;
}

export type CitationStyle = keyof Citation;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MLA_MONTHS = ["Jan.", "Feb.", "Mar.", "Apr.", "May", "June", "July", "Aug.", "Sept.", "Oct.", "Nov.", "Dec."];

interface Ymd {
  y: number;
  m?: number;
  d?: number;
}

export function parseDate(iso?: string): Ymd | undefined {
  const m = iso?.trim().match(/^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?/);
  if (!m) return undefined;
  const y = Number(m[1]);
  if (y < 1000 || y > 3000) return undefined;
  const mo = m[2] ? Number(m[2]) : undefined;
  const d = m[3] ? Number(m[3]) : undefined;
  return { y, m: mo && mo >= 1 && mo <= 12 ? mo : undefined, d: mo && d && d >= 1 && d <= 31 ? d : undefined };
}

const ORG_WORDS = /\b(university|institute|organi[sz]ation|association|society|department|ministry|agency|council|foundation|news|press|team|staff|editors?|inc\.?|ltd\.?|llc|corp\.?|company|group|school|college|centre|center|bureau|office)\b/i;

/** A person's name split into given names and family name; organisations stay whole. */
function splitName(name: string): { given: string[]; family: string } | null {
  const clean = name.replace(/^by\s+/i, "").replace(/\s+/g, " ").trim();
  if (!clean || ORG_WORDS.test(clean) || /\d/.test(clean)) return null;
  if (clean.includes(",")) {
    const [family, given] = clean.split(",", 2).map((s) => s.trim());
    if (family && given) return { family, given: given.split(" ").filter(Boolean) };
  }
  const parts = clean.split(" ");
  if (parts.length < 2 || parts.length > 4) return null;
  const family = parts.pop()!;
  return { given: parts, family };
}

const initials = (given: string[]) =>
  given
    .map((g) =>
      g
        .split("-")
        .map((p) => `${p[0]!.toUpperCase()}.`)
        .join("-"),
    )
    .join(" ");

function apaAuthors(authors: string[]): string {
  const names = authors.map((a) => {
    const n = splitName(a);
    return n ? `${n.family}, ${initials(n.given)}` : a.trim();
  });
  if (names.length === 1) return names[0]!;
  if (names.length <= 20) return `${names.slice(0, -1).join(", ")}, & ${names[names.length - 1]}`;
  return `${names.slice(0, 19).join(", ")}, . . . ${names[names.length - 1]}`;
}

function mlaAuthors(authors: string[]): string {
  const first = authors[0]!;
  const n = splitName(first);
  const lead = n ? `${n.family}, ${n.given.join(" ")}` : first.trim();
  if (authors.length === 1) return lead;
  if (authors.length === 2) return `${lead}, and ${authors[1]!.trim()}`;
  return `${lead}, et al`;
}

const end = (s: string) => (/[.?!]$/.test(s) ? s : `${s}.`);

/** Drop " | Site" or " - Site" suffixes that pages add to their titles. */
export function cleanTitle(title: string, siteName?: string): string {
  let t = title.replace(/\s+/g, " ").trim();
  if (siteName) {
    const esc = siteName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    t = t.replace(new RegExp(`\\s*[|\\-–—:·]\\s*${esc}\\s*$`, "i"), "").replace(new RegExp(`^${esc}\\s*[|\\-–—:·]\\s*`, "i"), "");
  }
  return t || title.trim();
}

function apaDate(d?: Ymd): string {
  if (!d) return "n.d.";
  if (!d.m) return `${d.y}`;
  return `${d.y}, ${MONTHS[d.m - 1]}${d.d ? ` ${d.d}` : ""}`;
}

function mlaDate(d: Ymd): string {
  if (!d.m) return `${d.y}`;
  return `${d.d ? `${d.d} ` : ""}${MLA_MONTHS[d.m - 1]} ${d.y}`;
}

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

export function formatCitation(meta: SourceMeta): Citation {
  const title = cleanTitle(meta.title, meta.siteName) || hostOf(meta.url);
  const site = meta.siteName?.trim() || hostOf(meta.url);
  const pub = parseDate(meta.published);
  const accessed = parseDate(meta.accessed);
  const authors = meta.authors.map((a) => a.trim()).filter(Boolean);
  // A site that is also the author is named once (APA 7, section 9.11).
  const siteIsAuthor = authors.length === 1 && authors[0]!.toLowerCase() === site.toLowerCase();

  // APA 7: Author. (Date). Title. Site. URL   (titles of web pages are italic; plain text here)
  let apa: string;
  if (authors.length) {
    apa = `${end(apaAuthors(authors))} (${apaDate(pub)}). ${end(title)}${siteIsAuthor ? "" : ` ${end(site)}`} ${meta.url}`;
  } else {
    apa = `${end(title)} (${apaDate(pub)}). ${end(site)} ${meta.url}`;
  }
  if (!pub && accessed) apa = apa.replace(` ${meta.url}`, ` Retrieved ${MONTHS[(accessed.m ?? 1) - 1]} ${accessed.d ?? 1}, ${accessed.y}, from ${meta.url}`);

  // MLA 9: Author. "Title." Site, Day Mon. Year, URL. Accessed Day Mon. Year.
  const url = meta.url.replace(/^https?:\/\//, "");
  const parts = [`"${end(title)}"`, siteIsAuthor ? null : `${site},`, pub ? `${mlaDate(pub)},` : null, `${url}.`].filter(Boolean).join(" ");
  let mla = authors.length && !siteIsAuthor ? `${end(mlaAuthors(authors))} ${parts}` : parts;
  mla = mla.replace(/,(\s+\S+\.)$/, ",$1");
  if (!pub && accessed) mla += ` Accessed ${mlaDate(accessed)}.`;

  return { apa, mla };
}

/** A sorted bibliography, one entry per line (APA and MLA both sort alphabetically). */
export function bibliography(citations: string[]): string {
  return [...new Set(citations)].sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" })).join("\n\n");
}
