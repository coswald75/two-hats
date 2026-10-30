// What each store action does to one church's rows held in memory. The mock store persists the result
// in a Durable Object; keeping this separate lets it run, and be tested, without a Worker.
import type { MockDb } from "./seed.ts";
import type { Audience, DraftEdits, NewItem } from "./types.ts";
import { recipients, viewOf, type Item } from "./views.ts";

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

/** Only the editable fields, however the edits were built. */
function applyEdits(item: Item, { title, body, scripture_ref, due_at }: DraftEdits) {
  const allowed = Object.entries({ title, body, scripture_ref, due_at }).filter(([, value]) => value !== undefined);
  Object.assign(item, Object.fromEntries(allowed));
}

// Always a draft: nothing in NewItem can set the status, and only approveDraft publishes.
export function createItem(db: MockDb, actor: string, input: NewItem) {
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
}

// Drafts only, so a published item can't reach new people without a fresh approval.
export function setAudience(db: MockDb, itemId: string, audience: Audience) {
  const item = findDraft(db, itemId);
  assertAudienceExists(db, audience);
  item.audience = audience;
  return viewOf(db, item);
}

export function updateDraft(db: MockDb, actor: string, itemId: string, edits: DraftEdits) {
  const item = findDraft(db, itemId);
  applyEdits(item, edits);
  db.audit.push({ actor, action: "edit_draft", target: item.id, at: new Date().toISOString() });
  return viewOf(db, item);
}

export function approveDraft(db: MockDb, actor: string, itemId: string, edits: DraftEdits = {}) {
  const item = findDraft(db, itemId);
  if (recipients(db, item.audience).length === 0) throw new Error("This draft has no audience yet. Choose who should get it first.");
  applyEdits(item, edits);
  item.status = "published";
  item.approved_by = actor;
  item.approved_at = new Date().toISOString();
  db.audit.push({ actor, action: "approve_draft", target: item.id, at: item.approved_at });
  return viewOf(db, item);
}

export function discardDraft(db: MockDb, actor: string, itemId: string) {
  const item = findDraft(db, itemId);
  item.status = "discarded";
  db.audit.push({ actor, action: "discard_draft", target: item.id, at: new Date().toISOString() });
  return viewOf(db, item);
}
