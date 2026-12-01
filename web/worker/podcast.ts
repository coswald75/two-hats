// The leader's Podcast Planning page: five weeks at a time, Monday, Wednesday and Friday per week.
// He writes a greeting, the dates and prayer requests, and a farewell for each week; Aristoi's premade
// segments fill the middle (content/aristoi-content.json). "Ship it" voices his three parts (ElevenLabs,
// Brian), stitches them in show order with the premade segments, and adds the episode to the team's
// private feed. Nothing here is public, and the prayer requests are member data: never logged, and they
// go only into the private episode.
import { serviceClient } from "@two-hats/shared/supabase";
import type { AudioEnv, AudioItem } from "./audio";
import { elevenLabsCreds } from "./elevenlabs";
import type { ConnectorEnv } from "./connectors";
import { openingMonday } from "../src/builder-plan";
import { addDays, chicagoDay, weekStartOf } from "./home";
import { memberChurches, TeamRefusal, type Viewer } from "./team";
import aristoi from "./content/aristoi-content.json";

export interface PodcastEnv extends AudioEnv, ConnectorEnv {
  ELEVENLABS_API_KEY?: string;
  /** Tests point this at a stand-in. */
  ELEVENLABS_API_URL?: string;
}

export const DAYS = ["mon", "wed", "fri"] as const;
export type Day = (typeof DAYS)[number];
const DAY_NAME: Record<Day, string> = { mon: "Monday", wed: "Wednesday", fri: "Friday" };
const DAY_OFFSET: Record<Day, number> = { mon: 0, wed: 2, fri: 4 };

const MODEL = "eleven_multilingual_v2";
const CHUNK = 1024 * 1024;
const BYTES_PER_SECOND = 16_000; // 128 kbps, the same as the premade audio
const WEEKS_SHOWN = 5;
export const TEXT_MAX = 4_000;

/** One of Aristoi's 156 episodes (Mon, Wed, Fri from Nov 30, 2026): the middle of the show. */
interface AristoiSegment { slot: string; segment_id: string; length: string; recorded: boolean }
export interface AristoiEpisode {
  date: string;
  day: string;
  week: number;
  week_theme: string;
  episode: string;
  seasonal_note: string;
  summary: string;
  sources: string[];
  placed_length: string;
  gap_to_30: string;
  needs_new: string[];
  segments: AristoiSegment[];
}
const EPISODES = aristoi as AristoiEpisode[];
const BY_DATE = new Map(EPISODES.map((e) => [e.date, e]));
/** Where the upload script lists the segment files it has put in AUDIO_KV. */
export const SEGMENT_MANIFEST = "seg:manifest";
export const segmentKey = (segmentId: string, i: number) => `seg:${segmentId}:${i}`;
interface Uploaded { size: number; chunks: number; seconds: number }
type Manifest = Record<string, Uploaded>;

async function manifest(env: PodcastEnv): Promise<Manifest> {
  if (!env.AUDIO_KV) return {};
  return ((await env.AUDIO_KV.get<Manifest>(SEGMENT_MANIFEST, { type: "json", cacheTtl: 60 })) ?? {}) as Manifest;
}

const BUMPERS = new Set(["intro", "outro"]);

/** What Aristoi has for one day, and whether its audio is on the site yet. */
export function aristoiDay(date: string, uploaded: Manifest) {
  const e = BY_DATE.get(date);
  if (!e) return null;
  const recorded = e.segments.filter((s) => s.recorded);
  const missing = recorded.filter((s) => !uploaded[s.segment_id]).length;
  return {
    week: e.week,
    episode: e.episode,
    week_theme: e.week_theme,
    seasonal_note: e.seasonal_note,
    summary: e.summary,
    sources: e.sources,
    segments: e.segments.filter((s) => !BUMPERS.has(s.slot)).map(({ slot, segment_id, length, recorded }) => ({ slot, segment_id, length, recorded })),
    placed_length: e.placed_length,
    gap_to_30: e.gap_to_30,
    needs_new: e.needs_new,
    pieces: recorded.length,
    pieces_on_site: recorded.length - missing,
  };
}

interface WeekRow { week_start: string; greeting: string; notes: string; farewell: string; updated_at: string }
interface ShipRow { week_start: string; day: Day; audio_id: string; v: string; title: string; seconds: number; size: number; chunks: number; shipped_at: string }

/** Only where the team pages (and so the private feed) are set up for this church. */
const setUp = (env: PodcastEnv, viewer: Viewer) => memberChurches(env).includes(viewer.r.church_id);

function requireLeader(env: PodcastEnv, viewer: Viewer) {
  if (viewer.kind !== "leader") throw new TeamRefusal(403, "Only the pastor can do that.");
  if (!setUp(env, viewer)) throw new TeamRefusal(503, "Podcast Planning isn't set up for this church yet.");
  return viewer;
}

const isMonday = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(`${day}T12:00:00Z`)) && weekStartOf(day) === day;
const NO_VOICE = "Voicing isn't connected yet: add an ElevenLabs key on Connectors.";

export async function podcastPlan(env: PodcastEnv, viewer: Viewer, from: string | null) {
  // A plain answer, not an error, so the board can quietly show the sample planner instead.
  if (viewer.kind === "leader" && !setUp(env, viewer)) return { available: false as const };
  const { r } = requireLeader(env, viewer);
  const start = openingMonday(from, chicagoDay(), EPISODES[0]?.date ?? chicagoDay(), EPISODES[EPISODES.length - 1]?.date ?? chicagoDay());
  const mondays = Array.from({ length: WEEKS_SHOWN }, (_, i) => addDays(start, i * 7));
  const db = serviceClient(env);
  const [uploaded, weeks, ships] = await Promise.all([
    manifest(env),
    db.from("podcast_weeks").select("week_start,greeting,notes,farewell,updated_at").eq("church_id", r.church_id).in("week_start", mondays),
    db.from("podcast_ships").select("week_start,day,audio_id,v,title,seconds,size,chunks,shipped_at").eq("church_id", r.church_id).in("week_start", mondays),
  ]);
  if (weeks.error || ships.error) throw new Error(`Podcast plan read failed (${(weeks.error ?? ships.error)!.code}).`);
  // A date column comes back as "YYYY-MM-DD"; keep only that part whatever the driver sends.
  const saved = new Map((weeks.data as WeekRow[]).map((w) => [String(w.week_start).slice(0, 10), w]));
  const shipped = (ships.data as ShipRow[]).map((s) => ({ ...s, week_start: String(s.week_start).slice(0, 10) }));
  const creds = await elevenLabsCreds(env, r.church_id);
  const voicing = !!creds;
  return {
    available: true as const,
    from: start,
    prev: addDays(start, -7 * WEEKS_SHOWN),
    next: addDays(start, 7 * WEEKS_SHOWN),
    first: EPISODES[0]!.date,
    last: EPISODES[EPISODES.length - 1]!.date,
    voicing_ready: voicing,
    imports: { planning_center: false, google_calendar: false },
    weeks: mondays.map((monday) => {
      const row = saved.get(monday);
      return {
        week_start: monday,
        greeting: row?.greeting ?? "",
        notes: row?.notes ?? "",
        farewell: row?.farewell ?? "",
        updated_at: row?.updated_at ?? null,
        days: DAYS.map((day) => {
          const date = addDays(monday, DAY_OFFSET[day]);
          const aristoi = aristoiDay(date, uploaded);
          const ship = shipped.find((s) => s.week_start === monday && s.day === day);
          const blocked = !aristoi
            ? "No premade episode for this day."
            : aristoi.pieces_on_site < aristoi.pieces
              ? `This week's series audio isn't on the site yet (${aristoi.pieces_on_site} of ${aristoi.pieces} pieces).`
              : !voicing
                ? NO_VOICE
                : null;
          return {
            day,
            date,
            aristoi,
            shipped: ship ? { at: ship.shipped_at, seconds: ship.seconds, title: ship.title } : null,
            can_ship: !blocked,
            blocked,
            // Not a block: he can ship with an empty slot, or cover it himself.
            warning: aristoi?.needs_new.length ? `Empty: ${aristoi.needs_new.join(", ")}. Cover it in your greeting or farewell, or ship it anyway.` : null,
          };
        }),
      };
    }),
  };
}

export async function saveWeek(env: PodcastEnv, viewer: Viewer, input: { week_start: string; greeting?: string; notes?: string; farewell?: string }) {
  const v = requireLeader(env, viewer);
  if (!isMonday(input.week_start)) throw new TeamRefusal(400, "Pick a Monday.");
  const patch: Record<string, string> = {};
  for (const key of ["greeting", "notes", "farewell"] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (value.length > TEXT_MAX) throw new TeamRefusal(400, `Keep it under ${TEXT_MAX.toLocaleString("en-US")} characters.`);
    patch[key] = value.replace(/\r\n/g, "\n");
  }
  const { error } = await serviceClient(env)
    .from("podcast_weeks")
    .upsert({ church_id: v.r.church_id, week_start: input.week_start, ...patch, updated_at: new Date().toISOString(), updated_by: v.man?.person_id ?? null }, { onConflict: "church_id,week_start" });
  if (error) throw new Error(`Podcast week save failed (${error.code}).`);
  return { saved: true };
}

// ---------- Ship it ----------

/** MP3 parts join cleanly at frame boundaries; an ID3 tag in the middle would be heard as a click. */
export function stripId3(bytes: Uint8Array): Uint8Array {
  if (bytes.length > 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    const size = ((bytes[6]! & 0x7f) << 21) | ((bytes[7]! & 0x7f) << 14) | ((bytes[8]! & 0x7f) << 7) | (bytes[9]! & 0x7f);
    return bytes.subarray(10 + size + (bytes[5]! & 0x10 ? 10 : 0));
  }
  return bytes;
}

export function joinMp3(parts: Uint8Array[]): Uint8Array {
  const size = parts.reduce((n, p) => n + p.length, 0);
  const whole = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    whole.set(p, at);
    at += p.length;
  }
  return whole;
}

export async function loadSegment(env: PodcastEnv, segmentId: string): Promise<Uint8Array> {
  const uploaded = await manifest(env);
  const up = uploaded[segmentId];
  if (!up) throw new TeamRefusal(409, "A piece of this week's audio is missing on the site.");
  return segment(env, segmentId, up);
}

async function voice(env: PodcastEnv, text: string, creds: { apiKey: string; voiceId: string; base: string }): Promise<Uint8Array> {
  const response = await fetch(`${creds.base}/v1/text-to-speech/${encodeURIComponent(creds.voiceId)}?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "xi-api-key": creds.apiKey, "content-type": "application/json", accept: "audio/mpeg" },
    body: JSON.stringify({ text, model_id: MODEL }),
  });
  // The status only: the text is the pastor's words and the men's prayer requests.
  if (!response.ok) throw new TeamRefusal(502, `The voice service said no (${response.status}). Nothing was shipped.`);
  return stripId3(new Uint8Array(await response.arrayBuffer()));
}

async function segment(env: PodcastEnv, segmentId: string, up: Uploaded): Promise<Uint8Array> {
  const out = new Uint8Array(up.size);
  for (let i = 0; i < up.chunks; i++) {
    const buf = await env.AUDIO_KV!.get(segmentKey(segmentId, i), "arrayBuffer");
    if (!buf) throw new TeamRefusal(409, "A piece of this week's audio is missing on the site. Nothing was shipped.");
    out.set(new Uint8Array(buf), i * CHUNK);
  }
  return stripId3(out);
}

/** The words Brian reads for the dates and prayer requests. Kept to the pastor's own text. */
export function notesScript(notes: string) {
  const text = notes.trim();
  return text ? `Here's what's coming up, and what we're praying about this week.\n\n${text}` : "";
}

const shipId = (weekStart: string, day: Day) => `ship-${weekStart}-${day}`;
const EMPTY = new Uint8Array();

export async function shipDay(env: PodcastEnv, viewer: Viewer, weekStart: string, day: Day) {
  const v = requireLeader(env, viewer);
  if (!isMonday(weekStart) || !DAYS.includes(day)) throw new TeamRefusal(400, "Pick a Monday and a day.");
  const creds = await elevenLabsCreds(env, v.r.church_id);
  if (!creds) throw new TeamRefusal(503, NO_VOICE);
  if (!env.AUDIO_KV) throw new TeamRefusal(503, "Audio storage isn't set up.");
  const date = addDays(weekStart, DAY_OFFSET[day]);
  const episode = BY_DATE.get(date);
  if (!episode) throw new TeamRefusal(409, "No premade episode for this day.");
  const uploaded = await manifest(env);
  const recorded = episode.segments.filter((s) => s.recorded);
  if (recorded.some((s) => !uploaded[s.segment_id])) throw new TeamRefusal(409, "This week's series audio isn't on the site yet. Nothing was shipped.");
  const db = serviceClient(env);
  const { data: week, error } = await db.from("podcast_weeks").select("greeting,notes,farewell").eq("church_id", v.r.church_id).eq("week_start", weekStart).maybeSingle();
  if (error) throw new Error(`Podcast week read failed (${error.code}).`);
  const w = (week as { greeting: string; notes: string; farewell: string } | null) ?? { greeting: "", notes: "", farewell: "" };
  if (!w.greeting.trim() || !w.farewell.trim()) throw new TeamRefusal(409, "Write this week's greeting and farewell first.");

  // Show order: intro bumper, his greeting, Aristoi's pieces, the dates and prayer requests, his farewell, outro bumper.
  const notes = notesScript(w.notes);
  const [greeting, notesAudio, farewell] = await Promise.all([voice(env, w.greeting.trim(), creds), notes ? voice(env, notes, creds) : Promise.resolve(EMPTY), voice(env, w.farewell.trim(), creds)]);
  const intro = recorded.filter((s) => s.slot === "intro");
  const outro = recorded.filter((s) => s.slot === "outro");
  const middle = recorded.filter((s) => !BUMPERS.has(s.slot));
  const load = (list: AristoiSegment[]) => Promise.all(list.map((s) => segment(env, s.segment_id, uploaded[s.segment_id]!)));
  const [introAudio, middleAudio, outroAudio] = [await load(intro), await load(middle), await load(outro)];
  const parts = [...introAudio, greeting, ...middleAudio, notesAudio, farewell, ...outroAudio];
  const whole = joinMp3(parts);
  const size = whole.length;

  const id = shipId(weekStart, day);
  const vNew = crypto.randomUUID().slice(0, 8);
  const chunks = Math.ceil(size / CHUNK);
  for (let i = 0; i < chunks; i++) await env.AUDIO_KV.put(`a:${id}:${vNew}:${i}`, whole.subarray(i * CHUNK, (i + 1) * CHUNK));
  const title = `${DAY_NAME[day]}, ${new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}: ${episode.week_theme}`.slice(0, 300);
  const seconds = Math.max(1, Math.round(size / BYTES_PER_SECOND));
  const { data: old } = await db.from("podcast_ships").select("v,chunks").eq("church_id", v.r.church_id).eq("week_start", weekStart).eq("day", day).maybeSingle();
  const shippedAt = new Date().toISOString();
  const { error: saveFailed } = await db
    .from("podcast_ships")
    .upsert({ church_id: v.r.church_id, week_start: weekStart, day, audio_id: id, v: vNew, title, seconds, size, chunks, shipped_at: shippedAt, shipped_by: v.man?.person_id ?? null }, { onConflict: "church_id,week_start,day" });
  if (saveFailed) throw new Error(`Podcast ship save failed (${saveFailed.code}).`);
  // A re-ship replaces the old file; clear its chunks once the new one is live.
  const prior = old as { v: string; chunks: number } | null;
  if (prior && prior.v !== vNew) for (let i = 0; i < prior.chunks; i++) await env.AUDIO_KV.delete(`a:${id}:${prior.v}:${i}`).catch(() => {});
  return { shipped: { at: shippedAt, seconds, title, empty_slots: episode.needs_new } };
}

/** A shipped episode as an audio item, only for its own church. */
export async function shippedAudio(env: PodcastEnv, churchId: string, id: string): Promise<AudioItem | null> {
  if (!/^ship-\d{4}-\d{2}-\d{2}-(mon|wed|fri)$/.test(id)) return null;
  const { data, error } = await serviceClient(env).from("podcast_ships").select("audio_id,v,title,seconds,size,chunks").eq("church_id", churchId).eq("audio_id", id).maybeSingle();
  if (error || !data) return null;
  const s = data as ShipRow;
  return { id: s.audio_id, kind: "shipped", title: s.title, seconds: s.seconds, size: s.size, chunks: s.chunks, v: s.v };
}

/** The church's shipped episodes, newest first, for its private feed. */
export async function shippedFeed(env: PodcastEnv, churchId: string): Promise<(AudioItem & { shipped_at: string })[]> {
  const { data, error } = await serviceClient(env).from("podcast_ships").select("audio_id,v,title,seconds,size,chunks,shipped_at,week_start,day").eq("church_id", churchId).order("week_start", { ascending: false }).limit(200);
  if (error) return [];
  return (data as ShipRow[])
    .map((s) => ({ ...s, week_start: String(s.week_start).slice(0, 10) }))
    .sort((a, b) => b.week_start.localeCompare(a.week_start) || DAYS.indexOf(b.day) - DAYS.indexOf(a.day))
    .map((s) => ({ id: s.audio_id, kind: "shipped", title: s.title, seconds: s.seconds, size: s.size, chunks: s.chunks, v: s.v, shipped_at: s.shipped_at }));
}
