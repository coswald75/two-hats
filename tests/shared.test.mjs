// The shared package on its own, with no Worker: the data rules, the tool logic, and date handling.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { isoToLocalInput, localInputToIso } from "../packages/shared/src/dates.ts";
import * as memory from "../packages/shared/src/memory.ts";
import { operations } from "../packages/shared/src/operations.ts";
import { approvalEditsSchema, draftEditsSchema, newItemShape } from "../packages/shared/src/schemas.ts";
import { DEMO_CHURCH_ID, DEMO_LEADER_ID, seedBoardDemo, seedDemo, seedFor } from "../packages/shared/src/seed.ts";
import { buildBoard } from "../packages/shared/src/views.ts";

const ACTOR = DEMO_LEADER_ID;
const SEEDED_DRAFT = "00000000-0000-4000-8000-000000000032";
const NO_AUDIENCE_DRAFT = "00000000-0000-4000-8000-000000000033";

function storeOver(db) {
  return {
    board: async (_, weekOf) => buildBoard(db, weekOf),
    timezone: async () => db.church.timezone,
    createItem: async (_, actor, input) => memory.createItem(db, actor, input),
    setAudience: async (_, id, audience) => memory.setAudience(db, id, audience),
    updateDraft: async (_, actor, id, edits) => memory.updateDraft(db, actor, id, edits),
    approveDraft: async (_, actor, id, edits) => memory.approveDraft(db, actor, id, edits),
    discardDraft: async (_, actor, id) => memory.discardDraft(db, actor, id),
    listDrafts: async (_, filter) => {
      const all = buildBoard(db).drafts;
      return { drafts: all.slice(0, filter.limit), total: all.length };
    },
  };
}

const setup = () => {
  const db = seedBoardDemo();
  return { db, actions: operations(storeOver(db), { church_id: DEMO_CHURCH_ID, person_id: ACTOR }) };
};

test("the board demo adds to the MCP demo without changing it", () => {
  const plain = buildBoard(seedDemo());
  const web = buildBoard(seedBoardDemo());
  assert.equal(plain.podcasts.length, 0);
  assert.equal(plain.pathway.length, 0);
  assert.equal(web.church.name, plain.church.name);
  assert.deepEqual(web.team.map((p) => p.name), plain.team.map((p) => p.name));
  assert.equal(web.podcasts.length, 3);
  assert.equal(web.pathway.length, 4);
});

test("rows saved before this milestone still build a board", () => {
  const db = seedDemo();
  delete db.pathway;
  assert.deepEqual(buildBoard(db).pathway, []);
});

test("any other church starts empty, with either demo", () => {
  const other = "00000000-0000-4000-8000-0000000000b1";
  for (const demo of [seedDemo, seedBoardDemo]) {
    const board = buildBoard(seedFor(other, Date.now(), demo));
    assert.equal(board.drafts.length + board.podcasts.length + board.pathway.length + board.team.length, 0);
  }
});

test("the demo holds no real email addresses or links", () => {
  const seed = readFileSync(new URL("../packages/shared/src/seed.ts", import.meta.url), "utf8");
  assert.ok(!/@(?!example\.com)[a-z0-9.-]+\.[a-z]{2,}/i.test(seed));
  assert.ok(!/https?:\/\//.test(seed));
});

test("episodes come newest first, drafts included, and count who played them", () => {
  const { podcasts } = buildBoard(seedBoardDemo());
  assert.deepEqual(podcasts.map((p) => p.status), ["draft", "published", "published"]);
  assert.equal(podcasts[1].progress.filter((p) => p.played).length, 3);
  assert.equal(podcasts[0].progress.length, 0);
});

test("a Pathway record for someone not in the church is left out", () => {
  const db = seedBoardDemo();
  db.pathway.push({ person_id: "nobody", stage: "Study", bible_exam_score: null, next_assignment: null });
  assert.equal(buildBoard(db).pathway.length, 4);
});

test("editing keeps it a draft, can clear fields, and only touches the editable ones", async () => {
  const { db, actions } = setup();
  const { card } = await actions.editDraft({
    item_id: SEEDED_DRAFT,
    edits: { title: "New title", scripture_ref: null, status: "published", approved_by: "x", audience: { all_members: true } },
  });
  assert.equal(card.item.status, "draft");
  assert.equal(card.item.title, "New title");
  assert.equal(card.item.scripture_ref, null);
  assert.equal(card.item.approved_by, null);
  assert.equal(db.audit.at(-1).action, "edit_draft");
});

test("the audience shows on the view, and setting it leaves the draft unpublished", async () => {
  const { actions } = setup();
  const { card } = await actions.setAudience({ item_id: NO_AUDIENCE_DRAFT, audience: { person_ids: ["00000000-0000-4000-8000-000000000011"] } });
  assert.deepEqual(card.item.audience, { person_ids: ["00000000-0000-4000-8000-000000000011"] });
  assert.equal(card.item.audience_label, "Dave");
  assert.equal(card.item.status, "draft");
});

test("only approving publishes, once, with a named approver and an audit entry", async () => {
  const { db, actions } = setup();
  await assert.rejects(actions.approveDraft({ item_id: NO_AUDIENCE_DRAFT }), /no audience/);
  const { card, text } = await actions.approveDraft({ item_id: SEEDED_DRAFT });
  assert.equal(card.item.status, "published");
  assert.equal(card.item.approved_by, "Sam");
  assert.match(text, /Published/);
  assert.deepEqual([db.audit.at(-1).action, db.audit.at(-1).actor], ["approve_draft", ACTOR]);
  await assert.rejects(actions.approveDraft({ item_id: SEEDED_DRAFT }), /already published/);
  await assert.rejects(actions.discardDraft({ item_id: SEEDED_DRAFT }), /already published/);
  await assert.rejects(actions.editDraft({ item_id: SEEDED_DRAFT, edits: { title: "Late" } }), /already published/);
  await assert.rejects(actions.setAudience({ item_id: SEEDED_DRAFT, audience: { all_members: true } }), /already published/);
});

test("create always makes a draft, and an unknown audience is refused", async () => {
  const { actions } = setup();
  const { card } = await actions.createItem({ type: "todo", title: "From Claude", status: "published" });
  assert.equal(card.item.status, "draft");
  await assert.rejects(actions.createItem({ type: "todo", title: "x", audience: { team_ids: ["nope"] } }), /team/);
});

test("the input rules have no church field and drop unknown keys", () => {
  assert.ok(!("church_id" in newItemShape));
  const parsed = draftEditsSchema.parse({ title: "ok", church_id: "other", status: "published" });
  assert.deepEqual(parsed, { title: "ok" });
  assert.equal(draftEditsSchema.safeParse({ title: "" }).success, false);
  assert.equal(draftEditsSchema.safeParse({ due_at: "soon" }).success, false);
  assert.equal(draftEditsSchema.safeParse({ due_at: null, body: null }).success, true);
  assert.equal(approvalEditsSchema.safeParse({ body: null }).success, false, "approving can't clear a field");
});

test("date-time fields read and write in the church's timezone, not the browser's", () => {
  assert.equal(localInputToIso("2026-11-02T08:00", "America/Chicago"), "2026-11-02T14:00:00.000Z");
  assert.equal(localInputToIso("2026-07-06T08:00", "America/Chicago"), "2026-07-06T13:00:00.000Z");
  assert.equal(isoToLocalInput("2026-11-02T14:00:00.000Z", "America/Chicago"), "2026-11-02T08:00");
  assert.equal(localInputToIso("2026-11-02T08:00", "Asia/Tokyo"), "2026-11-01T23:00:00.000Z");
});

test("date-time fields survive the daylight-saving change", () => {
  // Clocks went back at 2 AM on Nov 1, 2026 in Chicago: noon that day is on the winter offset.
  assert.equal(localInputToIso("2026-11-01T12:00", "America/Chicago"), "2026-11-01T18:00:00.000Z");
  assert.equal(localInputToIso("2026-10-31T12:00", "America/Chicago"), "2026-10-31T17:00:00.000Z");
  for (const value of ["2026-03-08T12:00", "2026-11-01T00:30", "2026-11-01T23:59"]) {
    assert.equal(isoToLocalInput(localInputToIso(value, "America/Chicago"), "America/Chicago"), value);
  }
  assert.throws(() => localInputToIso("not a date", "America/Chicago"), /isn't valid/);
});
