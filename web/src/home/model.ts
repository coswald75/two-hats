// The home base's data, as the Worker sends it, and the calls that change it.
import { ApiError, call } from "../api";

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
  /** Only for a leader: a man can't open another man's page. */
  path?: string;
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

export interface ExamFeedback {
  summary: string;
  points: { point: string; hit: boolean; note: string }[];
  verse: { reference: string; text: string | null } | null;
}

/** The live Self-Sabotage Stopper. Scores stay in that tool; Two Hats records only that he used it. */
export const SELF_CHECK_URL = "https://sovgracekc.org/self-sabotage/";

/** The week's self-sabotage tests, from its "Also this week" line (the 🛡 items). Same rule as the worker. */
export function checksIn(touch: string | null | undefined): string[] {
  return (touch ?? "")
    .split(/\s*·\s*/)
    .filter((part) => part.includes("\u{1F6E1}"))
    .map((part) => part.replace(/\u{1F6E1}\uFE0F?/u, "").replace(/\btests?\b/gi, "").trim())
    .filter(Boolean);
}

export interface Mark {
  status: "done" | "known" | "again" | "answer";
  body: string | null;
  shared: boolean;
  at: string;
}

export interface HomeData {
  me: { person_id: string; first_name: string; last_name: string; role_title: string | null; own: boolean; viewer: "member" | "leader"; can_lead: boolean };
  church: { name: string; call_line: string | null; demo?: boolean };
  notes: Note[];
  brothers: Brother[];
  brother_of_the_day: string | null;
  wall: Post[];
  brother: PairedBrother | null;
  care: { week_of: string; this_week: number; weeks: number[]; entries: CareEntry[] };
  study: { current_week: number; set_by_pastor: boolean; marks: Record<string, Mark> };
}

export interface PairedBrother {
  person_id: string;
  first_name: string;
  last_name: string;
  path: string;
  latest: { id: string; kind: "prayer" | "win"; body: string; created_at: string; prayed: number; i_prayed: boolean } | null;
}

export interface CareEntry { id: string; who: string; note: string | null; day: string }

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
  line_messages: { id: string; kind: string; body: string; at: string }[];
  brother_id: string | null;
  care_this_week: number;
  care_four_weeks: number;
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

export interface LineMessage {
  id: string;
  person_id: string;
  name: string;
  kind: string;
  body: string;
  at: string;
}

export interface LeadData {
  men: LeadMan[];
  sent: Sent[];
  drafts: Draft[];
  messages: LineMessage[];
}

export type SendType = "assignment" | "devotional" | "announcement" | "todo";

let contentPromise: Promise<Content> | null = null;

export const home = {
  load: (path: string) => call<HomeData>(`/api/team/home?path=${encodeURIComponent(path)}`),
  content: () => (contentPromise ??= call<Content>("/api/team/content").catch((e) => { contentPromise = null; throw e; })),
  note: (item_id: string, kind: "seen" | "done" | "undone" | "reply", body?: string) => call<{ ok: true }>("/api/team/note", { item_id, kind, body }),
  played: (item_id: string) => call<{ ok: true }>("/api/team/played", { item_id }),
  post: (kind: Post["kind"], body: string, about_person_id: string | null, pastor_only: boolean) => call<{ ok: true }>("/api/team/wall", { kind, body, about_person_id, pastor_only }),
  pray: (post_id: string, on: boolean) => call<{ ok: true }>("/api/team/wall/pray", { post_id, on }),
  hide: (post_id: string) => call<{ ok: true }>("/api/team/wall/hide", { post_id }),
  mark: (key: string, status: Mark["status"] | "clear", body?: string, shared?: boolean) => call<{ ok: true }>("/api/team/study", { key, status, body, shared }),
  feedback: (week: number, answer: string) => call<{ feedback: ExamFeedback; left: number }>("/api/team/study/feedback", { week, answer }),
  lead: () => call<LeadData>("/api/team/lead"),
  feed: () => call<{ url: string | null; items: { id: string; title: string; seconds: number; at: string }[]; can_manage: boolean }>("/api/team/feed"),
  send: (note: { type: SendType; title: string; body?: string; scripture_ref?: string; media_url?: string; due_on?: string; to: string; draft?: boolean }) => call<{ id: string; draft: boolean }>("/api/team/lead/send", note),
  publish: (item_id: string) => call<{ ok: true }>("/api/team/lead/publish", { item_id }),
  discard: (item_id: string) => call<{ ok: true }>("/api/team/lead/discard", { item_id }),
  archive: (item_id: string) => call<{ ok: true }>("/api/team/lead/archive", { item_id }),
  care: (who: string, note?: string) => call<{ ok: true }>("/api/team/care", { who, note }),
  uncare: (id: string) => call<{ ok: true }>("/api/team/care/delete", { id }),
  profile: (person_id: string, edit: { role_title?: string | null; path_week?: number | null; brother_id?: string | null }) => call<{ ok: true }>("/api/team/lead/profile", { person_id, ...edit }),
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

const heardIds = new Set<string>();
let playLogOff = false;
/** The open demo records nothing, so it doesn't ask to (its team writes are refused). */
export const stopPlayLog = () => {
  playLogOff = true;
};
/** Record one web-player listen per clip per visit, and set the lock-screen title. */
export function heard(id: string, title: string) {
  nowPlaying(title);
  if (playLogOff || heardIds.has(id)) return;
  heardIds.add(id);
  home.played(id).catch((failure) => {
    // Refused here (a demo or a read-only view): stop asking for the rest of the visit.
    if (failure instanceof ApiError && failure.status === 403) playLogOff = true;
  });
}

// ---------- The week's rhythm: a coach, not a library ----------

export interface DriveDay { key: "mon" | "wed" | "fri"; day: string; lead: string; clips: AudioMeta[]; lessonId: string | null }
export interface Rhythm { week: number; drives: DriveDay[]; locus: { room: Room; locus: Locus } | null; question: string; brotherhood: string; shepherding: string }

const at = <T,>(list: T[], n: number): T | undefined => (list.length ? list[((n % list.length) + list.length) % list.length] : undefined);

/** Pull the week's exam question out of a lesson ("Here is the exam-style question for this week. ..."). */
export function examQuestion(lesson: Lesson | null): string | null {
  if (!lesson) return null;
  for (let i = lesson.paragraphs.length - 1; i >= 0; i--) {
    const m = /exam-style question[^.]*\.\s*(?:Practice it out loud\.\s*)?(.+)$/.exec(lesson.paragraphs[i]!);
    if (m) return m[1]!.trim();
  }
  return null;
}

export const ANY_WEEK_QUESTION = "In five sentences, explain what you studied this week to someone who has never heard it.";

/** One exam question per path week, the same on Today, Study and the feedback writer (worker/study-extras.ts matches this). */
export function weekQuestion(content: Content, n: number): string {
  return examQuestion(lessonFor(content, n)) ?? weekOf(content, n)?.week.prompt ?? ANY_WEEK_QUESTION;
}

const BROTHERHOOD = [
  "Pray for {b} by name on your drive, then send him one line saying you did.",
  "Send {b} one sentence about something God is doing in him that you've noticed.",
  "Ask {b} how his week at work is really going, and listen to the whole answer.",
  "Text {b} one win from your week, so he can rejoice with you.",
  "Call {b} for five minutes on the way home. Ask, \"How can I pray for you?\"",
  "Tell {b} something specific you saw him do well this week.",
  "Trade this week's exam question with {b}: you ask, he answers, then switch.",
  "Share a prayer request with {b}. Let him carry it with you.",
];

const SHEPHERDING = [
  "Call someone who has been missing on Sundays. No pressure, just let them know you noticed.",
  "After the service, ask one person, \"How can I pray for you this week?\" Then pray for them.",
  "Send a handwritten note to a widow, a shut-in, or someone who is grieving.",
  "Buy a coworker or neighbor lunch, and mostly listen.",
  "Check on a young mom or dad in the church. Ask what is hard right now.",
  "Visit or call someone who is sick, in the hospital, or recovering.",
  "Thank one of the church's quiet servants by name: nursery, setup, sound, meals.",
  "Pray through your care list or small group by name, one person at a time.",
];

/** This week's beats for a man on path week n. Same week, same plan, so brothers can talk about it. */
export function rhythmFor(content: Content, n: number, brotherName: string | null): Rhythm {
  const kind = (k: AudioMeta["kind"]) => content.audio.filter((a) => a.kind === k);
  const theology = kind("theology").slice().sort((a, b) => (a.week ?? 0) - (b.week ?? 0));
  const lesson = lessonFor(content, n);
  const lessonAudio = lesson ? audioFor(content, lesson.id) : null;
  let monday: AudioMeta[];
  let mondayLead: string;
  if (lessonAudio) {
    monday = [lessonAudio];
    mondayLead = `This week's theology, week ${n} on your path.`;
  } else if (n < (theology[0]?.week ?? 6)) {
    monday = [n === 1 ? at(kind("episode"), 0) : at(kind("leadership"), n + 3), at(kind("devotional"), n)].filter((a): a is AudioMeta => !!a);
    mondayLead = n === 1 ? "To start the week: the Two Hats episode, then a short devotional." : "To start the week: a word on leading, then a short devotional. Theology starts in week 6.";
  } else {
    monday = [at(theology, n)].filter((a): a is AudioMeta => !!a);
    mondayLead = "Review a theology lesson. Hearing it twice is how it sticks.";
  }
  const drives: DriveDay[] = [
    { key: "mon", day: "Monday", lead: mondayLead, clips: monday, lessonId: lessonAudio ? lesson!.id : monday[0]?.kind === "theology" ? monday[0].id : null },
    { key: "wed", day: "Wednesday", lead: "Leadership for the man who works Monday and shepherds Sunday.", clips: [at(kind("leadership"), n), at(kind("devotional"), n + 2)].filter((a): a is AudioMeta => !!a), lessonId: null },
    { key: "fri", day: "Friday", lead: "For the brotherhood: how we love one another.", clips: [at(kind("brotherhood"), n), at(kind("devotional"), n + 4)].filter((a): a is AudioMeta => !!a), lessonId: null },
  ];
  const loci = content.palace.rooms.flatMap((room) => room.loci.map((locus) => ({ room, locus })));
  const question = weekQuestion(content, n);
  const b = brotherName ?? "a brother";
  return {
    week: n,
    drives,
    locus: at(loci, n - 1) ?? null,
    question,
    brotherhood: at(BROTHERHOOD, n - 1)!.replace(/\{b\}/g, b),
    shepherding: at(SHEPHERDING, n - 1)!,
  };
}
