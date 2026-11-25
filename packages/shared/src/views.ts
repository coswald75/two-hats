// What the cards show, worked out from one church's rows. Both stores use it, so the mock board and
// the Supabase board can't drift apart.
import type { Audience, BoardData, ItemStatus, ItemType, ItemView, PathwayRecord, PersonProgress, TeamMemberView } from "./types.ts";

export interface Person {
  id: string;
  first_name: string;
  last_name: string;
  /** Null for someone with no membership yet. */
  role: "leader" | "member" | null;
}
export interface Team {
  id: string;
  name: string;
  person_ids: string[];
}
export interface Item {
  id: string;
  type: ItemType;
  title: string;
  body: string | null;
  scripture_ref: string | null;
  media_url: string | null;
  due_at: string | null;
  status: ItemStatus;
  ai_generated: boolean;
  source_note: string | null;
  created_by: string | null;
  created_at: string;
  approved_by: string | null;
  approved_at: string | null;
  audience: Audience | null;
}
export interface ItemEvent {
  item_id: string;
  person_id: string;
  kind: "seen" | "done" | "undone" | "reply" | "played";
  at: string;
}
/** One church's rows. The Supabase store loads only the items and events a card needs. */
export interface ChurchData {
  church: { name: string; timezone: string };
  people: Person[];
  teams: Team[];
  items: Item[];
  events: ItemEvent[];
  /** Absent from rows saved before the Pathway tab, and from the Supabase store for now. */
  pathway?: PathwayRecord[];
  /** Absent from rows saved before the Tools accessed list, and from the Supabase store for now. */
  tool_uses?: ToolUse[];
}
export interface ToolUse {
  person_id: string;
  tool: string;
  at: string;
}

const DAY = 86_400_000;
const QUIET_AFTER_DAYS = 7;

const nameOf = (p: Person) => `${p.first_name} ${p.last_name}`.trim();
const initialsOf = (p: Person) => `${p.first_name[0] ?? ""}${p.last_name[0] ?? ""}`;

/** Local calendar date (YYYY-MM-DD) of an instant in the church's timezone. */
export function localDate(instant: Date, timezone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);
}

/** The Monday and Sunday of the week containing a local date. */
export function weekRange(date: string) {
  const day = new Date(`${date}T00:00:00Z`);
  const monday = new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY);
  const toDate = (d: Date) => d.toISOString().slice(0, 10);
  return { start: toDate(monday), end: toDate(new Date(monday.getTime() + 6 * DAY)) };
}

export function recipients(db: ChurchData, audience: Audience | null): Person[] {
  if (!audience) return [];
  const men = db.people.filter((p) => p.role === "member");
  if ("all_members" in audience) return men;
  if ("person_ids" in audience) return db.people.filter((p) => audience.person_ids.includes(p.id));
  const ids = db.teams.filter((t) => audience.team_ids.includes(t.id)).flatMap((t) => t.person_ids);
  return db.people.filter((p) => ids.includes(p.id));
}

function audienceLabel(db: ChurchData, audience: Audience | null): string | null {
  if (!audience) return null;
  if ("all_members" in audience) return "All the men";
  if ("team_ids" in audience) return db.teams.filter((t) => audience.team_ids.includes(t.id)).map((t) => t.name).join(", ");
  return recipients(db, audience).map((p) => p.first_name).join(", ");
}

function progressFor(db: ChurchData, item: Item): PersonProgress[] {
  return recipients(db, item.audience).map((person) => {
    const events = db.events.filter((e) => e.item_id === item.id && e.person_id === person.id);
    // Done and undone toggle, so only the latest one counts.
    const lastToggle = events.filter((e) => e.kind === "done" || e.kind === "undone").sort((a, b) => a.at.localeCompare(b.at)).at(-1);
    return {
      person_id: person.id,
      name: nameOf(person),
      initials: initialsOf(person),
      seen: events.some((e) => e.kind === "seen" || e.kind === "done"),
      done: lastToggle?.kind === "done",
      replied: events.some((e) => e.kind === "reply"),
      played: events.some((e) => e.kind === "played"),
    };
  });
}

export function viewOf(db: ChurchData, item: Item): ItemView {
  const approver = db.people.find((p) => p.id === item.approved_by);
  return {
    id: item.id,
    type: item.type,
    title: item.title,
    body: item.body,
    scripture_ref: item.scripture_ref,
    media_url: item.media_url,
    due_at: item.due_at,
    status: item.status,
    ai_generated: item.ai_generated,
    source_note: item.source_note,
    created_at: item.created_at,
    approved_at: item.approved_at,
    approved_by: approver?.first_name ?? null,
    audience: item.audience,
    audience_label: audienceLabel(db, item.audience),
    recipient_count: recipients(db, item.audience).length,
    progress: item.status === "published" ? progressFor(db, item) : [],
  };
}

export function buildBoard(db: ChurchData, weekOf?: string): BoardData {
  const { timezone } = db.church;
  const week = weekRange(weekOf ?? localDate(new Date(), timezone));
  const inWeek = (iso: string | null) => {
    if (!iso) return false;
    const date = localDate(new Date(iso), timezone);
    return date >= week.start && date <= week.end;
  };
  const thisWeek = db.items
    .filter((i) => i.status === "published" && inWeek(i.due_at ?? i.approved_at))
    .map((i) => viewOf(db, i))
    .sort((a, b) => (a.due_at ?? "").localeCompare(b.due_at ?? ""));
  const drafts = db.items
    .filter((i) => i.status === "draft")
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((i) => viewOf(db, i));

  const team: TeamMemberView[] = db.people
    .filter((p) => p.role === "member")
    .map((person) => {
      const mine = thisWeek.flatMap((i) => i.progress.filter((r) => r.person_id === person.id));
      const lastActive = [
        ...db.events.filter((e) => e.person_id === person.id).map((e) => e.at),
        ...(db.tool_uses ?? []).filter((u) => u.person_id === person.id).map((u) => u.at),
      ].sort().at(-1) ?? null;
      const quietDays = lastActive ? Math.floor((Date.now() - Date.parse(lastActive)) / DAY) : null;
      return {
        person_id: person.id,
        name: nameOf(person),
        initials: initialsOf(person),
        teams: db.teams.filter((t) => t.person_ids.includes(person.id)).map((t) => t.name),
        last_active: lastActive,
        tools_accessed: (db.tool_uses ?? [])
          .filter((u) => u.person_id === person.id)
          .sort((a, b) => b.at.localeCompare(a.at))
          .map(({ tool, at }) => ({ tool, at })),
        open_items: mine.filter((r) => !r.done).length,
        done_this_week: mine.filter((r) => r.done).length,
        signal: quietDays !== null && quietDays >= QUIET_AFTER_DAYS ? `quiet ${quietDays} days` : null,
      };
    });

  const podcasts = db.items
    .filter((i) => i.type === "podcast" && (i.status === "published" || i.status === "draft"))
    .sort((a, b) => (b.approved_at ?? b.created_at).localeCompare(a.approved_at ?? a.created_at))
    .map((i) => viewOf(db, i));

  const pathway = (db.pathway ?? []).flatMap((record) => {
    const person = db.people.find((p) => p.id === record.person_id);
    return person ? [{ ...record, name: nameOf(person), initials: initialsOf(person) }] : [];
  });

  const assignments = thisWeek.flatMap((i) => i.progress);
  return {
    church: db.church,
    week_of: week.start,
    stats: {
      items: thisWeek.length,
      done: assignments.filter((r) => r.done).length,
      assigned: assignments.length,
      drafts: drafts.length,
    },
    this_week: thisWeek,
    team,
    drafts,
    teams: db.teams.map((t) => ({ id: t.id, name: t.name, member_count: t.person_ids.length })),
    podcasts,
    pathway,
  };
}
