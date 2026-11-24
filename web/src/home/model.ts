// The home base's data, as the Worker sends it, and the calls that change it.
import { call } from "../api";

export interface Note {
  id: string;
  type: "assignment" | "todo" | "devotional" | "podcast" | "announcement";
  title: string;
  body: string | null;
  scripture_ref: string | null;
  media_url: string | null;
  due_at: string | null;
  sent_at: string;
  done: boolean;
  seen: boolean;
  replies: { body: string; at: string }[];
}

export interface Brother {
  person_id: string;
  first_name: string;
  last_name: string;
  role_title: string | null;
  me: boolean;
}

export interface Post {
  id: string;
  kind: "cheer" | "prayer" | "win";
  body: string;
  author_id: string;
  author: string | null;
  about_id: string | null;
  about: string | null;
  pastor_only: boolean;
  created_at: string;
  prayed: number;
  i_prayed: boolean;
  mine: boolean;
}

export interface Mark {
  status: "done" | "known" | "again" | "answer";
  body: string | null;
  shared: boolean;
  at: string;
}

export interface HomeData {
  me: { person_id: string; first_name: string; last_name: string; role_title: string | null; own: boolean; viewer: "member" | "leader"; can_lead: boolean };
  church: { name: string; call_line: string | null };
  notes: Note[];
  brothers: Brother[];
  brother_of_the_day: string | null;
  wall: Post[];
  study: { current_week: number; set_by_pastor: boolean; marks: Record<string, Mark> };
}

export interface Week {
  from: number;
  to: number;
  title: string;
  objective?: string;
  readings?: string;
  prompt?: string;
  touch?: string;
}

export interface Phase {
  id: string;
  title: string;
  blurb: string;
  weeks: Week[];
}

export interface Locus {
  id: string;
  spot: string;
  prompt: string;
  answer: string;
  ref: string;
  image: string;
}

export interface Room {
  id: string;
  name: string;
  section: string;
  description: string;
  loci: Locus[];
}

export interface Lesson {
  id: string;
  week: number;
  title: string;
  minutes: number;
  paragraphs: string[];
}

export interface AudioMeta {
  id: string;
  kind: "theology" | "episode" | "leadership" | "devotional" | "brotherhood";
  title: string;
  week?: number;
  seconds: number;
}

export interface Content {
  audio: AudioMeta[];
  path: Phase[];
  palace: { house: string; review_days: number[]; rooms: Room[] };
  theology: Lesson[];
}

export interface LeadMan {
  person_id: string;
  name: string;
  first_name: string;
  path: string;
  role_title: string | null;
  path_week: number | null;
  last_seen_at: string | null;
  current_week: number;
  weeks_done: number;
  palace_known: number;
  notes_total: number;
  notes_done: number;
  replies: { title: string; body: string; at: string }[];
  shared_answers: { week: number; body: string; at: string }[];
  pastor_prayers: { id: string; body: string; at: string }[];
  me: boolean;
}

export interface Sent {
  id: string;
  type: string;
  title: string;
  sent_at: string;
  due_at: string | null;
  audience: string;
  done: number;
  seen: number;
  of: number;
  replies: number;
}

export interface Draft {
  id: string;
  type: Note["type"];
  title: string;
  body: string | null;
  scripture_ref: string | null;
  media_url: string | null;
  due_at: string | null;
  saved_at: string;
  audience: string;
}

export interface LeadData {
  men: LeadMan[];
  sent: Sent[];
  drafts: Draft[];
}

export type SendType = "assignment" | "devotional" | "announcement" | "todo";

let contentPromise: Promise<Content> | null = null;

export const home = {
  load: (path: string) => call<HomeData>(`/api/team/home?path=${encodeURIComponent(path)}`),
  content: () => (contentPromise ??= call<Content>("/api/team/content").catch((e) => { contentPromise = null; throw e; })),
  note: (item_id: string, kind: "seen" | "done" | "undone" | "reply", body?: string) => call<{ ok: true }>("/api/team/note", { item_id, kind, body }),
  post: (kind: Post["kind"], body: string, about_person_id: string | null, pastor_only: boolean) => call<{ ok: true }>("/api/team/wall", { kind, body, about_person_id, pastor_only }),
  pray: (post_id: string, on: boolean) => call<{ ok: true }>("/api/team/wall/pray", { post_id, on }),
  hide: (post_id: string) => call<{ ok: true }>("/api/team/wall/hide", { post_id }),
  mark: (key: string, status: Mark["status"] | "clear", body?: string, shared?: boolean) => call<{ ok: true }>("/api/team/study", { key, status, body, shared }),
  lead: () => call<LeadData>("/api/team/lead"),
  feed: () => call<{ url: string | null }>("/api/team/feed"),
  newFeed: () => call<{ url: string }>("/api/team/feed", {}),
  stopFeed: () => call<{ url: null }>("/api/team/feed/stop", {}),
  send: (note: { type: SendType; title: string; body?: string; scripture_ref?: string; media_url?: string; due_on?: string; to: string; draft?: boolean }) => call<{ id: string; draft: boolean }>("/api/team/lead/send", note),
  publish: (item_id: string) => call<{ ok: true }>("/api/team/lead/publish", { item_id }),
  discard: (item_id: string) => call<{ ok: true }>("/api/team/lead/discard", { item_id }),
  archive: (item_id: string) => call<{ ok: true }>("/api/team/lead/archive", { item_id }),
  profile: (person_id: string, edit: { role_title?: string | null; path_week?: number | null }) => call<{ ok: true }>("/api/team/lead/profile", { person_id, ...edit }),
};

export function weekOf(content: Content, n: number): { phase: Phase; week: Week } | null {
  for (const phase of content.path) for (const week of phase.weeks) if (n >= week.from && n <= week.to) return { phase, week };
  // Weeks the outline skips (rest and catch-up weeks) borrow the next one.
  for (const phase of content.path) for (const week of phase.weeks) if (week.from > n) return { phase, week };
  return null;
}

export const lessonFor = (content: Content, n: number) => content.theology.find((l) => l.week === n) ?? null;

/** Scripture-looking references link to the ESV online; book titles and chapters don't. */
const BOOKS = /^(?:[1-3] )?(?:Gen|Ex|Lev|Num|Deut|Josh|Judg|Ruth|Sam|Kgs|Kings|Chr|Ezra|Neh|Esth|Job|Ps|Psalm|Prov|Eccl|Song|Isa|Jer|Lam|Ezek|Dan|Hos|Joel|Amos|Obad|Jonah|Mic|Nah|Hab|Zeph|Hag|Zech|Mal|Matt|Mark|Luke|John|Acts|Rom|Cor|Gal|Eph|Phil|Col|Thess|Tim|Titus|Philem|Heb|Jas|James|Pet|Jude|Rev)[a-z]*\.? \d/;
export const isScripture = (text: string) => BOOKS.test(text.trim());
export const esvLink = (ref: string) => `https://www.esv.org/${encodeURIComponent(ref.trim()).replace(/%20/g, "+")}/`;

export const TYPE_LABEL: Record<string, string> = {
  assignment: "Assignment",
  todo: "To do",
  devotional: "Read and reflect",
  podcast: "Listen",
  announcement: "A word from your pastor",
};

export function when(iso: string | null, now = Date.now()): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  const mins = Math.round((now - t) / 60_000);
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return days === 1 ? "yesterday" : `${days} days ago`;
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Chicago" });
}

export const dueText = (iso: string | null) => (iso ? `Due ${new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "America/Chicago" })}` : "");

export function greeting() {
  const hour = Number(new Date().toLocaleString("en-US", { hour: "numeric", hour12: false, timeZone: "America/Chicago" }));
  return hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

export const audioFor = (content: Content | null, lessonId: string | null | undefined) => (content && lessonId ? content.audio.find((a) => a.id === lessonId) ?? null : null);
export const audioSrc = (id: string) => `/api/team/audio/${id}`;
export const minutes = (seconds: number) => `${Math.max(1, Math.round(seconds / 60))} min`;

/** Lock-screen and car controls show what's playing. */
export function nowPlaying(title: string) {
  if (!("mediaSession" in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({ title, artist: "Two Hats", album: "For the drive", artwork: [{ src: "/icon-512.png", sizes: "512x512", type: "image/png" }] });
}
