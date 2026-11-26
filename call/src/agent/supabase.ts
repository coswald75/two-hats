// PostgREST reads. Live teaching search calls only allowlisted RPCs, never open
// table SELECTs. The Prep King library and semantic_search embed in the database.
// Sermon units use a Voyage voyage-3.5 query vector and match_sermon_units.
// bot_search_sermons is correct, but it often hits an 8s statement timeout, so it
// is not on the live path. guildhall_search_units is also usually too slow.
import type { Env } from "../env.ts";
import { aaDefaults, callerLine, normalizeAa, type AaSettings } from "../../../packages/shared/src/bot-settings.ts";
import { normalizePhone } from "../directory.ts";
import { spokenText, speakDate } from "./speak.ts";
import type { CallerRecord, CallRecordInput, PastoralData, PersonBrief, PrayerNeed, TeachingHit, TeachingSearchOpts } from "./types.ts";

export const DEFAULT_SERMON_RPC = "bot_search_sermons";
export const DEFAULT_BOOK_RPC = "book_semantic_search_text";
export const BOOK_AUTHORS = ["Watson", "Gouge", "Baxter"] as const;
export const ALLOWED_TEACHING_RPCS = [
  "search_library_text",
  "semantic_search",
  "bot_search_sermons",
  "book_semantic_search_text",
  "guildhall_search_units",
  "match_sermon_units",
] as const;
// Public voices we may name from sermon-unit RPCs. Hold rows from Fidelis ingest
// must not be spoken; those preachers are not on this list.
export const PUBLIC_TEACHING_PREACHERS = [
  "chris oswald",
  "john piper",
  "john macarthur",
  "tim keller",
  "voddie baucham",
  "r.c. sproul",
  "r c sproul",
  "d.a. carson",
  "d. a. carson",
  "kevin deyoung",
  "martyn lloyd-jones",
  "lloyd-jones",
  "s. lewis johnson",
  "sinclair ferguson",
  "james montgomery boice",
  "haddon robinson",
  "john stott",
  "charles spurgeon",
  "charles haddon spurgeon",
  "spurgeon",
  "g. campbell morgan",
  "thomas watson",
  "a.w. pink",
  "a. w. pink",
  "j.c. ryle",
  "richard baxter",
  "william gouge",
  "matthew henry",
  "john calvin",
];

const VOYAGE_URL = "https://api.voyageai.com/v1/embeddings";

export class DataError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** A missing table or a dead connection. An empty 200 is real data, not this. */
export function sourceAbsent(error: unknown): boolean {
  return error instanceof DataError && (error.status === 0 || error.status === 404);
}

function origin(url: string | undefined): string {
  return (url ?? "").trim().replace(/\/+$/, "");
}

function headers(key: string, profile: "twohats" | "public"): Record<string, string> {
  const result: Record<string, string> = {
    apikey: key,
    authorization: `Bearer ${key}`,
    accept: "application/json",
    "content-type": "application/json",
  };
  if (profile === "twohats") {
    result["accept-profile"] = "twohats";
    result["content-profile"] = "twohats";
  }
  return result;
}

export function sermonRpcName(env: Pick<Env, "SERMON_SEARCH_RPC">): string {
  const name = env.SERMON_SEARCH_RPC?.trim();
  return name && /^[a-z_][a-z0-9_]*$/i.test(name) ? name : DEFAULT_SERMON_RPC;
}

export function bookRpcName(env: Pick<Env, "BOOK_SEARCH_RPC">): string {
  const name = env.BOOK_SEARCH_RPC?.trim();
  return name && /^[a-z_][a-z0-9_]*$/i.test(name) ? name : DEFAULT_BOOK_RPC;
}

export function voyageRequest(apiKey: string, query: string): { url: string; init: RequestInit } {
  return {
    url: VOYAGE_URL,
    init: {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ input: [query], model: "voyage-3.5", output_dimension: 1024, input_type: "query" }),
    },
  };
}

export function sermonSearchRequest(env: Pick<Env, "SUPABASE_URL" | "SUPABASE_AGENT_KEY" | "SERMON_SEARCH_RPC">, query: string, embedding: number[]): { url: string; init: RequestInit } {
  return {
    url: `${origin(env.SUPABASE_URL)}/rest/v1/rpc/${sermonRpcName(env)}`,
    init: {
      method: "POST",
      headers: headers(env.SUPABASE_AGENT_KEY ?? "", "public"),
      body: JSON.stringify({
        p_query_embedding: `[${embedding.join(",")}]`,
        p_query_text: query,
        p_match_count: 3,
      }),
    },
  };
}

export function bookSearchRequest(env: Pick<Env, "SUPABASE_URL" | "SUPABASE_AGENT_KEY" | "BOOK_SEARCH_RPC">, query: string, author: string): { url: string; init: RequestInit } {
  return {
    url: `${origin(env.SUPABASE_URL)}/rest/v1/rpc/${bookRpcName(env)}`,
    init: {
      method: "POST",
      headers: headers(env.SUPABASE_AGENT_KEY ?? "", "public"),
      body: JSON.stringify({ query_text: query, match_count: author ? 1 : 2, work_filter: null, author_filter: author || null }),
    },
  };
}

export function vectorString(embedding: number[]): string {
  return `[${embedding.join(",")}]`;
}

export function isAllowedTeachingRpc(url: string): boolean {
  try {
    const name = new URL(url).pathname.split("/rpc/")[1] ?? "";
    return (ALLOWED_TEACHING_RPCS as readonly string[]).includes(name);
  } catch {
    return false;
  }
}

function rpcRequest(env: Pick<Env, "SUPABASE_URL" | "SUPABASE_AGENT_KEY">, name: (typeof ALLOWED_TEACHING_RPCS)[number], body: Record<string, unknown>): { url: string; init: RequestInit } {
  return {
    url: `${origin(env.SUPABASE_URL)}/rest/v1/rpc/${name}`,
    init: { method: "POST", headers: headers(env.SUPABASE_AGENT_KEY ?? "", "public"), body: JSON.stringify(body) },
  };
}

export function libraryTextRequest(env: Pick<Env, "SUPABASE_URL" | "SUPABASE_AGENT_KEY">, query: string, limit = SEARCH_MAX_HITS): { url: string; init: RequestInit } {
  return rpcRequest(env, "search_library_text", { p_query: query, p_limit: searchLimit(limit, SEARCH_MAX_HITS) });
}

export function librarySemanticRequest(env: Pick<Env, "SUPABASE_URL" | "SUPABASE_AGENT_KEY">, query: string, limit = SEARCH_MAX_HITS): { url: string; init: RequestInit } {
  return rpcRequest(env, "semantic_search", { p_query: query, p_source: "library", p_limit: searchLimit(limit, SEARCH_MAX_HITS) });
}

export function matchSermonUnitsRequest(env: Pick<Env, "SUPABASE_URL" | "SUPABASE_AGENT_KEY">, embedding: number[], limit = SEARCH_MAX_HITS): { url: string; init: RequestInit } {
  return rpcRequest(env, "match_sermon_units", { query_embedding: vectorString(embedding), match_threshold: 0.3, match_count: searchLimit(limit, SEARCH_MAX_HITS) });
}

export function ftsQuery(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 120);
}

export function unitSearchRequest(
  env: Pick<Env, "SUPABASE_URL" | "SUPABASE_AGENT_KEY">,
  query: string,
  churchId: string,
  mode: "wfts" | "fts" = "wfts",
): { url: string; init: RequestInit } {
  const q = encodeURIComponent(ftsQuery(query));
  const search = mode === "wfts" ? `content_tsv=wfts.${q}` : `content_tsv=fts.${q}`;
  const path = `/rest/v1/units?select=id,summary,key_claim,content,doctrinal_loci,sermons!inner(title,slug,church_id)&${search}&sermons.church_id=eq.${encodeURIComponent(churchId)}&limit=3`;
  return { url: `${origin(env.SUPABASE_URL)}${path}`, init: { method: "GET", headers: headers(env.SUPABASE_AGENT_KEY ?? "", "public") } };
}

export function bookUnitSearchRequest(
  env: Pick<Env, "SUPABASE_URL" | "SUPABASE_AGENT_KEY">,
  query: string,
  mode: "wfts" | "fts" = "wfts",
): { url: string; init: RequestInit } {
  const q = encodeURIComponent(ftsQuery(query));
  const search = mode === "wfts" ? `content_tsv=wfts.${q}` : `content_tsv=fts.${q}`;
  const path = `/rest/v1/book_units?select=id,summary,key_claim,content,doctrinal_loci,book_works(title,author)&${search}&limit=3`;
  return { url: `${origin(env.SUPABASE_URL)}${path}`, init: { method: "GET", headers: headers(env.SUPABASE_AGENT_KEY ?? "", "public") } };
}

export const SEARCH_TIMEOUT_MS = 2_500;
export const PROVIDENCE_CHURCH_SLUG = "providence-community-church";
export const SEARCH_MAX_HITS = 3;
export const SEARCH_EXCERPT = 160;
/** Candidate pool for a ranked source report, after deduping the three RPCs. */
export const SEARCH_CANDIDATE_LIMIT = 20;
export const SEARCH_CANDIDATE_PER_RPC = 8;
export const SEARCH_REPORT_EXCERPT = 500;
/** Parsers keep this much text; trimHits then clips to the caller's excerpt length. */
export const SEARCH_STORE_EXCERPT = 800;

export function searchLimit(value: number | undefined, fallback: number): number {
  const n = Math.trunc(value ?? fallback);
  return Math.min(Math.max(Number.isFinite(n) ? n : fallback, 1), SEARCH_CANDIDATE_LIMIT);
}

const embeddingCache = new Map<string, number[]>();
const MAX_EMBED_CACHE = 80;

export function cacheKeyForQuery(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 200);
}

export function cachedEmbedding(query: string): number[] | null {
  return embeddingCache.get(cacheKeyForQuery(query)) ?? null;
}

export function rememberEmbedding(query: string, embedding: number[]): void {
  const key = cacheKeyForQuery(query);
  if (!key || !embedding.length) return;
  if (embeddingCache.size >= MAX_EMBED_CACHE) {
    const first = embeddingCache.keys().next().value;
    if (first) embeddingCache.delete(first);
  }
  embeddingCache.set(key, embedding);
}

export function clearEmbeddingCache(): void {
  embeddingCache.clear();
}

export function clip(text: string, max = SEARCH_EXCERPT): string {
  const clean = spokenText(text).replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(0, max - 3))}...`;
}

/** Kebab-case slugs such as "the-offer" become readable titles. Mixed or already titled names are left alone. */
export function readableTeachingTitle(title: string): string {
  const trimmed = title.replace(/\s+/g, " ").trim();
  if (!trimmed) return trimmed;
  if (/^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(trimmed)) {
    return trimmed.split("-").map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
  }
  return trimmed;
}

export function trimHits(hits: TeachingHit[], limit = SEARCH_MAX_HITS, excerpt = SEARCH_EXCERPT): TeachingHit[] {
  const seen = new Set<string>();
  const out: TeachingHit[] = [];
  const keep = searchLimit(limit, SEARCH_MAX_HITS);
  const excerptLen = Math.min(Math.max(Math.trunc(excerpt || SEARCH_EXCERPT), 40), SEARCH_STORE_EXCERPT);
  for (const hit of hits) {
    const title = readableTeachingTitle(hit.title);
    const clipped = clip(hit.excerpt, excerptLen);
    const key = `${hit.kind}:${title}:${clipped}`.toLowerCase();
    if (seen.has(key) || !clipped) continue;
    seen.add(key);
    out.push({ ...hit, title, excerpt: clipped });
    if (out.length >= keep) break;
  }
  return out;
}

export function parseSermonRows(data: unknown): TeachingHit[] {
  if (!Array.isArray(data)) return [];
  const hits: TeachingHit[] = [];
  for (const row of data) {
    if (!row || typeof row !== "object") continue;
    const record = row as { title?: unknown; author?: unknown; ref_date?: unknown; snippet?: unknown; source_kind?: unknown };
    const title = typeof record.title === "string" ? record.title.trim() : "";
    if (!title) continue;
    hits.push({
      kind: "sermon",
      title,
      author: typeof record.author === "string" ? record.author : null,
      date: typeof record.ref_date === "string" ? record.ref_date : null,
      excerpt: clip(typeof record.snippet === "string" ? record.snippet : "", SEARCH_STORE_EXCERPT),
    });
  }
  return hits;
}

export function parseBookRows(data: unknown): TeachingHit[] {
  if (!Array.isArray(data)) return [];
  const hits: TeachingHit[] = [];
  for (const row of data) {
    if (!row || typeof row !== "object") continue;
    const record = row as { author?: unknown; work_title?: unknown; content?: unknown };
    const title = typeof record.work_title === "string" ? record.work_title.trim() : "";
    if (!title) continue;
    hits.push({
      kind: "book",
      title,
      author: typeof record.author === "string" ? record.author : null,
      date: null,
      excerpt: clip(typeof record.content === "string" ? record.content : "", SEARCH_STORE_EXCERPT),
    });
  }
  return hits;
}

function excerptFromUnit(row: { summary?: unknown; key_claim?: unknown; content?: unknown }): string {
  for (const value of [row.summary, row.key_claim, row.content]) {
    if (typeof value === "string" && value.trim()) return clip(value, SEARCH_STORE_EXCERPT);
  }
  return "";
}

export function parseUnitRows(data: unknown): TeachingHit[] {
  if (!Array.isArray(data)) return [];
  const hits: TeachingHit[] = [];
  for (const row of data) {
    if (!row || typeof row !== "object") continue;
    const record = row as { summary?: unknown; key_claim?: unknown; content?: unknown; sermons?: { title?: unknown; slug?: unknown } | { title?: unknown; slug?: unknown }[] };
    const sermon = Array.isArray(record.sermons) ? record.sermons[0] : record.sermons;
    const title = typeof sermon?.title === "string" ? sermon.title.trim() : "";
    const excerpt = excerptFromUnit(record);
    if (!title || !excerpt) continue;
    hits.push({ kind: "sermon", title, author: null, date: null, excerpt });
  }
  return hits;
}

export function parseBookUnitRows(data: unknown): TeachingHit[] {
  if (!Array.isArray(data)) return [];
  const hits: TeachingHit[] = [];
  for (const row of data) {
    if (!row || typeof row !== "object") continue;
    const record = row as { summary?: unknown; key_claim?: unknown; content?: unknown; book_works?: { title?: unknown; author?: unknown } | { title?: unknown; author?: unknown }[] };
    const work = Array.isArray(record.book_works) ? record.book_works[0] : record.book_works;
    const title = typeof work?.title === "string" ? work.title.trim() : "";
    const excerpt = excerptFromUnit(record);
    if (!title || !excerpt) continue;
    hits.push({
      kind: "book",
      title,
      author: typeof work?.author === "string" ? work.author : null,
      date: null,
      excerpt,
    });
  }
  return hits;
}

function firstString(record: Record<string, unknown>, names: string[]): string {
  for (const name of names) {
    const value = record[name];
    if (typeof value === "string" && value.trim()) return value.replace(/\s+/g, " ").trim();
  }
  return "";
}

export function isHoldRow(row: Record<string, unknown>): boolean {
  return row.publish_hold === true || row.is_hold === true;
}

export function isPublicTeachingPreacher(name: string | null): boolean {
  if (!name) return false;
  const lowered = name.toLowerCase().replace(/\s+/g, " ").trim();
  return PUBLIC_TEACHING_PREACHERS.some((allowed) => lowered === allowed || lowered.includes(allowed) || allowed.includes(lowered));
}

export function parseLibraryRows(data: unknown): TeachingHit[] {
  if (!Array.isArray(data)) return [];
  const hits: TeachingHit[] = [];
  for (const row of data) {
    if (!row || typeof row !== "object") continue;
    const record = row as Record<string, unknown>;
    if (isHoldRow(record)) continue;
    const work = firstString(record, ["work", "source"]);
    const subject = firstString(record, ["subject", "sermon_title", "title"]);
    const title = subject || work;
    const author = firstString(record, ["author", "attribution", "preacher"]) || work || null;
    const excerpt = firstString(record, ["snippet", "content", "excerpt"]);
    if (!title || !excerpt) continue;
    hits.push({ kind: "book", title, author, date: null, excerpt: clip(excerpt, SEARCH_STORE_EXCERPT) });
  }
  return hits;
}

export function parseMatchSermonRows(data: unknown): TeachingHit[] {
  if (!Array.isArray(data)) return [];
  const hits: TeachingHit[] = [];
  for (const row of data) {
    if (!row || typeof row !== "object") continue;
    const record = row as Record<string, unknown>;
    if (isHoldRow(record)) continue;
    const title = firstString(record, ["sermon_title", "title"]);
    const author = firstString(record, ["preacher_name", "preacher", "author"]);
    if (!title || !isPublicTeachingPreacher(author)) continue;
    const excerpt = firstString(record, ["summary", "key_claim", "excerpt", "content", "snippet"]);
    if (!excerpt) continue;
    hits.push({ kind: "sermon", title, author, date: typeof record.sermon_date === "string" ? record.sermon_date : typeof record.ref_date === "string" ? record.ref_date : null, excerpt: clip(excerpt, SEARCH_STORE_EXCERPT) });
  }
  return hits;
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export class SupabasePastoralData implements PastoralData {
  env: Env;
  fetchImpl: typeof fetch;
  churchId: string | null;

  constructor(env: Env, fetchImpl: typeof fetch, churchId: string | null = null) {
    this.env = env;
    // Called as a free function: a Workers fetch called as this.fetchImpl() throws Illegal invocation.
    this.fetchImpl = (input: RequestInfo | URL, init?: RequestInit) => fetchImpl(input, init);
    this.churchId = churchId ?? env.AGENT_CHURCH_ID?.trim() ?? null;
  }

  configured(): boolean {
    return Boolean(origin(this.env.SUPABASE_URL) && this.env.SUPABASE_AGENT_KEY);
  }

  private async request(profile: "twohats" | "public", path: string, init: RequestInit = {}): Promise<unknown> {
    if (!this.configured()) throw new DataError(0, "supabase_not_configured");
    const url = `${origin(this.env.SUPABASE_URL)}${path}`;
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        ...init,
        headers: { ...headers(this.env.SUPABASE_AGENT_KEY ?? "", profile), ...(init.headers as Record<string, string> | undefined) },
        signal: init.signal ?? AbortSignal.timeout(8_000),
      });
    } catch {
      throw new DataError(0, "supabase_unreachable");
    }
    if (!response.ok) throw new DataError(response.status, `supabase_http_${response.status}`);
    return readJson(response);
  }

  async findCaller(phone: string): Promise<CallerRecord | null> {
    const normalized = normalizePhone(phone);
    if (!normalized) return null;
    const rows = (await this.request(
      "twohats",
      `/rest/v1/agent_callers?phone=eq.${encodeURIComponent(normalized)}&select=church_id,person_id,email,pin_hash,sms_welcome_sent_at&limit=1`,
    )) as { church_id?: string; person_id?: string | null; email?: string | null; pin_hash?: string | null; sms_welcome_sent_at?: string | null }[] | null;
    const row = rows?.[0];
    if (!row?.church_id) return null;
    let name = "";
    let firstName = "";
    const [personRow, churchName, settings] = await Promise.all([
      row.person_id
        ? this.request("twohats", `/rest/v1/people?id=eq.${encodeURIComponent(row.person_id)}&select=first_name,last_name&limit=1`).then(
            (people) => (people as { first_name?: string | null; last_name?: string | null }[] | null)?.[0] ?? null,
          )
        : Promise.resolve(null),
      this.churchName(row.church_id),
      this.aaSettings(row.church_id),
    ]);
    firstName = personRow?.first_name?.trim() || "";
    name = `${firstName} ${personRow?.last_name?.trim() || ""}`.trim();
    return {
      known: true,
      personId: row.person_id ?? null,
      churchId: row.church_id,
      churchName,
      name,
      firstName: firstName || "pastor",
      email: row.email?.trim() || null,
      pinHash: row.pin_hash?.trim() || null,
      upcoming: null,
      smsWelcomeSentAt: row.sms_welcome_sent_at?.trim() || null,
      line: callerLine(settings, row.person_id ?? null),
    };
  }

  /** The church's AA Bot settings. Any failure means the defaults, so the line keeps working. */
  async aaSettings(churchId: string): Promise<AaSettings> {
    try {
      const rows = (await this.request("twohats", `/rest/v1/bot_settings?church_id=eq.${encodeURIComponent(churchId)}&bot=eq.aa&select=settings&limit=1`)) as { settings?: unknown }[] | null;
      return normalizeAa(rows?.[0]?.settings);
    } catch {
      return aaDefaults();
    }
  }

  async hasPeople(churchId: string | null): Promise<boolean> {
    if (!churchId) return false;
    const rows = (await this.request("twohats", `/rest/v1/people?church_id=eq.${encodeURIComponent(churchId)}&select=id&limit=1`)) as unknown[] | null;
    return Array.isArray(rows) && rows.length > 0;
  }

  async lookupPerson(name: string, churchId: string | null): Promise<PersonBrief | null> {
    const filter = nameFilter(name);
    if (!filter || !churchId) return null;
    const rows = (await this.request(
      "twohats",
      `/rest/v1/people?church_id=eq.${encodeURIComponent(churchId)}&${filter}&select=id,first_name,last_name,birthday,last_contact,next_follow_up,prayer_need,household_id,relationship_note,phone,email,address&order=last_name,first_name&limit=6`,
    )) as PersonRow[] | null;
    const list = (rows ?? []).filter((item) => item?.id);
    if (!list.length) return null;
    const fullName = (item: PersonRow) => `${item.first_name ?? ""} ${item.last_name ?? ""}`.trim();
    const asked = name.trim().toLowerCase().replace(/\s+/g, " ");
    const exact = list.filter((item) => fullName(item).toLowerCase() === asked);
    const row = exact.length === 1 ? exact[0]! : list[0]!;
    if (list.length > 1 && exact.length !== 1) {
      return { name: fullName(row) || "a brother", alsoMatches: list.map(fullName).filter(Boolean), role: null, teams: [], family: null, birthday: null, anniversary: null, kids: null, lastContact: null, nextFollowUp: null, prayerNeed: null };
    }
    const [household, role, teams] = await Promise.all([
      row.household_id ? this.household(row.household_id!) : Promise.resolve(null),
      this.role(row.id!),
      this.teams(row.id!),
    ]);
    const full = `${row.first_name ?? ""} ${row.last_name ?? ""}`.trim();
    return {
      name: full || "a brother",
      role,
      teams,
      family: [household?.notes?.trim(), row.relationship_note?.trim()].filter(Boolean).join(" ") || null,
      birthday: speakDate(row.birthday),
      anniversary: speakDate(household?.anniversary),
      kids: household?.kids ?? null,
      lastContact: speakDate(row.last_contact),
      nextFollowUp: speakDate(row.next_follow_up),
      prayerNeed: row.prayer_need?.trim() || null,
      phone: row.phone?.trim() || null,
      email: row.email?.trim() || null,
      address: row.address?.trim() || household?.address?.trim() || null,
      homePhone: household?.phone?.trim() || null,
    };
  }

  async prayerNeeds(churchId: string | null): Promise<PrayerNeed[]> {
    if (!churchId) return [];
    const rows = (await this.request(
      "twohats",
      `/rest/v1/people?church_id=eq.${encodeURIComponent(churchId)}&prayer_need=not.is.null&select=first_name,last_name,prayer_need&limit=8`,
    )) as { first_name?: string | null; last_name?: string | null; prayer_need?: string | null }[] | null;
    return (rows ?? [])
      .filter((row) => row.prayer_need?.trim())
      .map((row) => ({ name: `${row.first_name ?? ""} ${row.last_name ?? ""}`.trim() || "A brother", need: row.prayer_need!.trim() }));
  }

  async searchTeaching(query: string, opts?: TeachingSearchOpts): Promise<TeachingHit[]> {
    const text = query.trim().slice(0, 500);
    if (!text) return [];
    const limit = searchLimit(opts?.limit, SEARCH_MAX_HITS);
    const perRpc = limit > SEARCH_MAX_HITS ? SEARCH_CANDIDATE_PER_RPC : SEARCH_MAX_HITS;
    const excerpt = opts?.excerpt ?? SEARCH_EXCERPT;
    // Library RPCs embed in the database and usually return in well under 2.5s.
    // Sermon units need a Voyage query vector, then match_sermon_units (~1s).
    const [library, semantic, sermons] = await Promise.all([
      settleHits(this.libraryText(text, perRpc), SEARCH_TIMEOUT_MS),
      settleHits(this.librarySemantic(text, perRpc), SEARCH_TIMEOUT_MS),
      settleHits(this.matchSermonUnits(text, perRpc), SEARCH_TIMEOUT_MS),
    ]);
    return trimHits([...sermons, ...library, ...semantic], limit, excerpt);
  }

  private async libraryText(query: string, limit = SEARCH_MAX_HITS): Promise<TeachingHit[]> {
    return parseLibraryRows(await this.fetchRpc(libraryTextRequest(this.env, query, limit)));
  }

  private async librarySemantic(query: string, limit = SEARCH_MAX_HITS): Promise<TeachingHit[]> {
    return parseLibraryRows(await this.fetchRpc(librarySemanticRequest(this.env, query, limit)));
  }

  private async matchSermonUnits(query: string, limit = SEARCH_MAX_HITS): Promise<TeachingHit[]> {
    const embedding = await this.embedQuery(query);
    if (!embedding.length) return [];
    return parseMatchSermonRows(await this.fetchRpc(matchSermonUnitsRequest(this.env, embedding, limit)));
  }

  private async embedQuery(query: string): Promise<number[]> {
    const key = this.env.VOYAGE_API_KEY?.trim();
    if (!key) return [];
    const cached = cachedEmbedding(query);
    if (cached) return cached;
    const voyage = voyageRequest(key, query);
    let embedded: Response;
    try {
      embedded = await this.fetchImpl(voyage.url, { ...voyage.init, signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS) });
    } catch {
      return [];
    }
    if (!embedded.ok) return [];
    const body = (await readJson(embedded)) as { data?: { embedding?: number[] }[] } | null;
    const embedding = body?.data?.[0]?.embedding ?? [];
    if (embedding.length) rememberEmbedding(query, embedding);
    return embedding;
  }

  async recordCall(record: CallRecordInput): Promise<void> {
    const churchId = record.churchId || this.churchId;
    if (!churchId) return;
    await this.request("twohats", "/rest/v1/call_logs", {
      method: "POST",
      headers: { prefer: "return=minimal" },
      body: JSON.stringify({
        church_id: churchId,
        person_id: record.personId,
        from_phone: record.phone,
        channel: "call_it_in",
        summary: record.summary.slice(0, 500),
        status: "draft",
        shared_with_leaders: false,
      }),
    });
  }

  private async churchName(id: string): Promise<string> {
    try {
      const rows = (await this.request("twohats", `/rest/v1/churches?id=eq.${encodeURIComponent(id)}&select=name&limit=1`)) as { name?: string }[] | null;
      return rows?.[0]?.name?.trim() || "Providence Community Church";
    } catch {
      return "Providence Community Church";
    }
  }

  private async household(id: string): Promise<HouseholdRow | null> {
    const rows = (await this.request(
      "twohats",
      `/rest/v1/households?id=eq.${encodeURIComponent(id)}&select=anniversary,kids,notes,address,phone&limit=1`,
    )) as HouseholdRow[] | null;
    return rows?.[0] ?? null;
  }

  private async role(personId: string): Promise<string | null> {
    const rows = (await this.request("twohats", `/rest/v1/memberships?person_id=eq.${encodeURIComponent(personId)}&select=role&limit=1`)) as
      | { role?: string }[]
      | null;
    return rows?.[0]?.role ?? null;
  }

  private async teams(personId: string): Promise<string[]> {
    const links = (await this.request("twohats", `/rest/v1/team_members?person_id=eq.${encodeURIComponent(personId)}&select=team_id`)) as
      | { team_id?: string }[]
      | null;
    const ids = (links ?? []).map((link) => link.team_id).filter((id): id is string => Boolean(id));
    if (!ids.length) return [];
    const list = ids.map((id) => encodeURIComponent(id)).join(",");
    const teams = (await this.request("twohats", `/rest/v1/teams?id=in.(${list})&select=name`)) as { name?: string }[] | null;
    return (teams ?? []).map((team) => team.name).filter((name): name is string => Boolean(name));
  }

  private async sermons(query: string): Promise<TeachingHit[]> {
    const key = this.env.VOYAGE_API_KEY?.trim();
    if (!key) return [];
    let embedding = cachedEmbedding(query);
    if (!embedding) {
      const voyage = voyageRequest(key, query);
      let embedded: Response;
      try {
        embedded = await this.fetchImpl(voyage.url, { ...voyage.init, signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS) });
      } catch {
        throw new DataError(0, "voyage_unreachable");
      }
      if (!embedded.ok) throw new DataError(embedded.status, `voyage_http_${embedded.status}`);
      const body = (await readJson(embedded)) as { data?: { embedding?: number[] }[] } | null;
      embedding = body?.data?.[0]?.embedding ?? [];
      if (!embedding.length) throw new DataError(0, "voyage_empty");
      rememberEmbedding(query, embedding);
    }
    const request = sermonSearchRequest(this.env, query, embedding);
    const rows = await this.fetchRpc(request);
    return parseSermonRows(rows);
  }

  private async books(query: string): Promise<TeachingHit[]> {
    // One book RPC for all three authors, instead of three embeddings that can each sit until timeout.
    const request = bookSearchRequest(this.env, query, "");
    return parseBookRows(await this.fetchRpc(request));
  }

  private async fetchRpc(request: { url: string; init: RequestInit }): Promise<unknown> {
    if (!isAllowedTeachingRpc(request.url)) throw new DataError(0, "rpc_not_allowlisted");
    let response: Response;
    try {
      response = await this.fetchImpl(request.url, { ...request.init, signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS) });
    } catch {
      throw new DataError(0, "supabase_unreachable");
    }
    if (!response.ok) throw new DataError(response.status, `supabase_http_${response.status}`);
    return readJson(response);
  }
}

async function settleHits(work: Promise<TeachingHit[]>, ms: number): Promise<TeachingHit[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work.catch(() => [] as TeachingHit[]),
      new Promise<TeachingHit[]>((resolve) => {
        timer = setTimeout(() => resolve([]), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

interface HouseholdRow {
  anniversary?: string | null;
  kids?: string | null;
  notes?: string | null;
  address?: string | null;
  phone?: string | null;
}

interface PersonRow {
  id?: string;
  first_name?: string | null;
  last_name?: string | null;
  birthday?: string | null;
  last_contact?: string | null;
  next_follow_up?: string | null;
  prayer_need?: string | null;
  household_id?: string | null;
  relationship_note?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
}

function nameFilter(name: string): string | null {
  const words = name
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(/[^A-Za-z'-]/g, ""))
    .filter((word) => word.length >= 2)
    .slice(0, 2);
  if (!words.length) return null;
  const like = (column: string, word: string) => `${column}.ilike.*${encodeURIComponent(word)}*`;
  if (words.length === 1) return `or=(${like("first_name", words[0]!)},${like("last_name", words[0]!)})`;
  return `and=(${like("first_name", words[0]!)},${like("last_name", words[1]!)})`;
}
