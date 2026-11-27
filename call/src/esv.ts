// The model lists ESV references. This module fetches the passage text.
// A failed lookup leaves that reference as a reference. The API key is never logged.

export const ESV_COPYRIGHT =
  "Scripture quotations are from the ESV® Bible (The Holy Bible, English Standard Version®), copyright © 2001 by Crossway. Used by permission. All rights reserved.";

const ESV_TEXT_URL = "https://api.esv.org/v3/passage/text/";
const ESV_TIMEOUT_MS = 4_000;
const MAX_PASSAGES = 8;

/** Wraps a quotation so plan cleanup cannot rewrite the ESV wording. */
export const ESV_OPEN = "\u0001ESV\u0001";
export const ESV_CLOSE = "\u0001/ESV\u0001";

const BOOK_NAMES = [
  "Song of Solomon",
  "Song of Songs",
  "Thessalonians",
  "Lamentations",
  "Ecclesiastes",
  "Corinthians",
  "Philippians",
  "Deuteronomy",
  "Chronicles",
  "Colossians",
  "Revelation",
  "Habakkuk",
  "Zephaniah",
  "Zechariah",
  "Leviticus",
  "Ephesians",
  "Galatians",
  "Nehemiah",
  "Philemon",
  "Matthew",
  "Genesis",
  "Proverbs",
  "Obadiah",
  "Malachi",
  "Timothy",
  "Hebrews",
  "Jeremiah",
  "Ezekiel",
  "Numbers",
  "Exodus",
  "Isaiah",
  "Psalms",
  "Samuel",
  "Romans",
  "Daniel",
  "Hosea",
  "Judges",
  "Joshua",
  "Esther",
  "Haggai",
  "Micah",
  "Nahum",
  "James",
  "Peter",
  "Kings",
  "John",
  "Mark",
  "Luke",
  "Acts",
  "Joel",
  "Amos",
  "Jonah",
  "Psalm",
  "Titus",
  "Jude",
  "Ruth",
  "Ezra",
  "Job",
  "Thess",
  "Chron",
  "Philem",
  "Phlm",
  "Deut",
  "Exod",
  "Lev",
  "Num",
  "Josh",
  "Judg",
  "Neh",
  "Esth",
  "Prov",
  "Eccl",
  "Song",
  "Isa",
  "Jer",
  "Lam",
  "Ezek",
  "Dan",
  "Hos",
  "Obad",
  "Mic",
  "Nah",
  "Hab",
  "Zeph",
  "Hag",
  "Zech",
  "Mal",
  "Matt",
  "Cor",
  "Gal",
  "Eph",
  "Phil",
  "Col",
  "Tim",
  "Heb",
  "Jas",
  "Pet",
  "Rev",
  "Rom",
  "Gen",
  "Sam",
  "Kgs",
  "Chr",
  "Pss",
  "Ps",
  "Mt",
  "Mk",
  "Lk",
  "Jn",
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const BOOKS = [...new Set(BOOK_NAMES)].sort((a, b) => b.length - a.length || a.localeCompare(b));

const REFERENCE_RE = new RegExp(
  `(?:^|[^A-Za-z0-9])((?:[1-3]\\s+)?(?:${BOOKS.map(escapeRegExp).join("|")})\\.?\\s+\\d{1,3}(?::\\d{1,3})?(?:\\s*[-\\u2013\\u2014]\\s*\\d{1,3}(?::\\d{1,3})?)?)`,
  "gi",
);

export interface EsvPassage {
  canonical: string;
  text: string;
}

interface PassageCache {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
}

function passageCache(): PassageCache | null {
  const host = globalThis as { caches?: { default?: PassageCache } };
  return host.caches?.default ?? null;
}

function cleanRef(raw: string): string {
  return raw
    .replace(/\./g, "")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\s*-\s*/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/** Scripture references in first-seen order. The same reference is returned once. */
export function extractReferences(text: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const re = new RegExp(REFERENCE_RE.source, "gi");
  for (const match of text.matchAll(re)) {
    const ref = cleanRef(match[1] ?? "");
    const key = ref.toLowerCase();
    if (!ref || seen.has(key)) continue;
    seen.add(key);
    found.push(ref);
  }
  return found;
}

function headingName(line: string): string | null {
  const stripped = line
    .trim()
    .replace(/^#{1,6}\s+/, "")
    .replace(/^\*\*|\*\*$/g, "")
    .trim();
  const match = stripped.match(/^(Data|Relationship|Identify the need|Verses|Encouragement|Resourcing)\b/i);
  return match ? match[1]!.toLowerCase() : null;
}

function remainderAfterHeading(line: string): string {
  return line
    .trim()
    .replace(/^#{1,6}\s+/, "")
    .replace(/^\*\*|\*\*$/g, "")
    .replace(/^verses[.:]?/i, "")
    .trim();
}

interface VersesSpan {
  before: string;
  after: string;
  body: string;
}

function locateVerses(plan: string): VersesSpan | null {
  const text = plan.replace(/\r\n/g, "\n");
  const lines = text.split("\n");
  let cursor = 0;
  let start = -1;
  let end = text.length;
  const body: string[] = [];
  for (const line of lines) {
    const heading = headingName(line);
    if (start < 0 && heading === "verses") {
      start = cursor;
      const rest = remainderAfterHeading(line);
      if (rest) body.push(rest);
    } else if (start >= 0 && heading) {
      end = cursor;
      break;
    } else if (start >= 0) {
      body.push(line);
    }
    cursor += line.length + 1;
  }
  if (start < 0) return null;
  const endIndex = Math.min(end, text.length);
  return { before: text.slice(0, start), after: text.slice(endIndex), body: body.join("\n") };
}

function stitch(before: string, middle: string, after: string): string {
  const left = before.length === 0 || before.endsWith("\n") ? before : `${before}\n`;
  const core = middle.replace(/\s+$/, "");
  if (!after) return `${left}${core}`;
  return `${left}${core}\n\n${after.replace(/^\n+/, "")}`;
}

function parseEsv(data: unknown, fallbackRef: string): EsvPassage | null {
  if (!data || typeof data !== "object") return null;
  const passages = (data as { passages?: unknown }).passages;
  if (!Array.isArray(passages)) return null;
  const text = passages
    .filter((part): part is string => typeof part === "string")
    .join("\n")
    .replace(/\s+\(ESV\)\s*$/i, "")
    .trim();
  if (!text || /^error:/i.test(text)) return null;
  const canonicalRaw = (data as { canonical?: unknown }).canonical;
  const canonical = cleanRef(typeof canonicalRaw === "string" && canonicalRaw.trim() ? canonicalRaw : fallbackRef);
  return { canonical, text };
}

function passageUrl(reference: string): string {
  const url = new URL(ESV_TEXT_URL);
  url.searchParams.set("q", reference);
  url.searchParams.set("include-headings", "false");
  url.searchParams.set("include-footnotes", "false");
  url.searchParams.set("include-verse-numbers", "false");
  url.searchParams.set("include-short-copyright", "false");
  url.searchParams.set("include-passage-references", "false");
  return url.toString();
}

async function readCached(href: string): Promise<EsvPassage | null> {
  try {
    const cache = passageCache();
    if (!cache) return null;
    const hit = await cache.match(new Request(href, { method: "GET" }));
    if (!hit) return null;
    const data = (await hit.json()) as { canonical?: unknown; text?: unknown };
    if (typeof data.text !== "string" || !data.text.trim()) return null;
    const canonical = cleanRef(typeof data.canonical === "string" ? data.canonical : "");
    if (!canonical) return null;
    return { canonical, text: data.text.trim() };
  } catch {
    return null;
  }
}

async function writeCached(href: string, passage: EsvPassage): Promise<void> {
  try {
    const cache = passageCache();
    if (!cache) return;
    await cache.put(
      new Request(href, { method: "GET" }),
      new Response(JSON.stringify(passage), { headers: { "content-type": "application/json" } }),
    );
  } catch {
    // Caching is optional. A cache miss still sends the email.
  }
}

export async function fetchPassage(reference: string, apiKey: string, fetchImpl: typeof fetch): Promise<EsvPassage | null> {
  const href = passageUrl(reference);
  const cached = await readCached(href);
  if (cached?.text) return cached;
  let response: Response;
  try {
    response = await fetchImpl(href, {
      method: "GET",
      headers: {
        Authorization: `Token ${apiKey}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(ESV_TIMEOUT_MS),
    });
  } catch {
    return null;
  }
  if (!response.ok) return null;
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    return null;
  }
  const passage = parseEsv(data, reference);
  if (!passage) return null;
  await writeCached(href, passage);
  return passage;
}

function renderVerses(refs: string[], loaded: (EsvPassage | null)[]): { block: string; quoted: boolean } {
  const parts: string[] = ["Verses."];
  let quoted = false;
  for (let i = 0; i < refs.length; i++) {
    const passage = loaded[i];
    if (passage?.text) {
      parts.push(`${passage.canonical}\n${ESV_OPEN}${passage.text}${ESV_CLOSE}`);
      quoted = true;
    } else {
      parts.push(refs[i] ?? "");
    }
  }
  return { block: parts.join("\n\n"), quoted };
}

/**
 * Replaces the Verses section with the passage text for each reference.
 * Lookups run together. A timeout, HTTP error, or missing key leaves that line as a reference.
 */
export async function expandVerses(plan: string, apiKey: string | undefined, fetchImpl: typeof fetch = fetch): Promise<string> {
  try {
    const span = locateVerses(plan);
    if (!span) return plan;
    const refs = extractReferences(span.body);
    if (refs.length === 0) return plan;
    const key = apiKey?.trim() ?? "";
    const chosen = refs.slice(0, MAX_PASSAGES);
    const overflow = refs.slice(MAX_PASSAGES);
    const loaded: (EsvPassage | null)[] = key
      ? await Promise.all(chosen.map((ref) => fetchPassage(ref, key, fetchImpl)))
      : chosen.map(() => null);
    const rendered = renderVerses([...chosen, ...overflow], [...loaded, ...overflow.map(() => null)]);
    const stitched = stitch(span.before, rendered.block, span.after);
    if (!rendered.quoted || stitched.includes(ESV_COPYRIGHT)) return stitched;
    return `${stitched.replace(/\s+$/, "")}\n\n${ESV_COPYRIGHT}`;
  } catch {
    return plan;
  }
}
