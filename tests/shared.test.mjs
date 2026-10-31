// The shared package on its own, with no Worker: the data rules, the tool logic, and date handling.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { centralTime, isoToLocalInput, localInputToIso } from "../packages/shared/src/dates.ts";
import * as memory from "../packages/shared/src/memory.ts";
import { operations } from "../packages/shared/src/operations.ts";
import { BIBLE_FACTS, MOCK_NEEDS, PALACE_ROOMS, bibleFactScript, carryTheLoad, factSegment, needsPalaceRefresher, palaceRoom } from "../packages/shared/src/planner-content.ts";
import { PLANNER_VERSION, applyPlannerAction, currentPlanner, isApproved, overallEpisodeNumber, plannerNow, planningWeek, plannerView, publishDue, publishWindow, seedPlanner } from "../packages/shared/src/planner.ts";
import { approvalEditsSchema, draftEditsSchema, newItemShape, plannerActionSchema } from "../packages/shared/src/schemas.ts";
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

// The podcast planner. Sat Oct 31, 2026, noon in Chicago: the coming Monday is Nov 2.
const CHICAGO = "America/Chicago";
const SATURDAY = Date.parse("2026-10-31T17:00:00.000Z");
const MONDAY_6AM = "2026-11-02T12:00:00.000Z";
const windowFor = (over = {}) => publishWindow({ air_at: MONDAY_6AM, auto_publish: false, published: false, now: SATURDAY, timezone: CHICAGO, ...over });

test("the deadline is air time minus a 12-hour default turnaround", () => {
  const result = windowFor();
  assert.equal(result.publish_by, "2026-11-02T00:00:00.000Z");
  assert.equal(result.ready_at, MONDAY_6AM);
  assert.equal(result.state, "publish_by");
  assert.equal(result.text, "Publish by Sun 6 PM to be ready Mon 6 AM");
});

test("the turnaround can be changed, including to zero", () => {
  assert.equal(windowFor({ turnaround_hours: 24 }).text, "Publish by Sun 6 AM to be ready Mon 6 AM");
  assert.equal(windowFor({ turnaround_hours: 1.5 }).publish_by, "2026-11-02T10:30:00.000Z");
  assert.equal(windowFor({ turnaround_hours: 1.5 }).text, "Publish by Mon 4:30 AM to be ready Mon 6 AM");
  assert.equal(windowFor({ turnaround_hours: 0 }).publish_by, MONDAY_6AM);
});

test("with auto on, the banner says when it auto-publishes", () => {
  const result = windowFor({ auto_publish: true });
  assert.equal(result.state, "auto");
  assert.equal(result.text, "Auto-publishes Sun 6 PM · ready Mon 6 AM");
});

test("published beats auto and late; past the deadline says so, and the exact deadline isn't late", () => {
  const deadline = Date.parse("2026-11-02T00:00:00.000Z");
  assert.equal(windowFor({ now: deadline }).state, "publish_by");
  const late = windowFor({ now: deadline + 1 });
  assert.equal(late.state, "late");
  assert.equal(late.text, "Past the Sun 6 PM publish time · may not be ready Mon 6 AM");
  assert.equal(windowFor({ now: deadline + 1, auto_publish: true }).state, "late");
  assert.equal(windowFor({ now: deadline + 1, auto_publish: true, published: true }).text, "Published · ready Mon 6 AM");
});

test("the turnaround counts elapsed hours across the clock change, in the church's timezone", () => {
  // 6 AM CST on Sun Nov 1 less 12 hours crosses the 2 AM change, so it reads 7 PM CDT on Saturday.
  assert.equal(windowFor({ air_at: "2026-11-01T12:00:00.000Z" }).text, "Publish by Sat 7 PM to be ready Sun 6 AM");
  assert.equal(windowFor({ timezone: "Asia/Tokyo" }).text, "Publish by Mon 9 AM to be ready Mon 9 PM");
});

test("a bad air time or turnaround is refused", () => {
  assert.throws(() => windowFor({ air_at: "soon" }), /air time/);
  for (const turnaround_hours of [-1, Number.NaN, Number.POSITIVE_INFINITY]) assert.throws(() => windowFor({ turnaround_hours }), /turnaround/);
});

test("the plan is always for the Monday after today, in the church's timezone", () => {
  assert.equal(planningWeek(SATURDAY, CHICAGO), "2026-11-02");
  assert.equal(planningWeek(Date.parse("2026-11-01T17:00:00.000Z"), CHICAGO), "2026-11-02", "Sunday");
  assert.equal(planningWeek(Date.parse("2026-11-02T17:00:00.000Z"), CHICAGO), "2026-11-09", "Monday");
  assert.equal(planningWeek(Date.parse("2026-11-02T03:00:00.000Z"), CHICAGO), "2026-11-02", "still Sunday night in Chicago");
});

test("the seed plans four episodes of about 29 minutes, with every row in order", () => {
  const view = plannerView(seedPlanner(SATURDAY, CHICAGO), SATURDAY);
  assert.equal(view.episodes.length, 4);
  assert.ok(view.theme);
  assert.deepEqual(view.episodes.map((e) => e.runtime_minutes), [29, 29, 28, 30]);
  assert.equal(view.total_minutes, 116);
  assert.deepEqual(view.episodes.map((e) => e.air_label.split(",")[0]), ["Mon", "Tue", "Wed", "Thu"]);
  for (const episode of view.episodes) {
    assert.deepEqual(episode.segments.map((s) => s.minutes), [3, 2, 2, 4, 6, 5, 3, 1]);
    assert.deepEqual(episode.segments.map((s) => s.kind), ["people", "prayer", "bible_fact", "leadership", "theology", "devotional", "brotherhood", "closing_prayer"]);
    for (const segment of episode.segments) {
      assert.ok(segment.script.length > 40, segment.title);
      assert.ok(segment.minutes > 0, segment.title);
    }
    assert.match(episode.segments.find((s) => s.kind === "devotional").script, /Let's pray[\s\S]*Amen\.$/);
    assert.ok(episode.segments.find((s) => s.kind === "theology").chips.some((c) => /^Pink, Attributes of God, ch\. \d+$/.test(c)));
  }
  assert.deepEqual(view.episodes.map((e) => e.window.state), ["publish_by", "auto", "auto", "auto"]);
  assert.deepEqual(view.episodes.map((e) => e.window.text), [
    "Publish by Sun 6 PM to be ready Mon 6 AM",
    "Auto-publishes Mon 6 PM · ready Tue 6 AM",
    "Auto-publishes Tue 6 PM · ready Wed 6 AM",
    "Auto-publishes Wed 6 PM · ready Thu 6 AM",
  ]);
  assert.equal(view.episodes[0].air_label, "Mon, Nov 2");
});

test("Our People covers its four topics, one per column; leadership names all four sources", () => {
  const { episodes } = seedPlanner(SATURDAY, CHICAGO);
  const of = (kind) => episodes.map((e) => e.segments.find((s) => s.kind === kind));
  assert.deepEqual(of("people").map((s) => s.topic), ["Birthdays & Anniversaries", "Servant Spotlight", "New & Prospective", "Urgent Needs"]);
  assert.deepEqual(of("leadership").map((s) => s.chips[0]), ["Lever", "Commonplace", "Vesper", "Levered Workout"]);
});

test("each episode ends with a short closing prayer after Brotherhood", () => {
  const { episodes } = seedPlanner(SATURDAY, CHICAGO);
  const rows = episodes.map((e) => e.segments.at(-1));
  assert.ok(episodes.every((e) => e.segments.at(-2).kind === "brotherhood"));
  assert.ok(rows.every((s) => s.kind === "closing_prayer" && s.label === "Closing Prayer" && s.minutes === 1));
  for (const { script } of rows) assert.match(script, /^Let's close in prayer\.[\s\S]*Amen\.$/);
  assert.equal(new Set(rows.map((s) => s.script)).size, 4, "each is written for its own day");
  const named = ["Dave", "Mike", "Ben", "Tom", "Walt", "Lena", "Greg", "Paul"];
  for (const { script } of rows) assert.ok(!named.some((name) => script.includes(name)), "a closing prayer names no one");
});

test("Brotherhood gives each episode its own focus for the day", () => {
  const { episodes } = seedPlanner(SATURDAY, CHICAGO);
  const rows = episodes.map((e) => e.segments.find((s) => s.kind === "brotherhood"));
  assert.ok(rows.every((s) => s.kind === "brotherhood" && s.label === "Brotherhood" && s.minutes === 3));
  assert.deepEqual(rows.map((s) => s.topic), ["Name a Brother", "Weld Check", "Carry the Load", "Together This Week"]);
  const [monday, tuesday, wednesday, thursday] = rows.map((s) => s.script);
  assert.match(monday, /Thank God for him/);
  assert.match(monday, /One way to encourage him/);
  assert.match(tuesday, /keeping score/);
  assert.match(tuesday, /wouldn't say to his face/);
  assert.match(tuesday, /beneath me/);
  assert.ok(!/Dave|Mike|Ben|Tom|Walt|Sam/.test(tuesday), "the weld check names no one");
  assert.match(wednesday, /asked us to share that much/);
  assert.match(wednesday, /One way to share the load/);
  assert.match(thursday, /One small thing to do together/);
  assert.match(thursday, /hesed/i);
});

test("Carry the Load includes only needs flagged shareable; unflagged needs never appear", () => {
  const hidden = MOCK_NEEDS.filter((n) => n.shareable !== true);
  assert.ok(MOCK_NEEDS.some((n) => n.shareable === true), "the sample has a shareable need");
  assert.ok(MOCK_NEEDS.some((n) => n.shareable === false), "and one marked false");
  assert.ok(MOCK_NEEDS.some((n) => !("shareable" in n)), "and one with no flag at all");

  const row = seedPlanner(SATURDAY, CHICAGO).episodes[2].segments.find((s) => s.topic === "Carry the Load");
  assert.equal(row.title, "Walt B.: one way to share it");
  assert.match(row.script, /Walt Brenner is recovering from knee surgery/);

  // Nowhere in the plan: not the name, the need or the way to help, even after every change request.
  const plan = seedPlanner(SATURDAY, CHICAGO);
  for (const episode of plan.episodes) applyPlannerAction(plan, { action: "request_change", episode_id: episode.id, note: "Different fact" });
  const everything = JSON.stringify(plannerView(plan, SATURDAY));
  for (const need of hidden) {
    for (const text of [need.person, need.short_name, need.need, need.help]) assert.ok(!everything.includes(text), text);
  }

  const shared = { person: "Al Fake", short_name: "Al F.", need: "is moving house", help: "bring a truck", shareable: true };
  const both = carryTheLoad([shared, { ...shared, person: "Bo Fake", short_name: "Bo F.", need: "is between jobs", help: "send him a lead" }]);
  assert.equal(both.title, "Al F. & Bo F.: ways to share it");
  assert.match(both.script, /^Some brothers are in a heavy season\. Al Fake is moving house, .* Bo Fake is between jobs,/);

  // The flag has to be exactly true, and with nothing shareable the row names no one.
  const none = carryTheLoad([{ ...shared, shareable: false }, { ...shared, shareable: undefined }, { ...shared, shareable: "true" }]);
  assert.equal(none.title, "No shared needs this week");
  assert.ok(!/Al Fake|Al F\.|moving house|bring a truck/.test(`${none.title} ${none.script}`));
});

test("a change request and Publish treat Brotherhood like any other row", () => {
  const plan = seedPlanner(SATURDAY, CHICAGO);
  const [first] = plan.episodes;
  const row = () => first.segments.find((s) => s.kind === "brotherhood");
  const before = row();
  applyPlannerAction(plan, { action: "request_change", episode_id: first.id, note: "A different brother" });
  assert.deepEqual(first.notes, ["A different brother"]);
  assert.deepEqual(row(), before, "regenerating is still a stand-in, and rewrites no script");
  applyPlannerAction(plan, { action: "publish", episode_id: first.id });
  assert.throws(() => applyPlannerAction(plan, { action: "request_change", episode_id: first.id, note: "Too late" }), /already published/);
});

test("the Bible Facts are a pool of 8, each at a spot in its own room, with nothing from the exam", () => {
  assert.equal(BIBLE_FACTS.length, 8);
  assert.equal(new Set(BIBLE_FACTS.map((f) => f.room)).size, 8);
  for (const fact of BIBLE_FACTS) {
    assert.deepEqual(Object.keys(fact).sort(), ["image", "reading", "room", "spot", "teaching", "title"], fact.title);
    assert.ok(Object.values(fact).every(Boolean), fact.title);
    assert.ok(palaceRoom(fact.room), fact.title);
  }
  assert.ok(!/\bexam\b/i.test(readFileSync(new URL("../packages/shared/src/planner-content.ts", import.meta.url), "utf8")));
  assert.ok(!/\bexam\b/i.test(JSON.stringify(seedPlanner(SATURDAY, CHICAGO))));
});

test("the palace is ten numbered house rooms, with the kitchen in Room 3", () => {
  assert.deepEqual(PALACE_ROOMS.map((r) => r.number), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(new Set(PALACE_ROOMS.map((r) => r.name)).size, 10);
  assert.equal(palaceRoom(3).name, "Kitchen");
  assert.throws(() => palaceRoom(11), /no room/);
});

test("a Bible Fact script walks to its room and spot, and its cell shows the room", () => {
  const fact = BIBLE_FACTS.find((f) => f.room === 3);
  const script = bibleFactScript(fact, 2);
  assert.match(script, /^Room 3, the kitchen: on the stove sit five pots/);
  assert.ok(script.includes(fact.teaching));
  assert.ok(script.includes("read Deuteronomy 31:24–26."));
  assert.deepEqual(factSegment(fact, 2).chips, ["Room 3 · Kitchen"]);
});

test("the curriculum doc's example is the kitchen fact's real script", () => {
  const doc = readFileSync(new URL("../docs/bible-knowledge-curriculum.md", import.meta.url), "utf8");
  for (const paragraph of bibleFactScript(BIBLE_FACTS.find((f) => f.room === 3), 2).split("\n\n")) assert.ok(doc.includes(paragraph), paragraph);
});

test("the refresher rule: episode 1 and every 10th, by overall number", () => {
  const due = Array.from({ length: 41 }, (_, i) => i).filter(needsPalaceRefresher);
  assert.deepEqual(due, [1, 10, 20, 30, 40]);
  assert.equal(needsPalaceRefresher(-10), false);
});

test("the refresher opens the script and adds a chip only when it's due", () => {
  const fact = BIBLE_FACTS.find((f) => f.room === 3);
  for (const number of [1, 10, 20, 30]) {
    const segment = factSegment(fact, number);
    assert.match(segment.script, /^First, a quick word on the memory palace, also called the method of loci\./, `episode ${number}`);
    assert.match(segment.script, /\n\nRoom 3, the kitchen:/);
    assert.deepEqual(segment.chips, ["Room 3 · Kitchen", "Palace refresher"]);
  }
  for (const number of [2, 9, 11, 21]) {
    const segment = factSegment(fact, number);
    assert.ok(!/memory palace/.test(segment.script), `episode ${number}`);
    assert.deepEqual(segment.chips, ["Room 3 · Kitchen"]);
  }
});

test("episodes number across the series, so the refresher lands by overall number", () => {
  const refreshed = (plan) => plan.episodes.filter((e) => e.segments.find((s) => s.kind === "bible_fact").chips.includes("Palace refresher")).map((e) => e.number);
  const firstWeek = seedPlanner(SATURDAY, CHICAGO);
  assert.deepEqual(firstWeek.episodes.map((e) => e.number), [1, 2, 3, 4]);
  assert.deepEqual(refreshed(firstWeek), [1]);
  const thirdWeek = seedPlanner(Date.parse("2026-11-14T18:00:00.000Z"), CHICAGO);
  assert.equal(thirdWeek.week_of, "2026-11-16");
  assert.deepEqual(thirdWeek.episodes.map((e) => e.number), [9, 10, 11, 12]);
  assert.deepEqual(refreshed(thirdWeek), [10]);
  assert.equal(overallEpisodeNumber("2026-11-09", 0), 5);
  assert.equal(overallEpisodeNumber("2026-10-26", 0), 1, "before the series starts");
  // Across the March clock change the weeks still count whole.
  assert.equal(overallEpisodeNumber("2027-03-15", 0), 19 * 4 + 1);
});

test("regenerating keeps the refresher with the episode, not the fact", () => {
  const plan = seedPlanner(SATURDAY, CHICAGO);
  for (const episode of plan.episodes) applyPlannerAction(plan, { action: "request_change", episode_id: episode.id, note: "Different fact" });
  const facts = plan.episodes.map((e) => e.segments.find((s) => s.kind === "bible_fact"));
  assert.match(facts[0].script, /^First, a quick word on the memory palace/);
  assert.ok(facts[0].chips.includes("Palace refresher"));
  assert.ok(facts.slice(1).every((f) => !f.chips.includes("Palace refresher") && /^Room \d+, the /.test(f.script)));
});

test("Central time reads the same whatever the daylight-saving season", () => {
  assert.equal(centralTime("2026-10-31T21:12:00.000Z"), "Oct 31, 4:12 PM CT");
  assert.equal(centralTime("2026-11-02T22:12:00.000Z"), "Nov 2, 4:12 PM CT");
  assert.equal(centralTime("2026-11-02T06:05:00.000Z"), "Nov 2, 12:05 AM CT");
});

test("tools accessed come back most recent first, per man, and only for the demo", () => {
  const db = seedBoardDemo();
  db.tool_uses.push({ person_id: "nobody", tool: "Bible Exam", at: new Date().toISOString() });
  const { team } = buildBoard(db);
  const dave = team.find((p) => p.name === "Dave Turner");
  assert.equal(dave.tools_accessed.length, 5);
  assert.deepEqual(Object.keys(dave.tools_accessed[0]), ["tool", "at"]);
  const times = dave.tools_accessed.map((u) => u.at);
  assert.deepEqual(times, [...times].sort().reverse());
  assert.equal(buildBoard(seedDemo()).team[0].tools_accessed.length, 0, "the MCP demo has none");
  const mike = team.find((p) => p.name === "Mike Alvarez");
  assert.ok(Date.now() - Date.parse(mike.tools_accessed[0].at) >= 9 * 86_400_000, "still fits his quiet signal");
});

test("planner sources stay clear of the excluded author, real addresses and links", () => {
  const excluded = ["gru", "dem"].join("");
  for (const file of ["packages/shared/src/planner.ts", "packages/shared/src/planner-content.ts", "web/src/Planner.tsx"]) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    assert.ok(!source.toLowerCase().includes(excluded), file);
    assert.ok(!/@[a-z0-9.-]+\.[a-z]{2,}/i.test(source), file);
    assert.ok(!/https?:\/\//.test(source), file);
  }
});

test("publishing is one-way, stops auto, and blocks later changes to that episode", () => {
  const plan = seedPlanner(SATURDAY, CHICAGO);
  applyPlannerAction(plan, { action: "publish", episode_id: "episode-3" });
  const third = plan.episodes[2];
  assert.equal(third.status, "published");
  assert.equal(third.auto_publish, false);
  assert.equal(plannerView(plan, SATURDAY).episodes[2].window.state, "published");
  for (const change of [{ action: "publish", episode_id: "episode-3" }, { action: "set_auto", episode_id: "episode-3", on: true }, { action: "request_change", episode_id: "episode-3", note: "x" }]) {
    assert.throws(() => applyPlannerAction(plan, change), /already published/);
  }
  assert.throws(() => applyPlannerAction(plan, { action: "publish", episode_id: "nope" }), /isn't in this week/);
});

test("auto-publish all skips what's already published; one toggle touches one episode", () => {
  const plan = seedPlanner(SATURDAY, CHICAGO);
  applyPlannerAction(plan, { action: "publish", episode_id: "episode-1" });
  applyPlannerAction(plan, { action: "set_auto_all", on: true });
  assert.deepEqual(plan.episodes.map((e) => e.auto_publish), [false, true, true, true]);
  applyPlannerAction(plan, { action: "set_auto", episode_id: "episode-2", on: false });
  assert.deepEqual(plan.episodes.map((e) => e.auto_publish), [false, false, true, true]);
  applyPlannerAction(plan, { action: "set_auto_all", on: false });
  assert.deepEqual(plan.episodes.map((e) => e.auto_publish), [false, false, false, false]);
});

test("auto-publish on counts as approval, and turning it off takes the approval back", () => {
  const plan = seedPlanner(SATURDAY, CHICAGO);
  assert.deepEqual(plannerView(plan, SATURDAY).episodes.map((e) => e.approved), [false, true, true, true]);
  applyPlannerAction(plan, { action: "set_auto", episode_id: "episode-2", on: false });
  assert.equal(isApproved(plan.episodes[1]), false);
  applyPlannerAction(plan, { action: "set_auto", episode_id: "episode-1", on: true });
  assert.equal(isApproved(plan.episodes[0]), true);
  assert.equal(plan.episodes[0].status, "draft", "approved, but not published before its deadline");
});

test("an approved episode publishes itself at its deadline; a draft without auto doesn't", () => {
  const plan = seedPlanner(SATURDAY, CHICAGO);
  const tuesdayDeadline = Date.parse(plan.episodes[1].air_at) - 12 * 3_600_000;
  publishDue(plan, tuesdayDeadline - 1);
  assert.deepEqual(plan.episodes.map((e) => e.status), ["draft", "draft", "draft", "draft"]);
  publishDue(plan, tuesdayDeadline);
  assert.deepEqual(plan.episodes.map((e) => e.status), ["draft", "published", "draft", "draft"], "Monday's has auto off, so it stays a draft");
  const view = plannerView(plan, tuesdayDeadline).episodes;
  assert.equal(view[1].window.text, "Published · ready Tue 6 AM");
  assert.equal(view[0].window.state, "late");
  assert.equal(view[0].approved, false);
  assert.throws(() => applyPlannerAction(plan, { action: "set_auto", episode_id: "episode-2", on: false }), /already published/);
});

test("reading a saved plan publishes what's due, and a longer turnaround can bring a deadline forward", () => {
  const saved = applyPlannerAction(seedPlanner(SATURDAY, CHICAGO), { action: "set_turnaround", hours: 72 });
  const sunday = Date.parse("2026-11-01T18:00:00.000Z");
  assert.deepEqual(currentPlanner(saved, sunday, CHICAGO).episodes.map((e) => e.status), ["draft", "published", "published", "draft"]);
});

test("changing the turnaround moves every banner", () => {
  const plan = applyPlannerAction(seedPlanner(SATURDAY, CHICAGO), { action: "set_turnaround", hours: 24 });
  assert.equal(plannerView(plan, SATURDAY).episodes[0].window.text, "Publish by Sun 6 AM to be ready Mon 6 AM");
});

test("a change request turns that episode's auto-publish off until the leader re-approves", () => {
  const plan = seedPlanner(SATURDAY, CHICAGO);
  const second = plan.episodes[1];
  const deadline = Date.parse(second.air_at) - 12 * 3_600_000;
  assert.equal(isApproved(second), true);
  applyPlannerAction(plan, { action: "request_change", episode_id: second.id, note: "Shorter prayer" });
  const view = plannerView(plan, SATURDAY).episodes;
  assert.equal(second.auto_publish, false);
  assert.equal(view[1].approved, false);
  assert.equal(view[1].window.text, "Publish by Mon 6 PM to be ready Tue 6 AM");
  assert.deepEqual(view.map((e) => e.approved), [false, false, true, true], "the other episodes keep their approval");

  publishDue(plan, deadline + 3_600_000);
  assert.equal(second.status, "draft", "it doesn't publish itself at its deadline");

  const changed = () => applyPlannerAction(seedPlanner(SATURDAY, CHICAGO), { action: "request_change", episode_id: "episode-2", note: "Shorter prayer" });
  for (const reapproval of [{ action: "set_auto", episode_id: "episode-2", on: true }, { action: "set_auto_all", on: true }]) {
    const fresh = applyPlannerAction(changed(), reapproval);
    assert.equal(isApproved(fresh.episodes[1]), true, reapproval.action);
    publishDue(fresh, deadline);
    assert.equal(fresh.episodes[1].status, "published", reapproval.action);
  }
  assert.equal(applyPlannerAction(changed(), { action: "publish", episode_id: "episode-2" }).episodes[1].status, "published");
});

test("a change request on an episode with auto already off leaves it off", () => {
  const plan = seedPlanner(SATURDAY, CHICAGO);
  applyPlannerAction(plan, { action: "request_change", episode_id: "episode-1", note: "Shorter prayer" });
  assert.equal(plan.episodes[0].auto_publish, false);
});

test("the planner's clock is the real one unless a test pins it, and a bad pin is refused", () => {
  assert.equal(plannerNow(undefined, 123), 123);
  assert.equal(plannerNow("", 123), 123);
  assert.equal(plannerNow("2026-10-31T17:00:00.000Z", 123), SATURDAY);
  assert.throws(() => plannerNow("soon"), /PLANNER_NOW/);
});

test("on a Sunday evening, past Monday's deadline, the plan reads late and Auto publishes at once", () => {
  const sundayEvening = Date.parse("2026-11-02T01:00:00.000Z");
  const plan = currentPlanner(undefined, sundayEvening, CHICAGO);
  assert.equal(plan.week_of, "2026-11-02");
  assert.equal(plannerView(plan, sundayEvening).episodes[0].window.state, "late");
  publishDue(applyPlannerAction(plan, { action: "set_auto_all", on: true }), sundayEvening);
  assert.deepEqual(plan.episodes.map((e) => e.status), ["published", "draft", "draft", "draft"]);
});

test("a change request keeps the note, rotates the fact, and leaves that episode a draft", () => {
  const plan = seedPlanner(SATURDAY, CHICAGO);
  const fact = (e) => e.segments.find((s) => s.kind === "bible_fact").title;
  const [first, second] = plan.episodes;
  const before = [fact(first), fact(second)];
  applyPlannerAction(plan, { action: "request_change", episode_id: first.id, note: "Shorter prayer" });
  assert.deepEqual(first.notes, ["Shorter prayer"]);
  assert.equal(first.revision, 2);
  assert.equal(first.status, "draft");
  assert.notEqual(fact(first), before[0]);
  assert.equal(fact(second), before[1]);
});

test("fresh content adds to the week's list and changes no episode", () => {
  const plan = seedPlanner(SATURDAY, CHICAGO);
  const before = JSON.stringify(plan.episodes);
  applyPlannerAction(plan, { action: "fresh_week", note: "Breakfast moved to Nov 14" });
  applyPlannerAction(plan, { action: "fresh_week", note: "Elder vote on Sunday" });
  assert.deepEqual(plan.week_notes, ["Breakfast moved to Nov 14", "Elder vote on Sunday"]);
  assert.equal(JSON.stringify(plan.episodes), before);
});

test("a saved plan lasts for its week, then a new sample replaces it", () => {
  const saved = applyPlannerAction(seedPlanner(SATURDAY, CHICAGO), { action: "publish", episode_id: "episode-1" });
  assert.equal(currentPlanner(saved, SATURDAY + 3_600_000, CHICAGO), saved);
  const nextWeek = currentPlanner(saved, SATURDAY + 3 * 86_400_000, CHICAGO);
  assert.equal(nextWeek.week_of, "2026-11-09");
  assert.equal(nextWeek.episodes[0].status, "draft");
  assert.equal(currentPlanner(undefined, SATURDAY, CHICAGO).week_of, "2026-11-02");
});

test("a plan saved before the current content is replaced, so old facts can't come back", () => {
  const saved = applyPlannerAction(seedPlanner(SATURDAY, CHICAGO), { action: "publish", episode_id: "episode-1" });
  const { version: _, ...unversioned } = saved;
  for (const old of [unversioned, { ...saved, version: PLANNER_VERSION - 1 }]) {
    const fresh = currentPlanner(old, SATURDAY, CHICAGO);
    assert.notEqual(fresh, old);
    assert.equal(fresh.episodes[0].status, "draft");
  }
  assert.ok(!("version" in plannerView(saved, SATURDAY)));
});

test("planner input is checked, and any church or status in it is dropped", () => {
  assert.equal(plannerActionSchema.safeParse({ action: "set_turnaround", hours: -1 }).success, false);
  assert.equal(plannerActionSchema.safeParse({ action: "set_turnaround", hours: 73 }).success, false);
  assert.equal(plannerActionSchema.safeParse({ action: "request_change", episode_id: "episode-1", note: "   " }).success, false);
  assert.equal(plannerActionSchema.safeParse({ action: "send_everything" }).success, false);
  assert.deepEqual(
    plannerActionSchema.parse({ action: "request_change", episode_id: "episode-1", note: " Shorter ", church_id: "other", status: "published" }),
    { action: "request_change", episode_id: "episode-1", note: "Shorter" },
  );
});
