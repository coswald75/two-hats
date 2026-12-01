// Pure helpers for the episode builder. No I/O, so the page and the tests share one copy.
// Names of men are filled in by the server from this church's roster. The browser only sends ids.

export interface RosterMan { id: string; name: string }

export interface PlanPiece {
  key: string;
  source: "library" | "sermon" | "text" | "series";
  title: string;
  detail: string;
  audio: string | null;
  blurb: string;
  audience: "team" | "men";
  men: string[];
  weeks: string[];
  once: string;
}

export interface EpisodePlan {
  intro: string;
  outro: string;
  another: string;
  script: string;
  includeScript: boolean;
  audience: "team" | "men";
  men: string[];
  weeks: string[];
  once: string;
  pieces: PlanPiece[];
}

export interface VoicePieceInput {
  title?: string;
  kind?: string;
  person_ids?: string[];
  weeks?: string[];
  once?: string;
}

export interface VoiceNoteInput {
  for?: { kind?: string; person_ids?: string[] };
  targets?: { weeks?: string[]; once?: string };
  pieces?: VoicePieceInput[];
}

export interface StoredPiece {
  title: string;
  audience: string;
  targets: string;
}

export type VoiceNote =
  | { ok: true; forLabel: string; targetsLabel: string; pieces: StoredPiece[] }
  | { ok: false; error: string };

const TEXT_MAX = 4_000;
const PIECE_MAX = 24;

export function mondayOf(day: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T12:00:00Z`))) return day;
  const dow = (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function isMonday(day: string): boolean {
  return mondayOf(day) === day && /^\d{4}-\d{2}-\d{2}$/.test(day);
}

/**
 * Which Monday the plan opens on. An explicit Monday is kept (including an empty week the pastor
 * paged to). The first visit, with no Monday, lands on the first week that has a premade episode
 * when today is still before that week, and on the last such week when today is past the series.
 */
export function openingMonday(from: string | null, today: string, firstEpisode: string, lastEpisode: string): string {
  if (from && isMonday(from)) return from;
  if (from) return mondayOf(today);
  const todayWeek = mondayOf(today);
  const first = mondayOf(firstEpisode);
  const last = mondayOf(lastEpisode);
  if (todayWeek < first) return first;
  if (todayWeek > last) return last;
  return todayWeek;
}

export function weekChoices(anchor: string, count = 6): string[] {
  const start = isMonday(anchor) ? anchor : mondayOf(anchor);
  return Array.from({ length: count }, (_, i) => addDays(start, i * 7));
}

export function weekLabel(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export function cleanWeeks(weeks: string[] | undefined, max = 8): string[] {
  const out: string[] = [];
  for (const week of weeks ?? []) {
    if (typeof week !== "string" || !isMonday(week) || out.includes(week)) continue;
    out.push(week);
    if (out.length >= max) break;
  }
  return out.sort();
}

export function cleanOnce(once: string | undefined): string {
  return (once ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
}

export function audienceLabel(kind: string | undefined, ids: string[] | undefined, roster: RosterMan[]): { ok: true; label: string } | { ok: false; error: string } {
  if (kind !== "men") return { ok: true, label: "The whole team" };
  const wanted = [...new Set((ids ?? []).filter((id) => typeof id === "string"))];
  if (!wanted.length) return { ok: false, error: "Pick at least one man, or choose the whole team." };
  const names: string[] = [];
  for (const id of wanted) {
    const man = roster.find((m) => m.id === id);
    if (!man) return { ok: false, error: "Pick men from this church." };
    names.push(man.name);
  }
  return { ok: true, label: names.join(", ") };
}

export function targetsLabel(weeks: string[] | undefined, once: string | undefined): string {
  const cleaned = cleanWeeks(weeks);
  const title = cleanOnce(once);
  const parts = cleaned.map((week) => `Week of ${weekLabel(week)}`);
  if (title) parts.push(`One-off: ${title}`);
  return parts.join(", ") || "No week chosen";
}

export function describeVoiceNote(input: VoiceNoteInput | undefined, roster: RosterMan[]): VoiceNote | null {
  if (!input || (!input.for && !input.targets && !input.pieces?.length)) return null;
  const audience = audienceLabel(input.for?.kind, input.for?.person_ids, roster);
  if (!audience.ok) return audience;
  const pieces: StoredPiece[] = [];
  for (const piece of (input.pieces ?? []).slice(0, PIECE_MAX)) {
    const title = (piece.title ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
    if (!title) continue;
    const who = audienceLabel(piece.kind, piece.person_ids, roster);
    if (!who.ok) return who;
    pieces.push({ title, audience: who.label, targets: targetsLabel(piece.weeks, piece.once) });
  }
  return { ok: true, forLabel: audience.label, targetsLabel: targetsLabel(input.targets?.weeks, input.targets?.once), pieces };
}

/** A voicing the list read has not caught up to yet still belongs at the top of recent drafts. */
export function withNewDraft<T extends { id: string }>(drafts: T[], draft: T | null | undefined, limit = 10): T[] {
  if (!draft || drafts.some((item) => item.id === draft.id)) return drafts;
  return [draft, ...drafts].slice(0, limit);
}

export function spokenScript(parts: string[]): string {
  return parts.map((part) => part.replace(/\r\n/g, "\n").trim()).filter(Boolean).join("\n\n");
}

/** Cuts at a sentence end when one is in reach. Same rule the script writer uses for a demo voicing. */
export function fitVoiceChars(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (max <= 0) return "";
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
  return (end > max * 0.5 ? cut.slice(0, end + 1) : cut).trim();
}

/**
 * A demo episode that was saved, seeded, or written before the cap was applied. The week's greeting
 * and farewell stay (they are the church's saved text). The script, then the extra line, shrink so
 * what Brian would read fits the cap the page already shows.
 */
export function fitDemoSpoken(
  input: { greeting: string; farewell: string; script: string; another: string; includeScript: boolean },
  cap: number,
): { script: string; another: string } {
  if (cap <= 0) return { script: "", another: "" };
  let script = input.script.length > cap ? fitVoiceChars(input.script, cap) : input.script;
  let another = input.another.length > cap ? fitVoiceChars(input.another, cap) : input.another;
  const lengthOf = (s: string, a: string) => spokenScript([
    input.greeting,
    input.includeScript ? s : "",
    a,
    input.farewell,
  ]).length;
  const roomFor = (s: string, a: string) => {
    const base = spokenScript([input.greeting, input.includeScript ? s : "", a, input.farewell]);
    return Math.max(0, cap - (base ? base.length + 2 : 0));
  };
  if (lengthOf(script, another) > cap) another = fitVoiceChars(another, roomFor(script, ""));
  if (lengthOf(script, another) > cap) script = fitVoiceChars(script, roomFor("", another));
  return { script, another };
}

export const EXCERPT_MAX = 480;
const SEGMENT_ID = /^[a-z0-9][a-z0-9-]{0,80}$/;

/** A short reading Brian will voice for a text-only piece. Cut at a sentence when one is in reach. */
export function narratorExcerpt(title: string, author: string, blurb: string): string {
  const name = title.replace(/\s+/g, " ").trim().slice(0, 160) || "this piece";
  const who = author.replace(/\s+/g, " ").trim().slice(0, 80);
  const lead = who ? `A short reading from ${name}, by ${who}.` : `A short reading from ${name}.`;
  const body = fitVoiceChars((blurb ?? "").replace(/\s+/g, " ").trim(), EXCERPT_MAX);
  return body ? `${lead} ${body}` : lead;
}

export function segmentIdOf(source: string | undefined, key: string | undefined, raw?: string | null): string | null {
  if (typeof raw === "string" && SEGMENT_ID.test(raw)) return raw;
  if (source === "series" && typeof key === "string") {
    const id = key.split(":").slice(2).join(":");
    if (SEGMENT_ID.test(id)) return id;
  }
  return null;
}

export interface ScriptLine {
  key: string;
  kind: "spoken" | "recording" | "excerpt";
  label: string;
  text: string;
  audio?: string | null;
  segment_id?: string;
}

/** The episode in show order: intro, each piece, the script, the extra line, then the outro. */
export function episodeScript(input: {
  intro?: string;
  outro?: string;
  script?: string;
  includeScript?: boolean;
  another?: string;
  pieces?: Array<{
    key?: string;
    title: string;
    detail?: string;
    blurb?: string;
    audio?: string | null;
    source?: string;
    segment_id?: string | null;
  }>;
}): ScriptLine[] {
  const lines: ScriptLine[] = [];
  const intro = (input.intro ?? "").replace(/\r\n/g, "\n").trim();
  if (intro) lines.push({ key: "intro", kind: "spoken", label: "Your intro", text: intro });
  (input.pieces ?? []).forEach((piece, index) => {
    const title = (piece.title ?? "").replace(/\s+/g, " ").trim() || "A piece";
    const key = piece.key || `piece-${index}`;
    const segment_id = segmentIdOf(piece.source, piece.key, piece.segment_id) ?? undefined;
    const audio = publicAudioUrl(piece.audio);
    if (audio || segment_id) {
      lines.push({ key, kind: "recording", label: title, text: `A recording: ${title}.`, audio, segment_id });
      return;
    }
    lines.push({ key, kind: "excerpt", label: `${title} (short reading)`, text: narratorExcerpt(title, piece.detail ?? "", piece.blurb ?? "") });
  });
  if (input.includeScript !== false && (input.script ?? "").trim()) {
    lines.push({ key: "script", kind: "spoken", label: "Build your own script", text: input.script!.replace(/\r\n/g, "\n").trim() });
  }
  const another = (input.another ?? "").replace(/\r\n/g, "\n").trim();
  if (another) lines.push({ key: "another", kind: "spoken", label: "Oh, and another thing", text: another });
  const outro = (input.outro ?? "").replace(/\r\n/g, "\n").trim();
  if (outro) lines.push({ key: "outro", kind: "spoken", label: "Your outro", text: outro });
  return lines;
}

export function spokenFromScript(lines: ScriptLine[]): string {
  return spokenScript(lines.filter((line) => line.kind !== "recording").map((line) => line.text));
}


export function blankPlan(anchor?: string): EpisodePlan {
  return {
    intro: "",
    outro: "",
    another: "",
    script: "",
    includeScript: true,
    audience: "team",
    men: [],
    weeks: anchor && isMonday(anchor) ? [anchor] : [],
    once: "",
    pieces: [],
  };
}

function asAudience(value: unknown): "team" | "men" {
  return value === "men" ? "men" : "team";
}

function asPiece(value: unknown): PlanPiece | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<PlanPiece>;
  const source = row.source;
  if (source !== "library" && source !== "sermon" && source !== "text" && source !== "series") return null;
  const title = typeof row.title === "string" ? row.title.replace(/\s+/g, " ").trim().slice(0, 160) : "";
  const key = typeof row.key === "string" ? row.key.slice(0, 80) : "";
  if (!title || !key) return null;
  return {
    key,
    source,
    title,
    detail: typeof row.detail === "string" ? row.detail.slice(0, 160) : "",
    audio: typeof row.audio === "string" ? row.audio.slice(0, 400) : null,
    blurb: typeof row.blurb === "string" ? row.blurb.slice(0, 420) : "",
    audience: asAudience(row.audience),
    men: Array.isArray(row.men) ? row.men.filter((id): id is string => typeof id === "string").slice(0, 40) : [],
    weeks: cleanWeeks(Array.isArray(row.weeks) ? row.weeks.filter((w): w is string => typeof w === "string") : []),
    once: cleanOnce(typeof row.once === "string" ? row.once : ""),
  };
}

export function parsePlan(raw: unknown, anchor?: string): EpisodePlan {
  const blank = blankPlan(anchor);
  if (!raw || typeof raw !== "object") return blank;
  const row = raw as Partial<EpisodePlan>;
  const clip = (value: unknown) => (typeof value === "string" ? value.slice(0, TEXT_MAX) : "");
  return {
    intro: clip(row.intro),
    outro: clip(row.outro),
    another: clip(row.another),
    script: clip(row.script),
    includeScript: row.includeScript !== false,
    audience: asAudience(row.audience),
    men: Array.isArray(row.men) ? row.men.filter((id): id is string => typeof id === "string").slice(0, 40) : [],
    weeks: cleanWeeks(Array.isArray(row.weeks) ? row.weeks.filter((w): w is string => typeof w === "string") : blank.weeks),
    once: cleanOnce(typeof row.once === "string" ? row.once : ""),
    pieces: Array.isArray(row.pieces) ? row.pieces.map(asPiece).filter((p): p is PlanPiece => !!p).slice(0, PIECE_MAX) : [],
  };
}

export const PLAN_KEY = "th.episode-builder.v1";

/** Letters, numbers, and spaces only, so a search term cannot change the query shape. */
export function searchTerm(raw: string): string {
  return raw.replace(/[^A-Za-z0-9 ']+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
}

const AUDIO_HOSTS = new Set([
  "sermons-cdn.sermonsteward.com",
  "cdn.subsplash.com",
  "www.crossofgrace.net",
  "two-hats-library-preview.pages.dev",
]);

export function publicAudioUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.startsWith("https://")) return null;
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.port) return null;
    if (!AUDIO_HOSTS.has(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function rowIsHeld(row: { publish_hold?: boolean | null; unlisted?: boolean | null; preacher_hold?: boolean | null }): boolean {
  return row.publish_hold === true || row.preacher_hold === true || row.unlisted === true;
}

export function clipText(raw: unknown, max = 420): string {
  if (typeof raw !== "string") return "";
  const text = raw.replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 3).trimEnd()}...`;
}

export interface LibraryEntry { id: string; title: string; series: string; row: string; status: string; duration: number | null; description: string; audio: string | null }

/** Whether the demo board may call ElevenLabs. Setup stays blocked on the live API. Voicing may use it. */
export function demoVoiceBase(isDemo: boolean, explicit: string | undefined, use: "setup" | "voice"): string | null {
  const trimmed = explicit?.trim() ?? "";
  const live = !trimmed || /api\.elevenlabs\.io/i.test(trimmed);
  if (isDemo && live && use !== "voice") return null;
  return trimmed || "https://api.elevenlabs.io";
}

const SERMON_AUDIO_SELECT = "id,title,date,series_name,primary_text,abstract,audio_url,hosted_audio_url,audio_duration_seconds,unlisted,publish_hold,preachers!inner(name,publish_hold)";
const SERMON_TEXT_SELECT = "id,title,date,series_name,primary_text,abstract,unlisted,publish_hold,preachers!inner(name,publish_hold)";

function like(term: string): string {
  return `*${encodeURIComponent(term).replace(/%20/g, "*")}*`;
}

/** The PostgREST path for sermon rows. Columns are fixed. The term only fills an ilike value. */
export function sermonPath(kind: "audio" | "text", term: string, limit: number): string {
  const params = new URLSearchParams();
  params.set("select", kind === "audio" ? SERMON_AUDIO_SELECT : SERMON_TEXT_SELECT);
  params.set("publish_hold", "not.is.true");
  params.set("unlisted", "not.is.true");
  params.set("preachers.publish_hold", "not.is.true");
  params.set("order", "date.desc");
  params.set("limit", String(limit));
  if (kind === "audio" && !term) params.set("or", "(audio_url.not.is.null,hosted_audio_url.not.is.null)");
  if (term) {
    const pattern = like(term);
    params.set("or", kind === "audio"
      ? `(title.ilike.${pattern},series_name.ilike.${pattern})`
      : `(title.ilike.${pattern},abstract.ilike.${pattern},series_name.ilike.${pattern})`);
  }
  return `/rest/v1/sermons?${params.toString()}`;
}

export function libraryRpcBody(term: string, limit = 6): { p_query: string; p_work: null; p_limit: number } {
  return { p_query: term, p_work: null, p_limit: limit };
}

export interface SermonHit {
  id: string;
  title: string;
  preacher: string;
  date: string | null;
  series: string;
  passage: string;
  blurb: string;
  audio: string | null;
  seconds: number | null;
}

export interface TextHit {
  id: string;
  kind: "sermon" | "library";
  title: string;
  author: string;
  blurb: string;
}

interface PreacherRow { name?: string | null; publish_hold?: boolean | null }
interface SermonRow {
  id?: string;
  title?: string | null;
  date?: string | null;
  series_name?: string | null;
  primary_text?: string | null;
  abstract?: string | null;
  audio_url?: string | null;
  hosted_audio_url?: string | null;
  audio_duration_seconds?: number | null;
  unlisted?: boolean | null;
  publish_hold?: boolean | null;
  preachers?: PreacherRow | PreacherRow[] | null;
}

function preacherOf(row: SermonRow): PreacherRow | null {
  const value = row.preachers;
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

export function sermonHits(rows: unknown, kind: "audio" | "text"): Array<SermonHit | TextHit> {
  if (!Array.isArray(rows)) return [];
  const out: Array<SermonHit | TextHit> = [];
  for (const value of rows) {
    if (!value || typeof value !== "object") continue;
    const row = value as SermonRow;
    const preacher = preacherOf(row);
    if (rowIsHeld({ publish_hold: row.publish_hold, unlisted: row.unlisted, preacher_hold: preacher?.publish_hold })) continue;
    const title = (row.title ?? "").replace(/\s+/g, " ").trim();
    const id = typeof row.id === "string" ? row.id : "";
    if (!title || !id) continue;
    const name = (preacher?.name ?? "").replace(/\s+/g, " ").trim();
    if (kind === "text") {
      const blurb = clipText(row.abstract) || clipText(row.primary_text, 160);
      if (!blurb) continue;
      out.push({ id, kind: "sermon", title, author: name, blurb });
      continue;
    }
    const audio = publicAudioUrl(row.hosted_audio_url) || publicAudioUrl(row.audio_url);
    if (!audio) continue;
    out.push({
      id,
      title,
      preacher: name,
      date: typeof row.date === "string" ? row.date.slice(0, 10) : null,
      series: (row.series_name ?? "").replace(/\s+/g, " ").trim(),
      passage: clipText(row.primary_text, 160),
      blurb: clipText(row.abstract),
      audio,
      seconds: typeof row.audio_duration_seconds === "number" && row.audio_duration_seconds > 0 ? row.audio_duration_seconds : null,
    });
  }
  return out;
}

export function libraryHits(rows: unknown): TextHit[] {
  if (!Array.isArray(rows)) return [];
  const out: TextHit[] = [];
  for (const value of rows) {
    if (!value || typeof value !== "object") continue;
    const row = value as { id?: string; work?: string; subject?: string; attribution?: string; snippet?: string; publish_hold?: boolean | null };
    if (row.publish_hold === true) continue;
    const title = (row.subject || row.work || "").replace(/\s+/g, " ").trim();
    const id = typeof row.id === "string" ? row.id : "";
    const blurb = clipText(row.snippet);
    if (!title || !id || !blurb) continue;
    out.push({ id, kind: "library", title, author: (row.attribution || row.work || "").replace(/\s+/g, " ").trim(), blurb });
  }
  return out;
}

export function matchLibrary(entries: LibraryEntry[], q: string, limit = 8): LibraryEntry[] {
  const words = searchTerm(q).toLowerCase().split(" ").filter(Boolean);
  const matched = entries.filter((entry) => words.every((word) => `${entry.title} ${entry.series} ${entry.row} ${entry.description}`.toLowerCase().includes(word)));
  return matched.slice(0, limit);
}
