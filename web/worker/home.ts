// The men's home base: notes and assignments from the pastor, the brotherhood wall, study marks on the
// ordination path, and the leader's side (send, see the team, set roles). Everything goes through the
// service client, scoped to the viewer's church; a man only ever writes rows as himself.
import { serviceClient, type ServiceClient } from "@two-hats/shared/supabase";
import { demoChurchId } from "@two-hats/shared/identity";
import { TeamRefusal, type TeamEnv, type TeamMan, type Viewer } from "./team";
import { recordPageVisit, recordUsage } from "./activity";
import curriculum from "./content/curriculum.json";

export interface HomeEnv extends TeamEnv {
  /** The church's call-in line, E.164. Shown as a tap-to-call button. */
  CALL_LINE_NUMBER?: string;
}

export const CONTENT = curriculum;
const LAST_WEEK = 104;
/** Weeks whose "Also this week" line names a self-sabotage test (the 🛡 items). */
const checkWeeks = new Set(
  (curriculum.path as { weeks: { from: number; to: number; touch?: string }[] }[])
    .flatMap((p) => p.weeks)
    .filter((w) => (w.touch ?? "").includes("\u{1F6E1}"))
    .flatMap((w) => Array.from({ length: w.to - w.from + 1 }, (_, i) => w.from + i)),
);

type Db = ServiceClient;
const fail = (what: string, error: { code?: string } | null) => {
  if (error) throw new Error(`${what} failed (${error.code ?? "unknown"}).`);
};

/** The person a viewer acts as. A leader not on the call line still acts as himself. */
export function actorId(viewer: Viewer): string {
  if (viewer.kind === "member") return viewer.man.person_id;
  return viewer.man?.person_id ?? viewer.props.person_id;
}

const fullName = (m: { first_name: string; last_name: string }) => `${m.first_name} ${m.last_name}`.trim();

/** One brother a day to pray for, in a steady rotation that skips the man himself. */
export function brotherOfTheDay(men: { person_id: string }[], self: string, now = Date.now()): string | null {
  const others = men.filter((m) => m.person_id !== self).map((m) => m.person_id).sort();
  if (!others.length) return null;
  const day = Math.floor((now - 6 * 3_600_000) / 86_400_000); // Central-ish day boundary
  return others[day % others.length]!;
}

/** The first week of the path he hasn't marked done, unless his pastor set where he is. */
export function currentWeek(done: Set<number>, override: number | null | undefined): number {
  if (override && override >= 1 && override <= LAST_WEEK) return override;
  for (let w = 1; w <= LAST_WEEK; w++) if (!done.has(w)) return w;
  return LAST_WEEK;
}

interface ProfileRow { person_id: string; role_title: string | null; path_week: number | null; last_seen_at: string | null; brother_id: string | null }
interface ItemRow { id: string; type: string; title: string; body: string | null; scripture_ref: string | null; media_url: string | null; due_at: string | null; created_at: string; approved_at: string | null; status: string; source_note: string | null }
interface EventRow { item_id: string; person_id: string; kind: string; body: string | null; at: string }
interface PostRow { id: string; person_id: string; kind: string; body: string; about_person_id: string | null; pastor_only: boolean; hidden: boolean; created_at: string }
interface MarkRow { person_id: string; key: string; status: string; body: string | null; shared: boolean; updated_at: string }

async function profiles(db: Db, churchId: string): Promise<Map<string, ProfileRow>> {
  const { data, error } = await db.from("team_profiles").select("person_id,role_title,path_week,last_seen_at,brother_id").eq("church_id", churchId).limit(500);
  fail("Profiles read", error);
  return new Map(((data ?? []) as ProfileRow[]).map((p) => [p.person_id, p]));
}

interface TargetRow { item_id: string; person_id: string | null; all_members: boolean; team_id: string | null }

/** Who each team in these targets reaches, so a team note goes to that team and no one else. */
async function teamReach(db: Db, targets: TargetRow[]): Promise<Map<string, Set<string>>> {
  const teamIds = [...new Set(targets.map((t) => t.team_id).filter((t): t is string => !!t))];
  const reach = new Map<string, Set<string>>();
  if (!teamIds.length) return reach;
  const { data, error } = await db.from("team_members").select("team_id,person_id").in("team_id", teamIds).limit(5000);
  fail("Team members read", error);
  for (const row of (data ?? []) as { team_id: string; person_id: string }[]) {
    if (!reach.has(row.team_id)) reach.set(row.team_id, new Set());
    reach.get(row.team_id)!.add(row.person_id);
  }
  return reach;
}

const reaches = (targets: TargetRow[], reach: Map<string, Set<string>>, itemId: string, personId: string) =>
  targets.some((t) => t.item_id === itemId && (t.all_members || t.person_id === personId || (!!t.team_id && !!reach.get(t.team_id)?.has(personId))));

async function targetsOf(db: Db, ids: string[]): Promise<TargetRow[]> {
  if (!ids.length) return [];
  const { data, error } = await db.from("item_targets").select("item_id,person_id,all_members,team_id").in("item_id", ids).limit(5000);
  fail("Targets read", error);
  return (data ?? []) as TargetRow[];
}

/** Published items aimed at this man: by name, at everyone, or at a team he's on. Read from his church only. */
async function itemsFor(db: Db, churchId: string, personId: string): Promise<ItemRow[]> {
  const { data, error } = await db
    .from("items")
    .select("id,type,title,body,scripture_ref,media_url,due_at,created_at,approved_at,status,source_note")
    .eq("church_id", churchId)
    .eq("status", "published")
    .order("created_at", { ascending: false })
    .limit(200);
  fail("Items read", error);
  const items = (data ?? []) as ItemRow[];
  const targets = await targetsOf(db, items.map((i) => i.id));
  const reach = await teamReach(db, targets);
  return items.filter((i) => reaches(targets, reach, i.id, personId)).slice(0, 60);
}

async function eventsOf(db: Db, churchId: string, personId: string | null, itemIds: string[]): Promise<EventRow[]> {
  if (!itemIds.length) return [];
  let q = db.from("item_events").select("item_id,person_id,kind,body,at").eq("church_id", churchId).in("item_id", itemIds.slice(0, 300));
  if (personId) q = q.eq("person_id", personId);
  const { data, error } = await q.order("at", { ascending: true }).limit(2000);
  fail("Events read", error);
  return (data ?? []) as EventRow[];
}

function itemState(events: EventRow[], itemId: string, personId: string) {
  let done = false;
  let seen = false;
  const replies: { body: string; at: string }[] = [];
  for (const e of events) {
    if (e.item_id !== itemId || e.person_id !== personId) continue;
    if (e.kind === "done") done = true;
    if (e.kind === "undone") done = false;
    if (e.kind === "seen") seen = true;
    if (e.kind === "reply" && e.body) replies.push({ body: e.body, at: e.at });
  }
  return { done, seen, replies };
}

async function marksOf(db: Db, churchId: string, personId: string | null): Promise<MarkRow[]> {
  let q = db.from("study_marks").select("person_id,key,status,body,shared,updated_at").eq("church_id", churchId);
  if (personId) q = q.eq("person_id", personId);
  const { data, error } = await q.limit(5000);
  fail("Study read", error);
  return (data ?? []) as MarkRow[];
}

const weeksDone = (marks: MarkRow[]) => new Set(marks.filter((m) => m.key.startsWith("week:") && m.status === "done").map((m) => Number(m.key.slice(5))));

async function wall(db: Db, viewer: Viewer, r: { church_id: string; men: TeamMan[] }, self: string) {
  const { data, error } = await db
    .from("brotherhood_posts")
    .select("id,person_id,kind,body,about_person_id,pastor_only,hidden,created_at")
    .eq("church_id", r.church_id)
    .eq("hidden", false)
    .order("created_at", { ascending: false })
    .limit(80);
  fail("Wall read", error);
  const leader = viewer.kind === "leader";
  // A pastor-only request is seen by its author and the leaders, and no one else.
  const posts = ((data ?? []) as PostRow[]).filter((p) => !p.pastor_only || leader || p.person_id === self);
  const ids = posts.map((p) => p.id);
  const prayed = new Map<string, Set<string>>();
  if (ids.length) {
    const { data: rows, error: failed } = await db.from("brotherhood_prayers").select("post_id,person_id").eq("church_id", r.church_id).in("post_id", ids).limit(5000);
    fail("Prayers read", failed);
    for (const row of (rows ?? []) as { post_id: string; person_id: string }[]) {
      if (!prayed.has(row.post_id)) prayed.set(row.post_id, new Set());
      prayed.get(row.post_id)!.add(row.person_id);
    }
  }
  const nameOf = (id: string | null) => {
    const man = id ? r.men.find((m) => m.person_id === id) : undefined;
    return man ? fullName(man) : id ? "A brother" : null;
  };
  return posts.slice(0, 50).map((p) => ({
    id: p.id,
    kind: p.kind,
    body: p.body,
    author_id: p.person_id,
    author: nameOf(p.person_id),
    about_id: p.about_person_id,
    about: nameOf(p.about_person_id),
    pastor_only: p.pastor_only,
    created_at: p.created_at,
    prayed: prayed.get(p.id)?.size ?? 0,
    i_prayed: prayed.get(p.id)?.has(self) ?? false,
    mine: p.person_id === self,
  }));
}

/** Everything a man's home page shows, for the man whose page it is. Actions are always the viewer's own. */
export async function homeView(env: HomeEnv, viewer: Viewer, page: TeamMan) {
  const db = serviceClient(env);
  const r = viewer.r;
  const self = actorId(viewer);
  const own = page.person_id === self;
  // Only a man's own visit counts as his last visit.
  if (own) {
    const { error } = await db.from("team_profiles").upsert({ church_id: r.church_id, person_id: self, last_seen_at: new Date().toISOString() }, { onConflict: "church_id,person_id" });
    if (error) console.error("last seen failed", error.code);
    await recordPageVisit(env, r.church_id, self);
  }
  const [profs, items, marks] = await Promise.all([profiles(db, r.church_id), itemsFor(db, r.church_id, page.person_id), marksOf(db, r.church_id, page.person_id)]);
  const events = await eventsOf(db, r.church_id, page.person_id, items.map((i) => i.id));
  const done = weeksDone(marks);
  const profile = profs.get(page.person_id);
  // Only a leader gets the links: a man can open his own page and no other.
  const brothers = r.men.map((m) => ({ person_id: m.person_id, first_name: m.first_name, last_name: m.last_name, role_title: profs.get(m.person_id)?.role_title ?? null, me: m.person_id === page.person_id, ...(viewer.kind === "leader" ? { path: `/${r.church_slug}/${m.handle}` } : {}) }));
  const posts = await wall(db, viewer, r, self);
  const pair = r.men.find((m) => m.person_id === profile?.brother_id && m.person_id !== page.person_id);
  const latest = pair ? posts.find((p) => p.author_id === pair.person_id && (p.kind === "prayer" || p.kind === "win") && !p.pastor_only) : undefined;
  const today = chicagoDay();
  const monday = weekStartOf(today);
  const care = await careOf(db, r.church_id, page.person_id, addDays(monday, -49));
  return {
    me: {
      person_id: page.person_id,
      first_name: page.first_name,
      last_name: page.last_name,
      role_title: profile?.role_title ?? null,
      own,
      viewer: viewer.kind,
      can_lead: viewer.kind === "leader",
    },
    church: { name: r.church_name, call_line: env.CALL_LINE_NUMBER?.trim() || null, demo: r.church_id === demoChurchId(env) },
    notes: items.map((i) => ({
      id: i.id,
      type: i.type,
      title: i.title,
      body: i.body,
      scripture_ref: i.scripture_ref,
      media_url: i.media_url,
      due_at: i.due_at,
      sent_at: i.approved_at ?? i.created_at,
      ...itemState(events, i.id, page.person_id),
    })),
    brothers,
    brother_of_the_day: brotherOfTheDay(r.men, page.person_id),
    wall: posts,
    brother: pair
      ? {
          person_id: pair.person_id,
          first_name: pair.first_name,
          last_name: pair.last_name,
          path: `/${r.church_slug}/${pair.handle}`,
          latest: latest ? { id: latest.id, kind: latest.kind, body: latest.body, created_at: latest.created_at, prayed: latest.prayed, i_prayed: latest.i_prayed } : null,
        }
      : null,
    care: {
      week_of: monday,
      this_week: care.filter((c) => c.day >= monday).length,
      weeks: [0, 1, 2, 3].map((i) => care.filter((c) => c.day >= addDays(monday, -7 * i) && c.day < addDays(monday, 7 - 7 * i)).length),
      entries: care.slice(0, 20).map((c) => ({ id: c.id, who: c.who, note: c.note, day: c.day })),
    },
    study: {
      current_week: currentWeek(done, profile?.path_week),
      set_by_pastor: !!profile?.path_week,
      // Another viewer (the pastor) never gets the words of an unshared answer or a phone practice.
      marks: Object.fromEntries(marks.map((m) => [m.key, { status: m.status, body: own || m.shared ? m.body : null, shared: m.shared, at: m.updated_at }])),
    },
  };
}

async function visibleItem(db: Db, churchId: string, personId: string, itemId: string) {
  const items = await itemsFor(db, churchId, personId);
  const item = items.find((i) => i.id === itemId);
  if (!item) throw new TeamRefusal(404, "That note wasn't found.");
  return item;
}

export interface NoteAction { item_id: string; kind: "seen" | "done" | "undone" | "reply"; body?: string }

export async function noteAction(env: HomeEnv, viewer: Viewer, action: NoteAction) {
  const db = serviceClient(env);
  const self = actorId(viewer);
  await visibleItem(db, viewer.r.church_id, self, action.item_id);
  const body = action.kind === "reply" ? (action.body ?? "").trim() : null;
  if (action.kind === "reply" && (!body || body.length > 2000)) throw new TeamRefusal(400, "Write a short reply first, under 2,000 characters.");
  const { error } = await db.from("item_events").insert({ church_id: viewer.r.church_id, item_id: action.item_id, person_id: self, kind: action.kind, body });
  fail("Event write", error);
  return { ok: true };
}

export interface WallPost { kind: "cheer" | "prayer" | "win"; body: string; about_person_id?: string | null; pastor_only?: boolean }

export async function postToWall(env: HomeEnv, viewer: Viewer, post: WallPost) {
  const db = serviceClient(env);
  const self = actorId(viewer);
  const body = post.body.trim();
  if (!body || body.length > 1000) throw new TeamRefusal(400, "Write a few words first, under 1,000 characters.");
  const about = post.kind === "cheer" ? post.about_person_id ?? null : null;
  if (post.kind === "cheer" && (!about || about === self || !viewer.r.men.some((m) => m.person_id === about))) throw new TeamRefusal(400, "Pick the brother you're cheering for.");
  const key = `th:wall-count:${self}:${Math.floor(Date.now() / 3_600_000)}`;
  const used = Number((await env.OAUTH_KV.get(key)) ?? 0);
  if (used >= 30) throw new TeamRefusal(429, "That's a lot of posts for one hour. Try again a little later.");
  await env.OAUTH_KV.put(key, String(used + 1), { expirationTtl: 3_700 });
  const { error } = await db.from("brotherhood_posts").insert({
    church_id: viewer.r.church_id,
    person_id: self,
    kind: post.kind,
    body,
    about_person_id: about,
    pastor_only: post.kind === "prayer" && !!post.pastor_only,
  });
  fail("Post write", error);
  return { ok: true };
}

async function postFor(db: Db, viewer: Viewer, postId: string) {
  const { data, error } = await db.from("brotherhood_posts").select("id,person_id,pastor_only,hidden").eq("church_id", viewer.r.church_id).eq("id", postId).limit(1);
  fail("Post read", error);
  const post = (data ?? [])[0] as { id: string; person_id: string; pastor_only: boolean; hidden: boolean } | undefined;
  const self = actorId(viewer);
  if (!post || post.hidden || (post.pastor_only && viewer.kind !== "leader" && post.person_id !== self)) throw new TeamRefusal(404, "That post wasn't found.");
  return post;
}

export async function prayed(env: HomeEnv, viewer: Viewer, postId: string, on: boolean) {
  const db = serviceClient(env);
  await postFor(db, viewer, postId);
  const self = actorId(viewer);
  const { error } = on
    ? await db.from("brotherhood_prayers").upsert({ church_id: viewer.r.church_id, post_id: postId, person_id: self }, { onConflict: "post_id,person_id" })
    : await db.from("brotherhood_prayers").delete().eq("post_id", postId).eq("person_id", self);
  fail("Prayer write", error);
  return { ok: true };
}

/** The author can take his own post down; a leader can take any down. */
export async function hidePost(env: HomeEnv, viewer: Viewer, postId: string) {
  const db = serviceClient(env);
  const post = await postFor(db, viewer, postId);
  if (viewer.kind !== "leader" && post.person_id !== actorId(viewer)) throw new TeamRefusal(403, "Only the man who posted it, or the pastor, can take it down.");
  const { error } = await db.from("brotherhood_posts").update({ hidden: true }).eq("church_id", viewer.r.church_id).eq("id", postId);
  fail("Post hide", error);
  return { ok: true };
}

const LOCUS_IDS = new Set(CONTENT.palace.rooms.flatMap((room) => room.loci.map((l) => l.id)));

export interface StudyMark { key: string; status: "done" | "known" | "again" | "answer" | "clear"; body?: string; shared?: boolean }

export async function markStudy(env: HomeEnv, viewer: Viewer, mark: StudyMark) {
  const db = serviceClient(env);
  const self = actorId(viewer);
  const [kind, id] = mark.key.split(":");
  const week = Number(id);
  const validWeek = (kind === "week" || kind === "answer" || kind === "check") && Number.isInteger(week) && week >= 1 && week <= LAST_WEEK;
  const validLocus = kind === "locus" && LOCUS_IDS.has(id ?? "");
  const beat = kind === "rhythm" ? /^(\d{1,3})-(mon|wed|fri|bro)$/.exec(id ?? "") : null;
  const validBeat = !!beat && Number(beat[1]) >= 1 && Number(beat[1]) <= LAST_WEEK;
  if (!validWeek && !validLocus && !validBeat) throw new TeamRefusal(400, "That isn't a step on the path.");
  if (kind === "check" && !checkWeeks.has(week)) throw new TeamRefusal(400, "That week has no self-sabotage check.");
  if (mark.status === "clear") {
    const { error } = await db.from("study_marks").delete().eq("church_id", viewer.r.church_id).eq("person_id", self).eq("key", mark.key);
    fail("Study clear", error);
    return { ok: true };
  }
  const fits = ((kind === "week" || kind === "rhythm" || kind === "check") && mark.status === "done") || (kind === "locus" && (mark.status === "known" || mark.status === "again")) || (kind === "answer" && mark.status === "answer");
  if (!fits) throw new TeamRefusal(400, "That mark doesn't fit that step.");
  const body = kind === "answer" ? (mark.body ?? "").trim() : null;
  if (kind === "answer" && (!body || body.length > 6000)) throw new TeamRefusal(400, "Write your answer first, under 6,000 characters.");
  const { error } = await db.from("study_marks").upsert(
    { church_id: viewer.r.church_id, person_id: self, key: mark.key, status: mark.status, body, shared: kind === "answer" && !!mark.shared, updated_at: new Date().toISOString() },
    { onConflict: "church_id,person_id,key" },
  );
  fail("Study write", error);
  // The leader's Activity shows only that a check was used. Scores live in the check tool, never here.
  if (kind === "check") await recordUsage(env, viewer.r.church_id, self, "Self check");
  return { ok: true };
}

// ---------- The week's rhythm, and the shepherding log ----------

/** Today's date at the church (Central time), as YYYY-MM-DD. */
export function chicagoDay(at = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
/** The Monday that starts this day's week. */
export function weekStartOf(day: string): string {
  const dow = (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(day, -dow);
}

interface CareRow { id: string; person_id: string; who: string; note: string | null; day: string }

async function careOf(db: Db, churchId: string, personId: string | null, since: string): Promise<CareRow[]> {
  let q = db.from("care_log").select("id,person_id,who,note,day").eq("church_id", churchId).gte("day", since);
  if (personId) q = q.eq("person_id", personId);
  const { data, error } = await q.order("day", { ascending: false }).limit(2000);
  fail("Care read", error);
  return (data ?? []) as CareRow[];
}

// A first name or initials, nothing more: "Ruth", "J.D.", "Ruth K.".
const CARE_WHO = /^\p{L}[\p{L}'.-]{0,19}(?: \p{L}\.?)?$/u;
const CARE_PER_WEEK = 40;

export interface CareEntry { who: string; note?: string }

/** Ten seconds: who he cared for. Private to him and his pastor; the Lead tab shows counts only. */
export async function logCare(env: HomeEnv, viewer: Viewer, entry: CareEntry) {
  const db = serviceClient(env);
  const self = actorId(viewer);
  const who = entry.who.trim().replace(/\s+/g, " ");
  if (!CARE_WHO.test(who)) throw new TeamRefusal(400, "Just a first name or initials, please.");
  const note = (entry.note ?? "").trim();
  if (note.length > 280) throw new TeamRefusal(400, "Keep the note short, under 280 characters.");
  const day = chicagoDay();
  const already = await careOf(db, viewer.r.church_id, self, weekStartOf(day));
  if (already.length >= CARE_PER_WEEK) throw new TeamRefusal(429, "That's a full week of care. Thank you. Rest a little.");
  const { error } = await db.from("care_log").insert({ church_id: viewer.r.church_id, person_id: self, who, note: note || null, day });
  fail("Care write", error);
  return { ok: true };
}

export async function removeCare(env: HomeEnv, viewer: Viewer, id: string) {
  const { data, error } = await serviceClient(env).from("care_log").delete().eq("church_id", viewer.r.church_id).eq("person_id", actorId(viewer)).eq("id", id).select("id");
  fail("Care delete", error);
  if (!(data ?? []).length) throw new TeamRefusal(404, "That entry wasn't found.");
  return { ok: true };
}

// ---------- The leader's side ----------

function requireLeading(viewer: Viewer) {
  if (viewer.kind !== "leader") throw new TeamRefusal(403, "Only the pastor can do that.");
  return viewer;
}

export async function leadView(env: HomeEnv, viewer: Viewer) {
  requireLeading(viewer);
  const db = serviceClient(env);
  const r = viewer.r;
  const self = actorId(viewer);
  const monday = weekStartOf(chicagoDay());
  const [profs, marks, care] = await Promise.all([profiles(db, r.church_id), marksOf(db, r.church_id, null), careOf(db, r.church_id, null, addDays(monday, -21))]);
  const { data: itemRows, error } = await db
    .from("items")
    .select("id,type,title,body,scripture_ref,media_url,due_at,created_at,approved_at,status,source_note")
    .eq("church_id", r.church_id)
    .eq("status", "published")
    .order("created_at", { ascending: false })
    .limit(40);
  fail("Sent read", error);
  const items = (itemRows ?? []) as ItemRow[];
  const ids = items.map((i) => i.id);
  const events = await eventsOf(db, r.church_id, null, ids);
  const { data: draftRows, error: draftsFailed } = await db
    .from("items")
    .select("id,type,title,body,scripture_ref,media_url,due_at,created_at,approved_at,status,source_note")
    .eq("church_id", r.church_id)
    .eq("status", "draft")
    .eq("source_note", DRAFT_NOTE)
    .order("created_at", { ascending: false })
    .limit(20);
  fail("Drafts read", draftsFailed);
  const drafts = (draftRows ?? []) as ItemRow[];
  const targets = await targetsOf(db, [...ids, ...drafts.map((d) => d.id)]);
  const reach = await teamReach(db, targets);
  const { data: teamRows, error: teamsFailed } = await db.from("teams").select("id,name").eq("church_id", r.church_id).limit(200);
  fail("Teams read", teamsFailed);
  const teamName = new Map(((teamRows ?? []) as { id: string; name: string }[]).map((t) => [t.id, t.name]));
  const audienceOf = (itemId: string) => {
    const t = targets.filter((x) => x.item_id === itemId);
    return t.some((x) => x.all_members) ? "Everyone" : t.map((x) => (x.person_id ? r.men.find((m) => m.person_id === x.person_id)?.first_name ?? "One man" : teamName.get(x.team_id ?? "") ?? "A team")).join(", ") || "No one";
  };
  const { data: postRows, error: postsFailed } = await db
    .from("brotherhood_posts")
    .select("id,person_id,kind,body,about_person_id,pastor_only,hidden,created_at")
    .eq("church_id", r.church_id)
    .eq("pastor_only", true)
    .eq("hidden", false)
    .order("created_at", { ascending: false })
    .limit(30);
  fail("Requests read", postsFailed);
  const pastorOnly = (postRows ?? []) as PostRow[];
  const { data: voiceRows, error: voiceFailed } = await db
    .from("inbox_items")
    .select("id,person_id,kind,summary,body,extracted_text,created_at")
    .eq("church_id", r.church_id)
    .eq("item_type", "voice")
    .order("created_at", { ascending: false })
    .limit(50);
  fail("Messages read", voiceFailed);
  type VoiceRow = { id: string; person_id: string | null; kind: string | null; summary: string | null; body: string | null; extracted_text: string | null; created_at: string };
  const voice = (voiceRows ?? []) as VoiceRow[];
  const messageBody = (row: VoiceRow) => (row.extracted_text || row.body || "Long message, transcript not ready").trim();
  const aimedAt = (itemId: string, personId: string) => reaches(targets, reach, itemId, personId);
  const men = r.men.map((m) => {
    const mine = marks.filter((k) => k.person_id === m.person_id);
    const done = weeksDone(mine);
    const theirs = items.filter((i) => aimedAt(i.id, m.person_id));
    const states = theirs.map((i) => ({ item: i, ...itemState(events, i.id, m.person_id) }));
    return {
      person_id: m.person_id,
      name: fullName(m),
      first_name: m.first_name,
      path: `/${r.church_slug}/${m.handle}`,
      role_title: profs.get(m.person_id)?.role_title ?? null,
      path_week: profs.get(m.person_id)?.path_week ?? null,
      last_seen_at: profs.get(m.person_id)?.last_seen_at ?? null,
      current_week: currentWeek(done, profs.get(m.person_id)?.path_week),
      weeks_done: done.size,
      brother_id: profs.get(m.person_id)?.brother_id ?? null,
      // Counts only on the Lead tab. The names live on his own page (he and his pastor can open it).
      care_this_week: care.filter((c) => c.person_id === m.person_id && c.day >= monday).length,
      care_four_weeks: care.filter((c) => c.person_id === m.person_id).length,
      palace_known: mine.filter((k) => k.key.startsWith("locus:") && k.status === "known").length,
      notes_total: theirs.length,
      notes_done: states.filter((s) => s.done).length,
      replies: states.flatMap((s) => s.replies.map((rep) => ({ title: s.item.title, body: rep.body, at: rep.at }))).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5),
      shared_answers: mine.filter((k) => k.key.startsWith("answer:") && k.shared && k.body).map((k) => ({ week: Number(k.key.slice(7)), body: k.body!, at: k.updated_at })).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 5),
      pastor_prayers: pastorOnly.filter((p) => p.person_id === m.person_id).map((p) => ({ id: p.id, body: p.body, at: p.created_at })).slice(0, 5),
      line_messages: voice.filter((v) => v.person_id === m.person_id).map((v) => ({ id: v.id, kind: v.kind || "other", body: messageBody(v), at: v.created_at })).slice(0, 5),
      me: m.person_id === self,
    };
  });
  const sent = items.map((i) => {
    const audience = audienceOf(i.id);
    const reached = r.men.filter((m) => aimedAt(i.id, m.person_id));
    return {
      id: i.id,
      type: i.type,
      title: i.title,
      sent_at: i.approved_at ?? i.created_at,
      due_at: i.due_at,
      audience,
      done: reached.filter((m) => itemState(events, i.id, m.person_id).done).length,
      seen: reached.filter((m) => itemState(events, i.id, m.person_id).seen).length,
      of: reached.length,
      replies: events.filter((e) => e.item_id === i.id && e.kind === "reply").length,
    };
  });
  const draftList = drafts.map((d) => ({
    id: d.id,
    type: d.type,
    title: d.title,
    body: d.body,
    scripture_ref: d.scripture_ref,
    media_url: d.media_url,
    due_at: d.due_at,
    saved_at: d.created_at,
    audience: audienceOf(d.id),
  }));
  // A message from someone not on the call-line roster (the demo line's guest caller) shows that
  // person's name from the same church, instead of "A brother".
  const strangers = [...new Set(voice.map((v) => v.person_id).filter((id): id is string => Boolean(id) && !r.men.some((m) => m.person_id === id)))];
  const otherNames = new Map<string, string>();
  if (strangers.length) {
    const { data: others } = await db.from("people").select("id,first_name,last_name").eq("church_id", r.church_id).in("id", strangers.slice(0, 50));
    for (const p of (others ?? []) as { id: string; first_name: string | null; last_name: string | null }[]) {
      const name = `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim();
      if (name) otherNames.set(p.id, name);
    }
  }
  const messages = voice.slice(0, 20).map((v) => {
    const man = r.men.find((m) => m.person_id === v.person_id);
    return {
      id: v.id,
      person_id: v.person_id ?? "",
      name: man ? fullName(man) : otherNames.get(v.person_id ?? "") ?? (v.kind === "pass_along" ? "Unknown caller" : "A brother"),
      kind: v.kind || "other",
      body: messageBody(v),
      at: v.created_at,
    };
  });
  return { men, sent, drafts: draftList, messages };
}

export interface SendNote { type: "assignment" | "devotional" | "announcement" | "todo"; title: string; body?: string; scripture_ref?: string; media_url?: string; due_on?: string; to: string; draft?: boolean }

const SENT_NOTE = "Sent from the team page";
const DRAFT_NOTE = "Saved on the team page";

/** The pastor writing it himself is the approval: it publishes straight to the men he picks. */
export async function sendNote(env: HomeEnv, viewer: Viewer, note: SendNote) {
  const leader = requireLeading(viewer);
  const db = serviceClient(env);
  const title = note.title.trim();
  if (!title || title.length > 140) throw new TeamRefusal(400, "Give it a short title, under 140 characters.");
  const body = (note.body ?? "").trim();
  if (body.length > 8000) throw new TeamRefusal(400, "Keep it under 8,000 characters.");
  const media = (note.media_url ?? "").trim();
  if (media && !/^https:\/\/[^\s]{3,500}$/.test(media)) throw new TeamRefusal(400, "A link has to start with https://.");
  const due = (note.due_on ?? "").trim();
  if (due && (!/^\d{4}-\d{2}-\d{2}$/.test(due) || due < "2025-01-01" || due > "2028-12-31")) throw new TeamRefusal(400, "That due date wasn't valid.");
  const to = note.to === "all" ? null : leader.r.men.find((m) => m.person_id === note.to);
  if (note.to !== "all" && !to) throw new TeamRefusal(400, "Pick who it goes to.");
  const author = leader.props.person_id;
  const now = new Date().toISOString();
  const { data, error } = await db
    .from("items")
    .insert({
      church_id: leader.r.church_id,
      type: note.type,
      title,
      body: body || null,
      scripture_ref: (note.scripture_ref ?? "").trim().slice(0, 200) || null,
      media_url: media || null,
      due_at: due ? `${due}T18:00:00.000Z` : null,
      status: note.draft ? "draft" : "published",
      ai_generated: false,
      source_note: note.draft ? DRAFT_NOTE : SENT_NOTE,
      created_by: author,
      approved_by: note.draft ? null : author,
      approved_at: note.draft ? null : now,
    })
    .select("id");
  fail("Send", error);
  const id = ((data ?? [])[0] as { id: string } | undefined)?.id;
  if (!id) throw new Error("Send failed (no row).");
  const { error: targetFailed } = await db.from("item_targets").insert(to ? { item_id: id, person_id: to.person_id } : { item_id: id, all_members: true });
  if (targetFailed) {
    await db.from("items").delete().eq("id", id);
    fail("Send audience", targetFailed);
  }
  return { id, draft: !!note.draft };
}

/** A draft saved on the team page goes out exactly as saved, to the men it was saved for. */
export async function publishDraft(env: HomeEnv, viewer: Viewer, itemId: string) {
  const leader = requireLeading(viewer);
  const { data, error } = await serviceClient(env)
    .from("items")
    .update({ status: "published", source_note: SENT_NOTE, approved_by: leader.props.person_id, approved_at: new Date().toISOString() })
    .eq("church_id", leader.r.church_id)
    .eq("id", itemId)
    .eq("status", "draft")
    .eq("source_note", DRAFT_NOTE)
    .select("id");
  fail("Publish", error);
  if (!(data ?? []).length) throw new TeamRefusal(404, "That draft wasn't found.");
  return { ok: true };
}

export async function discardDraft(env: HomeEnv, viewer: Viewer, itemId: string) {
  const leader = requireLeading(viewer);
  const { data, error } = await serviceClient(env)
    .from("items")
    .update({ status: "discarded" })
    .eq("church_id", leader.r.church_id)
    .eq("id", itemId)
    .eq("status", "draft")
    .eq("source_note", DRAFT_NOTE)
    .select("id");
  fail("Discard", error);
  if (!(data ?? []).length) throw new TeamRefusal(404, "That draft wasn't found.");
  return { ok: true };
}

export async function archiveNote(env: HomeEnv, viewer: Viewer, itemId: string) {
  const leader = requireLeading(viewer);
  const db = serviceClient(env);
  const { data, error } = await db.from("items").update({ status: "archived" }).eq("church_id", leader.r.church_id).eq("id", itemId).select("id");
  fail("Archive", error);
  if (!(data ?? []).length) throw new TeamRefusal(404, "That note wasn't found.");
  return { ok: true };
}

export interface ProfileEdit { person_id: string; role_title?: string | null; path_week?: number | null; brother_id?: string | null }

export async function editProfile(env: HomeEnv, viewer: Viewer, edit: ProfileEdit) {
  const leader = requireLeading(viewer);
  if (!leader.r.men.some((m) => m.person_id === edit.person_id)) throw new TeamRefusal(404, "That man isn't on the team.");
  const row: Record<string, unknown> = { church_id: leader.r.church_id, person_id: edit.person_id, updated_at: new Date().toISOString() };
  if (edit.role_title !== undefined) {
    const role = (edit.role_title ?? "").trim();
    if (role.length > 80) throw new TeamRefusal(400, "Keep the role under 80 characters.");
    row.role_title = role || null;
  }
  if (edit.path_week !== undefined) {
    if (edit.path_week !== null && !(Number.isInteger(edit.path_week) && edit.path_week >= 1 && edit.path_week <= LAST_WEEK)) throw new TeamRefusal(400, "Pick a week from 1 to 104.");
    row.path_week = edit.path_week;
  }
  const db = serviceClient(env);
  const b = edit.brother_id;
  if (b !== undefined && b !== null && (b === edit.person_id || !leader.r.men.some((m) => m.person_id === b))) throw new TeamRefusal(400, "Pick one of the other men.");
  const { error } = await db.from("team_profiles").upsert(row, { onConflict: "church_id,person_id" });
  fail("Profile write", error);
  if (b !== undefined) {
    // Pairs are mutual: whoever was paired with either man is let go first, then the two are paired.
    const ids = b ? [edit.person_id, b] : [edit.person_id];
    const { error: cleared } = await db.from("team_profiles").update({ brother_id: null }).eq("church_id", leader.r.church_id).in("brother_id", ids);
    fail("Pair clear", cleared);
    const now = new Date().toISOString();
    const { error: mine } = await db.from("team_profiles").upsert({ church_id: leader.r.church_id, person_id: edit.person_id, brother_id: b, updated_at: now }, { onConflict: "church_id,person_id" });
    fail("Pair write", mine);
    if (b) {
      const { error: his } = await db.from("team_profiles").upsert({ church_id: leader.r.church_id, person_id: b, brother_id: edit.person_id, updated_at: now }, { onConflict: "church_id,person_id" });
      fail("Pair write", his);
    }
  }
  return { ok: true };
}
