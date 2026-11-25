// The Supabase data layer. It runs as the service role, which bypasses RLS, so church scoping is this
// file's job: every query names the church from the token, and tests/supabase.test.mjs checks that.
// team_members and item_targets have no church_id, so they're only read or written by ids that came
// from a church-scoped query first.
import { serviceClient, type ServiceClient, type SupabaseEnv } from "./supabase.ts";
import type { Audience, DraftEdits, ItemStatus, NewItem, Store } from "./types.ts";
import { buildBoard, localDate, recipients, viewOf, weekRange, type ChurchData, type Item, type ItemEvent, type Person } from "./views.ts";

const DAY = 86_400_000;
// Far enough back for "quiet 9 days" and similar signals; past this a man just shows no last-active date.
const ACTIVITY_WINDOW_DAYS = 90;
const ITEM_COLUMNS = "id, type, title, body, scripture_ref, media_url, due_at, status, ai_generated, source_note, created_by, created_at, approved_by, approved_at";
const EVENT_COLUMNS = "item_id, person_id, kind, at";
const EPISODE_LIMIT = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ItemRow = Omit<Item, "audience">;
type TargetRow = { item_id: string; person_id: string | null; team_id: string | null; all_members: boolean };

/** Database details stay in the Worker log; the tool result only says what the pastor can act on. */
function must<T>({ data, error }: { data: unknown; error: { code?: string } | null }, doing: string): T {
  if (error) {
    console.error("supabase failed", doing, error.code ?? "no code");
    throw new Error(`Couldn't ${doing}. Please try again.`);
  }
  return data as T;
}

const editable = ({ title, body, scripture_ref, due_at }: DraftEdits) =>
  Object.fromEntries(Object.entries({ title, body, scripture_ref, due_at }).filter(([, value]) => value !== undefined));

/** The tools only ever write one kind of target per item; a mix from elsewhere reads as the widest. */
function audienceOf(rows: TargetRow[]): Audience | null {
  if (rows.some((r) => r.all_members)) return { all_members: true };
  const teamIds = rows.flatMap((r) => r.team_id ?? []);
  if (teamIds.length) return { team_ids: teamIds };
  const personIds = rows.flatMap((r) => r.person_id ?? []);
  return personIds.length ? { person_ids: personIds } : null;
}

export class SupabaseStore implements Store {
  private db: ServiceClient;

  constructor(env: SupabaseEnv) {
    this.db = serviceClient(env);
  }

  private async church(churchId: string) {
    const row = must<ChurchData["church"] | null>(await this.db.from("churches").select("name, timezone").eq("id", churchId).maybeSingle(), "load the church");
    if (!row) throw new Error("This church wasn't found.");
    return row;
  }

  private async withAudience(rows: ItemRow[]): Promise<Item[]> {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const targets = must<TargetRow[]>(await this.db.from("item_targets").select("item_id, person_id, team_id, all_members").in("item_id", ids), "load the audience");
    return rows.map((row) => ({ ...row, audience: audienceOf(targets.filter((t) => t.item_id === row.id)) }));
  }

  /** The church's people and teams plus the given items, as the views expect them. */
  private async snapshot(churchId: string, items: Item[], recentActivity = false): Promise<ChurchData> {
    const itemIds = items.map((i) => i.id);
    const since = new Date(Date.now() - ACTIVITY_WINDOW_DAYS * DAY).toISOString();
    const [church, people, memberships, teams, itemEvents, recentEvents, usage] = await Promise.all([
      this.church(churchId),
      this.db.from("people").select("id, first_name, last_name").eq("church_id", churchId),
      this.db.from("memberships").select("person_id, role").eq("church_id", churchId),
      this.db.from("teams").select("id, name").eq("church_id", churchId),
      itemIds.length
        ? this.db.from("item_events").select(EVENT_COLUMNS).eq("church_id", churchId).in("item_id", itemIds)
        : { data: [], error: null },
      recentActivity
        ? this.db.from("item_events").select(EVENT_COLUMNS).eq("church_id", churchId).gte("at", since).order("at", { ascending: false }).limit(1000)
        : { data: [], error: null },
      recentActivity
        ? this.db.from("usage_events").select("person_id, tool, at").eq("church_id", churchId).gte("at", since).order("at", { ascending: false }).limit(1000)
        : { data: [], error: null },
    ]);
    const teamRows = must<{ id: string; name: string }[]>(teams, "load the teams");
    const members = teamRows.length
      ? must<{ team_id: string; person_id: string }[]>(await this.db.from("team_members").select("team_id, person_id").in("team_id", teamRows.map((t) => t.id)), "load the teams")
      : [];
    const roles = must<{ person_id: string; role: Person["role"] }[]>(memberships, "load the people");
    return {
      church,
      people: must<{ id: string; first_name: string | null; last_name: string | null }[]>(people, "load the people").map((p) => ({
        id: p.id,
        first_name: p.first_name ?? "",
        last_name: p.last_name ?? "",
        role: roles.find((m) => m.person_id === p.id)?.role ?? null,
      })),
      teams: teamRows.map((t) => ({ ...t, person_ids: members.filter((m) => m.team_id === t.id).map((m) => m.person_id) })),
      items,
      events: [...must<ItemEvent[]>(itemEvents, "load the responses"), ...must<ItemEvent[]>(recentEvents, "load the responses")],
      tool_uses: must<{ person_id: string; tool: string; at: string }[]>(usage, "load the usage"),
    };
  }

  private async view(churchId: string, item: Item) {
    return viewOf(await this.snapshot(churchId, [item]), item);
  }

  private async drafts(churchId: string) {
    const rows = must<ItemRow[]>(await this.db.from("items").select(ITEM_COLUMNS).eq("church_id", churchId).eq("status", "draft"), "load the drafts");
    return this.withAudience(rows);
  }

  private async findDraft(churchId: string, itemId: string): Promise<Item> {
    const row = UUID.test(itemId)
      ? must<ItemRow | null>(await this.db.from("items").select(ITEM_COLUMNS).eq("id", itemId).eq("church_id", churchId).maybeSingle(), "load the item")
      : null;
    if (!row) throw new Error("Item not found in this church.");
    if (row.status !== "draft") throw new Error(`This item is already ${row.status}.`);
    const [item] = await this.withAudience([row]);
    return item!;
  }

  // item_targets' foreign keys don't include the church, so this check is what keeps another
  // church's people and teams out of an audience.
  private async assertAudienceExists(churchId: string, audience: Audience) {
    const check = async (table: "teams" | "people", ids: string[], refusal: string) => {
      const unique = [...new Set(ids)];
      if (!unique.every((id) => UUID.test(id))) throw new Error(refusal);
      const rows = must<unknown[]>(await this.db.from(table).select("id").eq("church_id", churchId).in("id", unique), "check the audience");
      if (rows.length !== unique.length) throw new Error(refusal);
    };
    if ("team_ids" in audience) await check("teams", audience.team_ids, "That team isn't in this church.");
    if ("person_ids" in audience) await check("people", audience.person_ids, "That person isn't in this church.");
  }

  private async insertTargets(itemId: string, audience: Audience) {
    const rows: Record<string, unknown>[] =
      "all_members" in audience
        ? [{ item_id: itemId, all_members: true }]
        : "team_ids" in audience
          ? [...new Set(audience.team_ids)].map((team_id) => ({ item_id: itemId, team_id }))
          : [...new Set(audience.person_ids)].map((person_id) => ({ item_id: itemId, person_id }));
    must(await this.db.from("item_targets").insert(rows), "save the audience");
  }

  /** Moves a draft on, only while it's still a draft, so two approvals can't both win. */
  private async decide(churchId: string, itemId: string, changes: Record<string, unknown> & { status: ItemStatus }) {
    const rows = must<ItemRow[]>(
      await this.db.from("items").update(changes).eq("id", itemId).eq("church_id", churchId).eq("status", "draft").select(ITEM_COLUMNS),
      "update the draft",
    );
    if (!rows[0]) throw new Error("This draft was already decided.");
    return rows[0];
  }

  private async audit(churchId: string, actor: string, action: string, target: string) {
    const { error } = await this.db.from("audit_log").insert({ church_id: churchId, actor, action, target });
    if (error) {
      // The item has already changed, and there's no transaction to undo it, so say so plainly.
      console.error("supabase failed", "audit", error.code ?? "no code");
      throw new Error(`The change to item ${target} was saved, but its audit log entry wasn't.`);
    }
  }

  async board(churchId: string, weekOf?: string) {
    const { timezone } = await this.church(churchId);
    const week = weekRange(weekOf ?? localDate(new Date(), timezone));
    // A day of slack each way for timezones; buildBoard makes the exact call in the church's own.
    const from = new Date(Date.parse(`${week.start}T00:00:00Z`) - DAY).toISOString();
    const to = new Date(Date.parse(`${week.end}T00:00:00Z`) + 2 * DAY).toISOString();
    const [due, undated, episodes, drafts] = await Promise.all([
      this.db.from("items").select(ITEM_COLUMNS).eq("church_id", churchId).eq("status", "published").gte("due_at", from).lte("due_at", to),
      this.db.from("items").select(ITEM_COLUMNS).eq("church_id", churchId).eq("status", "published").is("due_at", null).gte("approved_at", from).lte("approved_at", to),
      this.db.from("items").select(ITEM_COLUMNS).eq("church_id", churchId).eq("status", "published").eq("type", "podcast").order("approved_at", { ascending: false }).limit(EPISODE_LIMIT),
      this.drafts(churchId),
    ]);
    // An episode due this week comes back from two of those queries.
    const rows = new Map([...must<ItemRow[]>(due, "load this week"), ...must<ItemRow[]>(undated, "load this week"), ...must<ItemRow[]>(episodes, "load the episodes")].map((r) => [r.id, r]));
    const published = await this.withAudience([...rows.values()]);
    return buildBoard(await this.snapshot(churchId, [...published, ...drafts], true), weekOf);
  }

  async timezone(churchId: string) {
    return (await this.church(churchId)).timezone;
  }

  // Always a draft: nothing in NewItem can set the status, and only approveDraft publishes.
  async createItem(churchId: string, actor: string, input: NewItem) {
    if (input.audience) await this.assertAudienceExists(churchId, input.audience);
    const rows = must<ItemRow[]>(
      await this.db
        .from("items")
        .insert({
          church_id: churchId,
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
        })
        .select(ITEM_COLUMNS),
      "save the draft",
    );
    const row = rows[0]!;
    if (input.audience) {
      try {
        await this.insertTargets(row.id, input.audience);
      } catch (error) {
        // Otherwise a retry leaves a stray draft with no audience on the board.
        await this.db.from("items").delete().eq("id", row.id).eq("church_id", churchId);
        throw error;
      }
    }
    return this.view(churchId, { ...row, audience: input.audience ?? null });
  }

  // Drafts only, so a published item can't reach new people without a fresh approval. Clearing first
  // means a failure halfway leaves no audience, which can't be approved, rather than a wider one.
  async setAudience(churchId: string, itemId: string, audience: Audience) {
    const item = await this.findDraft(churchId, itemId);
    await this.assertAudienceExists(churchId, audience);
    must(await this.db.from("item_targets").delete().eq("item_id", item.id), "save the audience");
    await this.insertTargets(item.id, audience);
    return this.view(churchId, { ...item, audience });
  }

  async updateDraft(churchId: string, actor: string, itemId: string, edits: DraftEdits) {
    const draft = await this.findDraft(churchId, itemId);
    const updated = must<ItemRow[]>(
      await this.db.from("items").update(editable(edits)).eq("id", draft.id).eq("church_id", churchId).eq("status", "draft").select(ITEM_COLUMNS),
      "save the draft",
    );
    if (!updated[0]) throw new Error("This draft was already decided.");
    await this.audit(churchId, actor, "edit_draft", draft.id);
    return this.view(churchId, { ...updated[0], audience: draft.audience });
  }

  async listDrafts(churchId: string, filter: { type?: string; limit: number }) {
    const data = await this.snapshot(churchId, await this.drafts(churchId));
    const all = buildBoard(data).drafts.filter((d) => !filter.type || d.type === filter.type);
    return { drafts: all.slice(0, filter.limit), total: all.length };
  }

  async approveDraft(churchId: string, actor: string, itemId: string, edits: DraftEdits = {}) {
    const draft = await this.findDraft(churchId, itemId);
    if (recipients(await this.snapshot(churchId, []), draft.audience).length === 0) {
      throw new Error("This draft has no audience yet. Choose who should get it first.");
    }
    const row = await this.decide(churchId, draft.id, { ...editable(edits), status: "published", approved_by: actor, approved_at: new Date().toISOString() });
    await this.audit(churchId, actor, "approve_draft", row.id);
    return this.view(churchId, { ...row, audience: draft.audience });
  }

  async discardDraft(churchId: string, actor: string, itemId: string) {
    const draft = await this.findDraft(churchId, itemId);
    const row = await this.decide(churchId, draft.id, { status: "discarded" });
    await this.audit(churchId, actor, "discard_draft", row.id);
    return this.view(churchId, { ...row, audience: draft.audience });
  }
}
