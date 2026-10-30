// The mock data layer: one Durable Object per church, named by the church_id from the OAuth token,
// so one church's calls can't reach another's rows. The draft rules live here for now and move to
// the Supabase store when it replaces this one.
import { DurableObject } from "cloudflare:workers";
import { seedFor, type MockDb, type MockItem, type MockPerson } from "./seed";
import type { Audience, BoardData, DraftEdits, ItemView, NewItem, PersonProgress, Store, TeamMemberView } from "./types";

const DAY = 86_400_000;
const QUIET_AFTER_DAYS = 7;

const nameOf = (p: MockPerson) => `${p.first_name} ${p.last_name}`;
const initialsOf = (p: MockPerson) => `${p.first_name[0]}${p.last_name[0]}`;

/** Local calendar date (YYYY-MM-DD) of an instant in the church's timezone. */
function localDate(instant: Date, timezone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant);
}

/** The Monday and Sunday of the week containing a local date. */
function weekRange(date: string) {
  const day = new Date(`${date}T00:00:00Z`);
  const monday = new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY);
  const toDate = (d: Date) => d.toISOString().slice(0, 10);
  return { start: toDate(monday), end: toDate(new Date(monday.getTime() + 6 * DAY)) };
}

function recipients(db: MockDb, audience: Audience | null): MockPerson[] {
  if (!audience) return [];
  const men = db.people.filter((p) => p.role === "member");
  if ("all_members" in audience) return men;
  if ("person_ids" in audience) return db.people.filter((p) => audience.person_ids.includes(p.id));
  const ids = db.teams.filter((t) => audience.team_ids.includes(t.id)).flatMap((t) => t.person_ids);
  return db.people.filter((p) => ids.includes(p.id));
}

function audienceLabel(db: MockDb, audience: Audience | null): string | null {
  if (!audience) return null;
  if ("all_members" in audience) return "All the men";
  if ("team_ids" in audience) return db.teams.filter((t) => audience.team_ids.includes(t.id)).map((t) => t.name).join(", ");
  return recipients(db, audience).map((p) => p.first_name).join(", ");
}

function progressFor(db: MockDb, item: MockItem): PersonProgress[] {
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
    };
  });
}

function viewOf(db: MockDb, item: MockItem): ItemView {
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
    audience_label: audienceLabel(db, item.audience),
    recipient_count: recipients(db, item.audience).length,
    progress: item.status === "published" ? progressFor(db, item) : [],
  };
}

function assertAudienceExists(db: MockDb, audience: Audience) {
  const known = (ids: string[], rows: { id: string }[]) => ids.every((id) => rows.some((r) => r.id === id));
  if ("team_ids" in audience && !known(audience.team_ids, db.teams)) throw new Error("That team isn't in this church.");
  if ("person_ids" in audience && !known(audience.person_ids, db.people)) throw new Error("That person isn't in this church.");
}

function findDraft(db: MockDb, itemId: string): MockItem {
  const item = db.items.find((i) => i.id === itemId);
  if (!item) throw new Error("Item not found in this church.");
  if (item.status !== "draft") throw new Error(`This item is already ${item.status}.`);
  return item;
}

export function buildBoard(db: MockDb, weekOf?: string): BoardData {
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
      const lastActive = db.events.filter((e) => e.person_id === person.id).map((e) => e.at).sort().at(-1) ?? null;
      const quietDays = lastActive ? Math.floor((Date.now() - Date.parse(lastActive)) / DAY) : null;
      return {
        person_id: person.id,
        name: nameOf(person),
        initials: initialsOf(person),
        teams: db.teams.filter((t) => t.person_ids.includes(person.id)).map((t) => t.name),
        last_active: lastActive,
        open_items: mine.filter((r) => !r.done).length,
        done_this_week: mine.filter((r) => r.done).length,
        signal: quietDays !== null && quietDays >= QUIET_AFTER_DAYS ? `quiet ${quietDays} days` : null,
      };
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
  };
}

export class MockChurchStore extends DurableObject implements Store {
  private async read(churchId: string): Promise<MockDb> {
    return (await this.ctx.storage.get<MockDb>("db")) ?? seedFor(churchId);
  }

  private async write<T>(churchId: string, change: (db: MockDb) => T): Promise<T> {
    const db = await this.read(churchId);
    const result = change(db);
    await this.ctx.storage.put("db", db);
    return result;
  }

  async board(churchId: string, weekOf?: string) {
    return buildBoard(await this.read(churchId), weekOf);
  }

  async timezone(churchId: string) {
    return (await this.read(churchId)).church.timezone;
  }

  // Always a draft: nothing in NewItem can set the status, and only approveDraft publishes.
  async createItem(churchId: string, actor: string, input: NewItem) {
    return this.write(churchId, (db) => {
      if (input.audience) assertAudienceExists(db, input.audience);
      const item: MockItem = {
        id: crypto.randomUUID(),
        type: input.type,
        title: input.title,
        body: input.body ?? null,
        scripture_ref: input.scripture_ref ?? null,
        media_url: input.media_url ?? null,
        due_at: input.due_at ?? null,
        status: "draft",
        ai_generated: true,
        source_note: input.source_note ?? null,
        created_by: actor,
        created_at: new Date().toISOString(),
        approved_by: null,
        approved_at: null,
        audience: input.audience ?? null,
      };
      db.items.push(item);
      return viewOf(db, item);
    });
  }

  // Drafts only, so a published item can't reach new people without a fresh approval.
  async setAudience(churchId: string, itemId: string, audience: Audience) {
    return this.write(churchId, (db) => {
      const item = findDraft(db, itemId);
      assertAudienceExists(db, audience);
      item.audience = audience;
      return viewOf(db, item);
    });
  }

  async listDrafts(churchId: string, filter: { type?: string; limit: number }) {
    const db = await this.read(churchId);
    const all = buildBoard(db).drafts.filter((d) => !filter.type || d.type === filter.type);
    return { drafts: all.slice(0, filter.limit), total: all.length };
  }

  async approveDraft(churchId: string, actor: string, itemId: string, edits: DraftEdits = {}) {
    return this.write(churchId, (db) => {
      const item = findDraft(db, itemId);
      if (recipients(db, item.audience).length === 0) throw new Error("This draft has no audience yet. Ask Claude who should get it.");
      Object.assign(item, edits);
      item.status = "published";
      item.approved_by = actor;
      item.approved_at = new Date().toISOString();
      db.audit.push({ actor, action: "approve_draft", target: item.id, at: item.approved_at });
      return viewOf(db, item);
    });
  }

  async discardDraft(churchId: string, actor: string, itemId: string) {
    return this.write(churchId, (db) => {
      const item = findDraft(db, itemId);
      item.status = "discarded";
      db.audit.push({ actor, action: "discard_draft", target: item.id, at: new Date().toISOString() });
      return viewOf(db, item);
    });
  }
}
