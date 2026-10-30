// The mock data layer, used when Supabase secrets are absent: one Durable Object per church, named
// by the church_id from the OAuth token, so one church's calls can't reach another's rows.
import { DurableObject } from "cloudflare:workers";
import { seedFor, type MockDb } from "./seed";
import type { Audience, DraftEdits, NewItem, Store } from "./types";
import { buildBoard, recipients, viewOf, type Item } from "./views";

function assertAudienceExists(db: MockDb, audience: Audience) {
  const known = (ids: string[], rows: { id: string }[]) => ids.every((id) => rows.some((r) => r.id === id));
  if ("team_ids" in audience && !known(audience.team_ids, db.teams)) throw new Error("That team isn't in this church.");
  if ("person_ids" in audience && !known(audience.person_ids, db.people)) throw new Error("That person isn't in this church.");
}

function findDraft(db: MockDb, itemId: string): Item {
  const item = db.items.find((i) => i.id === itemId);
  if (!item) throw new Error("Item not found in this church.");
  if (item.status !== "draft") throw new Error(`This item is already ${item.status}.`);
  return item;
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
      const item: Item = {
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
