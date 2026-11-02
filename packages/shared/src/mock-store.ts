// The mock data layer, used when Supabase secrets are absent: one Durable Object per church, named
// by the church_id from the token or session, so one church's calls can't reach another's rows.
import { DurableObject } from "cloudflare:workers";
import * as memory from "./memory.ts";
import { seedFor, type MockDb } from "./seed.ts";
import type { Audience, DraftEdits, NewItem, Store } from "./types.ts";
import { buildBoard } from "./views.ts";

export class MockChurchStore extends DurableObject implements Store {
  /** What a church starts with before its first write. */
  protected seed(churchId: string): MockDb {
    return seedFor(churchId);
  }

  protected async read(churchId: string): Promise<MockDb> {
    return (await this.ctx.storage.get<MockDb>("db")) ?? this.seed(churchId);
  }

  protected async write<T>(churchId: string, change: (db: MockDb) => T): Promise<T> {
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

  async createItem(churchId: string, actor: string, input: NewItem) {
    return this.write(churchId, (db) => memory.createItem(db, actor, input));
  }

  async setAudience(churchId: string, itemId: string, audience: Audience) {
    return this.write(churchId, (db) => memory.setAudience(db, itemId, audience));
  }

  async updateDraft(churchId: string, actor: string, itemId: string, edits: DraftEdits) {
    return this.write(churchId, (db) => memory.updateDraft(db, actor, itemId, edits));
  }

  async listDrafts(churchId: string, filter: { type?: string; limit: number }) {
    const db = await this.read(churchId);
    const all = buildBoard(db).drafts.filter((d) => !filter.type || d.type === filter.type);
    return { drafts: all.slice(0, filter.limit), total: all.length };
  }

  async approveDraft(churchId: string, actor: string, itemId: string, edits: DraftEdits = {}) {
    return this.write(churchId, (db) => memory.approveDraft(db, actor, itemId, edits));
  }

  async discardDraft(churchId: string, actor: string, itemId: string) {
    return this.write(churchId, (db) => memory.discardDraft(db, actor, itemId));
  }
}
