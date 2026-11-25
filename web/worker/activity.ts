// The leader-only Activity page, and the writes that feed it. Counts and timestamps only:
// no bodies, transcripts, scores, or report text. A member who asks for this gets 403.

import { buildActivity, type ActivitySource, type ManActivity, type UsageEvent } from "@two-hats/shared/activity";
import { homePath } from "@two-hats/shared/team";
import { serviceClient, supabaseConfigured, type ServiceClient } from "@two-hats/shared/supabase";
import { weekRange } from "@two-hats/shared/views";
import { pageMan, TeamRefusal, type TeamEnv, type Viewer } from "./team";
import { recordUsage } from "./usage";
export { recordFeedHit, recordUsage } from "./usage";

const chicagoDay = (at = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const weekStartOf = (day: string) => addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));
const actorId = (viewer: Viewer) => (viewer.kind === "member" ? viewer.man.person_id : viewer.man?.person_id ?? viewer.props.person_id);

const DAY = 86_400_000;

export async function activityView(env: TeamEnv, viewer: Viewer, pathname: string): Promise<ManActivity> {
  if (viewer.kind !== "leader") throw new TeamRefusal(403, "Only the pastor can see a man's activity.");
  const man = pageMan(viewer, homePathOf(pathname));
  if (!supabaseConfigured(env)) throw new TeamRefusal(503, "Activity isn't available right now.");
  const db = serviceClient(env);
  const src = await loadSource(db, viewer, man);
  return buildActivity(src);
}

function homePathOf(pathname: string) {
  return pathname.replace(/\/activity\/?$/, "") || pathname;
}

async function loadSource(db: ServiceClient, viewer: Viewer, man: { person_id: string; first_name: string; last_name: string; handle: string }): Promise<ActivitySource> {
  const churchId = viewer.r.church_id;
  const personId = man.person_id;
  const now = new Date();
  const since = new Date(now.getTime() - 30 * DAY).toISOString();
  const today = chicagoDay(now);
  const monday = weekStartOf(today);
  const { end: sunday } = weekRange(today);
  const name = `${man.first_name} ${man.last_name}`.trim();
  const initials = `${man.first_name[0] ?? ""}${man.last_name[0] ?? ""}`;

  const [
    profile,
    usageRows,
    eventRows,
    callRows,
    inboxRows,
    markRows,
    wallRows,
    careRows,
    teamRows,
  ] = await Promise.all([
    db.from("team_profiles").select("last_seen_at,path_week").eq("church_id", churchId).eq("person_id", personId).maybeSingle(),
    db.from("usage_events").select("person_id,tool,detail,at").eq("church_id", churchId).eq("person_id", personId).gte("at", since).order("at", { ascending: false }).limit(500),
    db.from("item_events").select("item_id,kind,at").eq("church_id", churchId).eq("person_id", personId).gte("at", since).order("at", { ascending: false }).limit(500),
    db.from("call_logs").select("created_at").eq("church_id", churchId).eq("person_id", personId).gte("created_at", since).order("created_at", { ascending: false }).limit(200),
    db.from("inbox_items").select("item_type,created_at").eq("church_id", churchId).eq("person_id", personId).gte("created_at", since).order("created_at", { ascending: false }).limit(200),
    db.from("study_marks").select("key,status,shared,updated_at").eq("church_id", churchId).eq("person_id", personId),
    db.from("brotherhood_posts").select("kind,created_at").eq("church_id", churchId).eq("person_id", personId).eq("hidden", false).gte("created_at", since).limit(200),
    db.from("care_log").select("who,day,created_at").eq("church_id", churchId).eq("person_id", personId).gte("day", new Date(now.getTime() - 30 * DAY).toISOString().slice(0, 10)).limit(200),
    db.from("team_members").select("team_id").eq("person_id", personId),
  ]);

  if (profile.error) throw new Error("Activity read failed (profile).");
  for (const r of [usageRows, eventRows, callRows, inboxRows, markRows, wallRows, careRows, teamRows]) {
    if (r.error) throw new Error("Activity read failed.");
  }

  const events = (eventRows.data ?? []) as { item_id: string; kind: string; at: string }[];
  const doneEvents = events.filter((e) => e.kind === "done");
  const weekDone = doneEvents.filter((e) => localDay(e.at) >= monday && localDay(e.at) <= sunday);
  // Open this week: published items aimed at him that are not done. We approximate with undone vs done in the week window later if needed.
  // Use a lightweight count: events this week that are not currently done. Lead tab already has a more precise number.
  const lastAssign = events.filter((e) => e.kind === "done" || e.kind === "reply" || e.kind === "seen").map((e) => e.at).sort().at(-1) ?? null;
  const replies = events.filter((e) => e.kind === "reply");

  const marks = (markRows.data ?? []) as { key: string; status: string; shared: boolean; updated_at: string }[];
  const weekMarks = marks.filter((m) => m.key.startsWith("week:") && m.status === "done" && m.updated_at >= since);
  const allWeekDone = marks.filter((m) => m.key.startsWith("week:") && m.status === "done");
  const doneSet = new Set(allWeekDone.map((m) => Number(m.key.slice(5))).filter((n) => Number.isInteger(n)));
  let current = 1;
  const override = (profile.data as { path_week: number | null } | null)?.path_week;
  if (override && override >= 1) current = override;
  else {
    for (let w = 1; w <= 104; w++) if (!doneSet.has(w)) { current = w; break; }
    if (doneSet.size && current === 1 && doneSet.has(1)) current = Math.max(...doneSet);
  }

  const answers = marks.filter((m) => (m.key.startsWith("answer:") || m.key.startsWith("oral:")) && m.status === "answer");
  const answers30 = answers.filter((m) => m.updated_at >= since);

  const calls = (callRows.data ?? []) as { created_at: string }[];
  const inbox = (inboxRows.data ?? []) as { item_type: string; created_at: string }[];
  const texts = inbox.filter((i) => i.item_type === "text");
  const photos = inbox.filter((i) => i.item_type === "media");
  const posts = (wallRows.data ?? []) as { kind: string; created_at: string }[];
  const care = (careRows.data ?? []) as { who: string; day: string; created_at: string }[];
  const usage = (usageRows.data ?? []) as UsageEvent[];

  const teamIds = ((teamRows.data ?? []) as { team_id: string }[]).map((r) => r.team_id);
  let teamNames: string[] = [];
  if (teamIds.length) {
    const { data: named, error: namedFailed } = await db.from("teams").select("name").eq("church_id", churchId).in("id", teamIds);
    if (namedFailed) throw new Error("Activity read failed.");
    teamNames = ((named ?? []) as { name: string }[]).map((t) => t.name);
  }

  // Open items this week: published assignments due or approved this week that he hasn't done.
  // A precise count needs item targets; keep a conservative number from events if needed.
  const openThisWeek = Math.max(0, distinctItems(events.filter((e) => e.kind === "seen" && localDay(e.at) >= monday && localDay(e.at) <= sunday)) - distinctItems(weekDone));

  return {
    person_id: personId,
    name,
    initials,
    teams: teamNames,
    path: homePath(viewer.r.church_slug, man.handle),
    timezone: "America/Chicago",
    now,
    last_on_page: (profile.data as { last_seen_at: string | null } | null)?.last_seen_at ?? null,
    assignments: {
      person_id: personId,
      open_this_week: openThisWeek,
      done_this_week: distinctItems(weekDone),
      done_30d: distinctItems(doneEvents),
      replies_30d: replies.length,
      last_at: lastAssign,
    },
    calls: {
      person_id: personId,
      calls: calls.length,
      last_call: calls[0]?.created_at ?? null,
      texts: texts.length,
      photos: photos.length,
      last_text: inbox[0]?.created_at ?? null,
    },
    study: {
      person_id: personId,
      current_week: current,
      weeks_done: weekMarks.map((m) => Number(m.key.slice(5))).filter((n) => Number.isInteger(n)),
      last_week_at: weekMarks.map((m) => m.updated_at).sort().at(-1) ?? allWeekDone.map((m) => m.updated_at).sort().at(-1) ?? null,
      answers_written: answers30.length,
      answers_shared: answers30.filter((m) => m.shared).length,
      last_answer_at: answers30.map((m) => m.updated_at).sort().at(-1) ?? null,
    },
    wall: {
      person_id: personId,
      cheers: posts.filter((p) => p.kind === "cheer").length,
      prayers: posts.filter((p) => p.kind === "prayer").length,
      wins: posts.filter((p) => p.kind === "win").length,
      last_at: posts.map((p) => p.created_at).sort().at(-1) ?? null,
    },
    care: {
      person_id: personId,
      people: new Set(care.map((c) => c.who)).size,
      last_at: care.map((c) => c.created_at).sort().at(-1) ?? null,
    },
    usage,
  };
}

function localDay(iso: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

function distinctItems(events: { item_id: string }[]) {
  return new Set(events.map((e) => e.item_id)).size;
}

/** Record a web-player listen: usage always, and item_events.played when this is a published item. */
export async function recordPlayed(env: TeamEnv, viewer: Viewer, itemId: string) {
  const self = actorId(viewer);
  const churchId = viewer.r.church_id;
  await recordUsage(env, churchId, self, "Podcasts", itemId.slice(0, 80));
  if (!supabaseConfigured(env)) return { ok: true };
  const db = serviceClient(env);
  const { data } = await db.from("items").select("id").eq("church_id", churchId).eq("id", itemId).maybeSingle();
  if (!data) return { ok: true };
  const { error } = await db.from("item_events").insert({ church_id: churchId, item_id: itemId, person_id: self, kind: "played" });
  if (error) console.error("played failed", error.code);
  return { ok: true };
}

export async function recordPageVisit(env: TeamEnv, churchId: string, personId: string) {
  await recordUsage(env, churchId, personId, "His page");
}
