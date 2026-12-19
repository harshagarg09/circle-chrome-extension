import type { SourceMeta } from "@circle/shared/cite";

/** Reads what a citation needs from the page: scholarly tags, Open Graph, JSON-LD, then the basics. */

const metaAll = (doc: Document, ...names: string[]) =>
  names.flatMap((n) =>
    [...doc.querySelectorAll<HTMLMetaElement>(`meta[name="${n}" i], meta[property="${n}" i]`)].map((m) => m.content.trim()).filter(Boolean),
  );
const meta = (doc: Document, ...names: string[]) => metaAll(doc, ...names)[0];

type Json = Record<string, unknown>;

/** Article-like objects from JSON-LD blocks (including @graph lists). */
function jsonLd(doc: Document): Json[] {
  const out: Json[] = [];
  for (const s of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const data = JSON.parse(s.textContent ?? "") as unknown;
      const list = (Array.isArray(data) ? data : [data]).flatMap((d: Json) => (Array.isArray(d?.["@graph"]) ? (d["@graph"] as Json[]) : [d]));
      for (const d of list) {
        const t = ([] as unknown[]).concat(d?.["@type"]).join(" ");
        if (/Article|Posting|Report|WebPage|ScholarlyArticle|Blog/i.test(t)) out.push(d);
      }
    } catch {
      // pages often ship broken JSON-LD
    }
  }
  return out;
}

const names = (v: unknown): string[] =>
  ([] as unknown[])
    .concat(v ?? [])
    .map((a) => (typeof a === "string" ? a : typeof (a as Json)?.name === "string" ? ((a as Json).name as string) : ""))
    .map((a) => a.trim())
    .filter((a) => a && !/^https?:/.test(a));

export function collectSourceMeta(doc: Document, now = new Date()): SourceMeta {
  const ld = jsonLd(doc);
  const ldFirst = (key: string) => ld.map((d) => d[key]).find((v) => v != null);

  const canonical = doc.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href;
  const here = doc.location?.href.replace(/#.*$/, "") ?? "";
  let url = here;
  try {
    if (canonical && new URL(canonical).hostname === new URL(here).hostname) url = canonical;
  } catch {
    // keep the page address
  }

  const title =
    meta(doc, "citation_title", "og:title", "twitter:title") ??
    (typeof ldFirst("headline") === "string" ? (ldFirst("headline") as string) : undefined) ??
    doc.title;

  let authors = metaAll(doc, "citation_author");
  if (!authors.length) authors = names(ldFirst("author"));
  if (!authors.length) authors = metaAll(doc, "author", "article:author", "dc.creator", "parsely-author").filter((a) => !/^https?:/.test(a));
  if (!authors.length) {
    const byline = doc.querySelector('[rel="author"], [itemprop="author"] [itemprop="name"], [itemprop="author"]')?.textContent?.trim();
    if (byline && byline.length < 80) authors = [byline];
  }
  // "Lena Ortiz and Sam Lee" in a single tag
  authors = authors.flatMap((a) => a.replace(/^by\s+/i, "").split(/\s*(?:;|\band\b|&)\s*/)).map((a) => a.trim()).filter(Boolean).slice(0, 25);

  const publisher = ldFirst("publisher") as Json | undefined;
  const siteName = meta(doc, "og:site_name", "application-name") ?? (typeof publisher?.name === "string" ? publisher.name : undefined);

  const rawDate =
    meta(doc, "citation_publication_date", "citation_date", "article:published_time", "dc.date", "date", "pubdate") ??
    (typeof ldFirst("datePublished") === "string" ? (ldFirst("datePublished") as string) : undefined) ??
    doc.querySelector("article time[datetime], time[datetime]")?.getAttribute("datetime") ??
    undefined;
  const published = rawDate?.replace(/\//g, "-");

  return { url, title: title.trim(), authors, siteName, published, accessed: now.toISOString().slice(0, 10) };
}
