// The shared package on its own, with no Worker: the data rules, the tool logic, and date handling.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { centralTime, isoToLocalInput, localInputToIso } from "../packages/shared/src/dates.ts";
import * as memory from "../packages/shared/src/memory.ts";
import { operations } from "../packages/shared/src/operations.ts";
import { BIBLE_FACTS, MOCK_NEEDS, PALACE_ROOMS, bibleFactScript, carryTheLoad, factSegment, needsPalaceRefresher, palaceRoom } from "../packages/shared/src/planner-content.ts";
import { MAX_RUNTIME_MINUTES, MIN_RUNTIME_MINUTES, PLANNER_VERSION, applyPlannerAction, currentPlanner, fitRuntime, isApproved, overallEpisodeNumber, plannerNow, planningWeek, plannerView, publishDue, publishWindow, seedPlanner } from "../packages/shared/src/planner.ts";
import { DEMO_HOUSEHOLD, MAN_TOOLS, checkedInHousehold, householdView, manEpisodes, manNeeds, manPrayerList } from "../packages/shared/src/man.ts";
import { ELDER_PROFILES, FOCUS_AREAS, STALE_AFTER_DAYS, ageOn, childPrayer, currentDetail, editedProfile, elderForEpisode, elderPrayerSegment, focusAreasFor } from "../packages/shared/src/elder-prayer.ts";
import { ISSUE_LABELS, LIBRARY_ROWS, LIBRARY_SUMMARY, SEGMENT_LIBRARY, matchesForRow, placedSegment, sourceLabel, tagsFromAnswers } from "../packages/shared/src/segment-library.ts";
import { approvalEditsSchema, draftEditsSchema, newItemShape, plannerActionSchema } from "../packages/shared/src/schemas.ts";
import { DEMO_CHURCH_ID, DEMO_LEADER_ID, seedBoardDemo, seedDemo, seedFor } from "../packages/shared/src/seed.ts";
import { activityPath, parseActivityPath } from "../packages/shared/src/team.ts";
import { buildActivity } from "../packages/shared/src/activity.ts";
import { buildBoard } from "../packages/shared/src/views.ts";
import { citeScripture } from "../packages/shared/src/scripture.ts";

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
    assert.deepEqual(episode.segments.map((s) => s.minutes), [3, 2, 3, 2, 3, 5, 4, 3, 1]);
    assert.deepEqual(episode.segments.map((s) => s.kind), ["people", "prayer", "elder_prayer", "bible_fact", "leadership", "theology", "devotional", "brotherhood", "closing_prayer"]);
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
  for (const file of ["packages/shared/src/planner.ts", "packages/shared/src/planner-content.ts", "packages/shared/src/segment-library.ts", "packages/shared/src/elder-prayer.ts", "web/src/Planner.tsx", "web/src/Kickoff.tsx"]) {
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

// The segment library and the weekly kickoff.
const BROAD = "Humility and pride, deference, mutual submission, team dynamics, criticism, friction between men, spiritual thinness, gossip, overwork, faithfulness, envy, forgiveness, conflict, and we need to love one another.";
const rowOf = (episode, kind) => episode.segments.find((s) => s.kind === kind);
const runtime = (episode) => episode.segments.reduce((sum, s) => sum + s.minutes, episode.framing_minutes);
const kickoff = (plan, priorities = "", issues = "") => applyPlannerAction(plan, { action: "kickoff", priorities, issues });

test("the library holds 12 to 19 fully tagged segments, each with a real source", () => {
  assert.ok(SEGMENT_LIBRARY.length >= 12 && SEGMENT_LIBRARY.length <= 19);
  assert.equal(new Set(SEGMENT_LIBRARY.map((s) => s.id)).size, SEGMENT_LIBRARY.length);
  assert.equal(new Set(SEGMENT_LIBRARY.map((s) => s.source.row_id)).size, SEGMENT_LIBRARY.length, "one segment per passage");
  for (const item of SEGMENT_LIBRARY) {
    assert.ok(item.issues.length > 0 && item.issues.every((i) => ISSUE_LABELS[i]), item.id);
    assert.match(item.scripture, /\d+:\d+/, item.id);
    assert.ok(["source", "passage", "added"].includes(item.scripture_basis), item.id);
    assert.ok(LIBRARY_ROWS.includes(item.row), item.id);
    assert.ok(item.source.sermon_title && item.source.speaker, item.id);
    assert.equal(item.source.table, "public.units", item.id);
    assert.match(item.source.row_id, /^[0-9a-f-]{36}$/, item.id);
    assert.ok(item.source.date === null || /^\d{4}-\d{2}-\d{2}$/.test(item.source.date), item.id);
    assert.ok(item.adaptation_note, item.id);
    if (item.row === "devotional") assert.match(item.script, /Let's pray[\s\S]*(Amen|amen)\.$/, item.id);
  }
  assert.ok(LIBRARY_SUMMARY.every((s) => !("script" in s) && !("passage" in s) && s.issue_labels.length > 0 && s.source_label), "scripts and passages stay on the server until placed");
});

test("every script runs 2 to 4 spoken minutes, and its estimate matches its words", () => {
  for (const item of SEGMENT_LIBRARY) {
    const words = item.script.split(/\s+/).length;
    assert.ok(words >= 300 && words <= 550, `${item.id} has ${words} words`);
    assert.equal(item.minutes, Math.round(words / 150), item.id);
    assert.ok(item.minutes >= 2 && item.minutes <= 4, item.id);
  }
});

test("every quotation in a script is verbatim from its passage, and its speaker is named", () => {
  const plain = (text) => text.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  let quotes = 0;
  for (const item of SEGMENT_LIBRARY) {
    assert.ok(item.script.includes(item.source.speaker), `${item.id} names ${item.source.speaker}`);
    assert.equal((item.script.match(/"/g) ?? []).length % 2, 0, `${item.id} has balanced quotation marks`);
    const passage = plain(item.passage);
    for (const [, quote] of item.script.matchAll(/"([^"]+)"/g)) {
      assert.ok(passage.includes(plain(quote)), `${item.id} misquotes: ${quote}`);
      quotes++;
    }
    assert.ok([...item.script.matchAll(/"/g)].length >= 2, `${item.id} quotes its source`);
  }
  assert.ok(quotes > 100, `checked ${quotes} quotations`);
});

test("a script doesn't name the congregation it came from", () => {
  for (const { id, script } of SEGMENT_LIBRARY) assert.ok(!/Providence/.test(script), id);
});

test("a source that doesn't say what its tag suggests says so in its script", () => {
  const scriptOf = (id) => SEGMENT_LIBRARY.find((s) => s.id === id).script;
  assert.match(scriptOf("dev-spirit-filled-submission"), /you shouldn't borrow his name/, "Baucham reads verse 21 as submission to authority");
  assert.match(scriptOf("lead-derived-authority"), /elders in different churches/, "this passage is about elders across churches");
  assert.match(scriptOf("dev-yoke-and-weeds"), /He's not talking here about a heavy calendar/, "this passage is about the consequences of sin");
  assert.match(scriptOf("lead-get-used-to-this"), /Notice that's a question/, "Exodus doesn't report what Moses thought");
  assert.ok(!SEGMENT_LIBRARY.find((s) => s.id === "lead-get-used-to-this").issues.includes("team_dynamics"), "the Moses passage isn't about team dynamics");
});

const ASKED_FOR = {
  humility: "We need humility.",
  deference: "Men insist on their own way and don't defer.",
  mutual_submission: "Mutual submission is missing.",
  team_dynamics: "Our team dynamics are off.",
  handling_criticism: "Handling criticism.",
  relational_welds: "Friction in the relational welds.",
  spiritual_thinness: "Spiritual thinness.",
  gossip: "There's gossip.",
  weariness: "We're weary.",
  faithfulness: "Faithfulness.",
  envy: "Some envy.",
  forgiveness: "Unforgiveness and bitterness.",
  peacemaking: "Conflict and quarrels, and we need peacemakers.",
  love_one_another: "We need to love one another.",
};

test("every issue can be asked for in words and finds a segment, and every row has matches", () => {
  assert.deepEqual(Object.keys(ASKED_FOR).sort(), Object.keys(ISSUE_LABELS).sort());
  for (const [issue, words] of Object.entries(ASKED_FOR)) {
    assert.ok(tagsFromAnswers(words).includes(issue), `"${words}" reads as ${issue}`);
    assert.ok(LIBRARY_ROWS.some((row) => matchesForRow(row, [issue]).some((m) => m.issues.includes(issue))), `${issue} finds a segment`);
  }
  for (const row of LIBRARY_ROWS) {
    const segments = SEGMENT_LIBRARY.filter((s) => s.row === row);
    assert.ok(segments.length >= 4, row);
    assert.ok(segments.every((s) => matchesForRow(row, s.issues).includes(s)), `${row} segments can all be matched`);
  }
});

test("answers map to tags by whole words, and unrelated words map to none", () => {
  assert.deepEqual(tagsFromAnswers("We need humility.", "He got defensive about the complaint"), ["humility", "handling_criticism"]);
  assert.deepEqual(tagsFromAnswers("THE TEAM IS TIRED"), ["team_dynamics", "weariness"]);
  assert.deepEqual(tagsFromAnswers("Everything on this thing is the breakfast"), [], "'thing' isn't 'thin'");
  assert.deepEqual(tagsFromAnswers(""), []);
  assert.deepEqual(tagsFromAnswers(BROAD).sort(), Object.keys(ISSUE_LABELS).sort());
});

test("matches come from the right row, with the most shared tags first", () => {
  const matches = matchesForRow("leadership", ["humility", "team_dynamics"]);
  assert.ok(matches[0].issues.includes("humility") || matches[0].issues.includes("team_dynamics"));
  const both = matchesForRow("leadership", ["deference", "team_dynamics"]);
  assert.equal(both[0].id, "lead-race-to-honor", "shares both tags");
  assert.ok(matches.length > 1 && matches.every((m) => m.row === "leadership" && m.issues.some((i) => ["humility", "team_dynamics"].includes(i))));
  assert.deepEqual(matchesForRow("devotional", []), []);
  const placed = placedSegment(matches[0], ["humility"]);
  assert.deepEqual(placed.matched_issues, ["Humility"]);
  assert.equal(placed.label, "Leadership");
  assert.ok(placed.chips.includes(sourceLabel(matches[0])) && placed.chips.includes(matches[0].scripture));
  assert.ok(!("passage" in placed), "a placed row carries only its script");
});

test("a kickoff places matching segments in Leadership, Devotional and Brotherhood, each once, and tags them", () => {
  const plan = kickoff(seedPlanner(SATURDAY, CHICAGO), BROAD);
  const placed = plan.episodes.flatMap((e) => LIBRARY_ROWS.map((kind) => rowOf(e, kind))).filter((s) => s.matched_issues);
  assert.equal(placed.length, 11, "every row but Carry the Load");
  assert.equal(new Set(placed.map((s) => s.library_id)).size, placed.length);
  for (const segment of placed) assert.ok(segment.matched_issues.length > 0 && LIBRARY_ROWS.includes(segment.kind));
  for (const kind of ["people", "prayer", "elder_prayer", "bible_fact", "theology", "closing_prayer"]) {
    for (const episode of plan.episodes) assert.ok(!rowOf(episode, kind).matched_issues, kind);
  }
  assert.equal(plan.kickoff.status, "answered");
  assert.deepEqual(plannerView(plan, SATURDAY).kickoff_labels, Object.values(ISSUE_LABELS));
  assert.equal(plannerView(plan, SATURDAY).library.length, SEGMENT_LIBRARY.length);
});

test("a narrow kickoff fills only what matches, and everything else stays on its default", () => {
  const seed = seedPlanner(SATURDAY, CHICAGO);
  const plan = kickoff(seedPlanner(SATURDAY, CHICAGO), "", "He got defensive at the criticism");
  const leadership = plan.episodes.map((e) => rowOf(e, "leadership"));
  assert.equal(leadership[0].library_id, "lead-pain-of-criticism");
  assert.deepEqual(leadership.slice(1).map((s) => s.title), seed.episodes.slice(1).map((e) => rowOf(e, "leadership").title));
  assert.equal(rowOf(plan.episodes[0], "devotional").library_id, "dev-what-happens-in-prayer");
  assert.equal(rowOf(plan.episodes[0], "brotherhood").library_id, "bro-stand-with-him");
});

test("what the leader typed reaches the fresh content list, and never a script", () => {
  const plan = seedPlanner(SATURDAY, CHICAGO);
  applyPlannerAction(plan, { action: "fresh_week", note: "Breakfast moved" });
  kickoff(plan, "Humility above all, zebra-priority", "Friction with zebra-issue");
  assert.deepEqual(plan.week_notes, ["Breakfast moved", "Priorities: Humility above all, zebra-priority", "Issues: Friction with zebra-issue"]);
  assert.ok(!JSON.stringify(plan.episodes).includes("zebra"), "the words only choose segments");

  kickoff(plan, "Team dynamics");
  assert.deepEqual(plan.week_notes, ["Breakfast moved", "Priorities: Team dynamics"], "answering again replaces the old answers");
  applyPlannerAction(plan, { action: "skip_kickoff" });
  assert.deepEqual(plan.week_notes, ["Breakfast moved"], "skipping clears them");
});

test("skipping uses the scope-and-sequence defaults, and leaves an untouched plan approved", () => {
  const seed = seedPlanner(SATURDAY, CHICAGO);
  const skipped = applyPlannerAction(seedPlanner(SATURDAY, CHICAGO), { action: "skip_kickoff" });
  assert.deepEqual(skipped.episodes, seed.episodes, "nothing changed, so nothing needs approving again");
  assert.deepEqual(skipped.kickoff, { status: "skipped", priorities: "", issues: "", tags: [] });

  const changedMind = applyPlannerAction(kickoff(seedPlanner(SATURDAY, CHICAGO), BROAD), { action: "skip_kickoff" });
  for (const [index, episode] of changedMind.episodes.entries()) assert.deepEqual(episode.segments, seed.episodes[index].segments);
});

test("answers matching nothing, or no answers at all, change no episode", () => {
  const seed = seedPlanner(SATURDAY, CHICAGO);
  const plan = kickoff(seedPlanner(SATURDAY, CHICAGO), "Plan the men's breakfast");
  assert.deepEqual(plan.episodes, seed.episodes);
  assert.deepEqual(plan.kickoff.tags, []);
  assert.throws(() => kickoff(seedPlanner(SATURDAY, CHICAGO)), /skip the kickoff/);
});

test("a kickoff takes back the approval only on episodes it changed, and leaves published ones alone", () => {
  const plan = seedPlanner(SATURDAY, CHICAGO);
  applyPlannerAction(plan, { action: "publish", episode_id: "episode-1" });
  const published = JSON.stringify(plan.episodes[0]);
  kickoff(plan, "Handling criticism");
  assert.equal(JSON.stringify(plan.episodes[0]), published);
  // With Monday published, the matches go to the next open episode: Tuesday.
  assert.equal(plan.episodes[1].auto_publish, false);
  assert.equal(plan.episodes[1].revision, 2);
  assert.equal(plannerView(plan, SATURDAY).episodes[1].approved, false);
  assert.equal(rowOf(plan.episodes[3], "leadership").matched_issues, undefined);
  assert.equal(plan.episodes[3].auto_publish, true, "Thursday didn't change");
  assert.equal(plan.episodes[3].revision, 1);
});

test("Carry the Load keeps its shared needs through any kickoff", () => {
  const plan = kickoff(seedPlanner(SATURDAY, CHICAGO), BROAD);
  const row = rowOf(plan.episodes[2], "brotherhood");
  assert.equal(row.topic, "Carry the Load");
  assert.match(row.script, /Walt Brenner is recovering/);
  assert.ok(!JSON.stringify(plan).includes("Greg Novak"), "and a need not flagged shareable stays out");
});

test("rows are editable in the grid, and a later kickoff keeps what the leader changed", () => {
  const plan = kickoff(seedPlanner(SATURDAY, CHICAGO), BROAD);
  const [, second, third] = plan.episodes;
  const swapTo = SEGMENT_LIBRARY.find((s) => s.id === "dev-yoke-and-weeds");
  applyPlannerAction(plan, { action: "set_segment", episode_id: "episode-2", kind: "devotional", library_id: swapTo.id });
  assert.equal(rowOf(second, "devotional").title, swapTo.title);
  assert.equal(rowOf(second, "devotional").matched_issues, undefined, "the leader chose it, so it didn't match");
  assert.equal(second.auto_publish, false);

  applyPlannerAction(plan, { action: "set_auto", episode_id: "episode-3", on: true });
  applyPlannerAction(plan, { action: "edit_segment", episode_id: "episode-3", kind: "leadership", title: "My title", script: "My own words for the men this week." });
  assert.equal(rowOf(third, "leadership").title, "My title");
  assert.equal(third.auto_publish, false, "editing takes back the approval");

  applyPlannerAction(plan, { action: "skip_kickoff" });
  assert.equal(rowOf(second, "devotional").library_id, swapTo.id);
  assert.equal(rowOf(third, "leadership").title, "My title");

  applyPlannerAction(plan, { action: "set_segment", episode_id: "episode-2", kind: "devotional", library_id: null });
  assert.equal(rowOf(second, "devotional").title, rowOf(seedPlanner(SATURDAY, CHICAGO).episodes[1], "devotional").title);
  assert.equal(rowOf(second, "devotional").edited, undefined, "back to the default");

  assert.throws(() => applyPlannerAction(plan, { action: "set_segment", episode_id: "episode-2", kind: "leadership", library_id: swapTo.id }), /isn't in the library for this row/);
  applyPlannerAction(plan, { action: "publish", episode_id: "episode-2" });
  for (const change of [{ action: "set_segment", kind: "leadership", library_id: null }, { action: "edit_segment", kind: "leadership", title: "Late", script: "Too late." }]) {
    assert.throws(() => applyPlannerAction(plan, { ...change, episode_id: "episode-2" }), /already published/);
  }
});

test("kickoff and row-edit input is checked, and only the three library rows can be edited", () => {
  assert.deepEqual(plannerActionSchema.parse({ action: "kickoff", priorities: "  Humility ", issues: "", church_id: "other" }), { action: "kickoff", priorities: "Humility", issues: "" });
  assert.equal(plannerActionSchema.safeParse({ action: "kickoff", priorities: "x".repeat(2001), issues: "" }).success, false);
  assert.equal(plannerActionSchema.safeParse({ action: "kickoff", priorities: "No issues field" }).success, false);
  assert.equal(plannerActionSchema.safeParse({ action: "set_segment", episode_id: "episode-1", kind: "elder_prayer", library_id: null }).success, false);
  assert.equal(plannerActionSchema.safeParse({ action: "edit_segment", episode_id: "episode-1", kind: "theology", title: "T", script: "S" }).success, false);
  assert.equal(plannerActionSchema.safeParse({ action: "edit_segment", episode_id: "episode-1", kind: "leadership", title: "  ", script: "S" }).success, false);
  assert.equal(plannerActionSchema.safeParse({ action: "edit_household", episode_id: "episode-1", details: [{ area: "walk", detail: "x" }] }).success, false, "only the spec's areas");
  assert.equal(plannerActionSchema.safeParse({ action: "edit_household", episode_id: "episode-1", children: [{ name: "A", born: "soon" }] }).success, false);
  assert.equal(plannerActionSchema.safeParse({ action: "kickoff", priorities: "", issues: "", household: [{ episode_id: "episode-1", area: "work", detail: "  " }] }).success, false);
  assert.deepEqual(plannerActionSchema.parse({ action: "edit_household", episode_id: "episode-1", details: [{ area: "work", detail: " New " }], church_id: "other", as_of: "2020-01-01" }), { action: "edit_household", episode_id: "episode-1", details: [{ area: "work", detail: "New" }] });
});

// The Elder Household Prayer.
const AIRED = "2026-11-02T12:00:00.000Z";

test("every episode has an Elder Household Prayer of about 3 minutes, right after the Our People prayer", () => {
  for (const at of [SATURDAY, SATURDAY + 7 * 86_400_000, SATURDAY + 70 * 86_400_000]) {
    for (const episode of seedPlanner(at, CHICAGO).episodes) {
      const kinds = episode.segments.map((s) => s.kind);
      assert.equal(kinds.indexOf("elder_prayer"), kinds.indexOf("prayer") + 1);
      assert.equal(kinds.filter((k) => k === "elder_prayer").length, 1);
      const row = rowOf(episode, "elder_prayer");
      assert.equal(row.label, "Elder Household Prayer");
      assert.equal(row.minutes, 3);
    }
  }
});

test("the row rotates through every elder in order, across weeks", () => {
  const firstFive = Array.from({ length: ELDER_PROFILES.length }, (_, i) => elderForEpisode(i + 1).person);
  assert.deepEqual(firstFive, ELDER_PROFILES.map((p) => p.person));
  assert.equal(elderForEpisode(ELDER_PROFILES.length + 1).person, ELDER_PROFILES[0].person);
  const weekOne = seedPlanner(SATURDAY, CHICAGO).episodes.map((e) => rowOf(e, "elder_prayer").title);
  assert.deepEqual(weekOne, ["Aaron W. and his household", "Simon P. and his household", "Caleb O. and his household", "Nathan G. and his household"]);
  assert.equal(rowOf(seedPlanner(SATURDAY + 7 * 86_400_000, CHICAGO).episodes[0], "elder_prayer").title, "Isaac H. and his household", "next week carries on");
});

test("the focus areas are exactly the spec's eight, in its order", () => {
  assert.deepEqual(FOCUS_AREAS.map((a) => a.label), ["Marriage and children", "Health", "Work", "Extended family", "Neighbors and friends", "Finances, home and rest", "Ministry load and two hats", "Thanksgiving"]);
});

test("each sample field carries its own as-of date", () => {
  for (const { wife, children = [], areas } of ELDER_PROFILES) {
    if (wife) assert.ok(wife.as_of);
    for (const child of children) assert.ok(child.as_of && (!child.request || child.request.as_of));
    for (const entry of Object.values(areas)) assert.ok(entry.as_of);
  }
});

test("the script follows the spec: the family named with thanks, each prompt then silence, closing in thanksgiving", () => {
  const { script, pauses_seconds } = elderPrayerSegment(1, AIRED);
  const parts = script.split("\n\n");
  assert.match(parts[0], /^Today we pray for Aaron Whitfield's family: Hannah and the children\. We thank God for them, and we celebrate the evidence of grace we see in them\./);
  assert.match(script, /Now for Hannah\. /);
  assert.match(script, /Now for each of Aaron's children by name\. For Eli, who's 14: .*For Micah, who's 7: .*Micah has just started at a new school/);
  assert.match(script, /Let's pray for Aaron's work\. /);
  assert.equal(pauses_seconds.length, 4, "Hannah, the children, health and work");
  assert.ok(parts.at(-1).startsWith("Father, we give you thanks for Aaron"));
  for (let i = 1; i < parts.length - 1; i += 2) assert.match(parts[i + 1], /^\[Silence: \d+ seconds\]$/, "every prompt has its pause");
});

test("a child's prayer fits the child's age, and birth dates count whole years", () => {
  const on = Date.parse("2026-11-02T12:00:00Z");
  assert.equal(ageOn("2019-11-02", on), 7);
  assert.equal(ageOn("2019-11-03", on), 6);
  assert.equal(ageOn("not a date", on), null);
  assert.equal(ageOn("2030-01-01", on), null);
  assert.match(childPrayer("Ann", 3), /keep Ann safe/);
  assert.match(childPrayer("Ann", 0), /^For Ann: /);
  assert.match(childPrayer("Ann", 9), /who's 9.*faith.*school.*friends/);
  assert.match(childPrayer("Ann", 15), /who's 15.*faith.*school.*friends/);
  assert.match(childPrayer("Ann", 22), /who's 22.*walking with you/);
  assert.ok(!/school/.test(childPrayer("Ann", 22)) && !/school/.test(childPrayer("Ann", null)));
});

test("a stale wife or child isn't named, and the opening falls back to his household", () => {
  const elder = (fields) => [{ person: "Elder Fake", short_name: "Elder F.", areas: {}, ...fields }];
  const old = "2025-01-01";
  const now = "2026-10-30";
  const stale = elderPrayerSegment(1, AIRED, elder({ wife: { name: "Oldwife", as_of: old }, children: [{ name: "Oldchild", born: "2015-01-01", as_of: old }] }));
  assert.ok(!stale.script.includes("Oldwife") && !stale.script.includes("Oldchild"));
  assert.match(stale.script, /^Today we pray for Elder Fake and his household\./);
  assert.ok(stale.script.includes(FOCUS_AREAS[0].general));
  const blank = elderPrayerSegment(1, AIRED, elder({ wife: { name: "  ", as_of: now }, children: [{ name: "", born: "2015-01-01", as_of: now }] }));
  assert.match(blank.script, /^Today we pray for Elder Fake and his household\./);
  assert.match(elderPrayerSegment(1, AIRED, elder({ wife: { name: "Joy", as_of: now } })).script, /^Today we pray for Elder Fake and Joy\./);
  assert.match(elderPrayerSegment(1, AIRED, elder({ wife: { name: "Joy", as_of: now }, children: [{ name: "Sam", born: "2015-01-01", as_of: now }] })).script, /family: Joy and Sam\./);
});

test("thanksgiving is drawn last, and gives thanks rather than asking", () => {
  const areas = focusAreasFor(3, 0);
  assert.deepEqual(areas.map((a) => a.area), ["ministry_load", "marriage_children", "thanksgiving"]);
  const { script } = elderPrayerSegment(3, AIRED, [{ person: "A B", short_name: "A.", areas: {} }, { person: "C D", short_name: "C.", areas: {} }, { person: "Elder Fake", short_name: "E.", areas: { thanksgiving: { detail: "a fake grace", as_of: "2026-10-30" } } }]);
  assert.match(script, /Father, we thank you: a fake grace\./);
});

test("the row's editor gets current values and dates, and never an out-of-date value's words", () => {
  const { household } = elderPrayerSegment(3, AIRED);
  assert.equal(household.person, "Caleb Ostrander");
  assert.equal(household.wife, "", "Dana's as-of date has passed");
  assert.deepEqual(household.children, []);
  const marriage = household.fields.find((f) => f.area === "marriage_children");
  assert.deepEqual(marriage, { area: "marriage_children", label: "Marriage and children", detail: "", as_of: "2025-03-01", state: "stale" });
  const aaron = elderPrayerSegment(1, AIRED).household;
  assert.equal(aaron.wife, "Hannah");
  assert.deepEqual(aaron.children.map((c) => c.name), ["Eli", "Micah"]);
  assert.equal(aaron.fields[0].state, "current");
  const nathan = elderPrayerSegment(4, AIRED).household;
  assert.deepEqual(nathan.fields.map((f) => [f.state, f.as_of]), nathan.fields.map(() => ["empty", null]));
});

test("editing a household dates only what changed, and keeps a child's request by name", () => {
  const aaron = ELDER_PROFILES[0];
  const edited = editedProfile(aaron, { details: [{ area: "work", detail: "New work" }], children: [{ name: "Micah", born: "2019-08-21" }] }, "2026-11-01");
  assert.deepEqual(edited.areas.work, { detail: "New work", as_of: "2026-11-01" });
  assert.deepEqual(edited.areas.health, aaron.areas.health);
  assert.deepEqual(edited.wife, aaron.wife);
  assert.deepEqual(edited.children, [{ name: "Micah", born: "2019-08-21", as_of: "2026-11-01", request: aaron.children[1].request }]);
  assert.equal(aaron.areas.work.detail, "Aaron's shop is in its busiest season", "the original isn't touched");
});

test("the household is editable in the grid row, dated today, and taking back only the changed episodes' approval", () => {
  const plan = seedPlanner(SATURDAY, CHICAGO);
  applyPlannerAction(plan, { action: "set_auto", episode_id: "episode-1", on: true });
  applyPlannerAction(plan, { action: "edit_household", episode_id: "episode-1", wife: "Hanna", details: [{ area: "work", detail: "the fake new work detail" }] }, SATURDAY);
  const row = rowOf(plan.episodes[0], "elder_prayer");
  assert.match(row.script, /the fake new work detail/);
  assert.match(row.script, /Now for Hanna\./);
  assert.ok(!row.script.includes("Aaron's shop"));
  assert.equal(row.household.fields.find((f) => f.area === "work").as_of, "2026-10-31", "today, in the church's timezone");
  assert.equal(plan.episodes[0].auto_publish, false);
  assert.equal(plan.episodes[0].revision, 2);
  assert.equal(plan.episodes[1].revision, 1, "other men's episodes didn't change");
  assert.equal(ELDER_PROFILES[0].wife.name, "Hannah", "the sample itself isn't touched");
  assert.equal(seedPlanner(SATURDAY, CHICAGO).household_updates.Aaron, undefined);

  applyPlannerAction(plan, { action: "publish", episode_id: "episode-2" });
  assert.throws(() => applyPlannerAction(plan, { action: "edit_household", episode_id: "episode-2", wife: "Late" }, SATURDAY), /already published/);
});

test("a kickoff's household details reach only that man's prayer, and its priorities and issues still reach no script", () => {
  const plan = seedPlanner(SATURDAY, CHICAGO);
  applyPlannerAction(plan, { action: "kickoff", priorities: "zebra-priority", issues: "", household: [{ episode_id: "episode-2", area: "neighbors", detail: "the fake kickoff detail" }] }, SATURDAY);
  assert.match(rowOf(plan.episodes[1], "elder_prayer").script, /the fake kickoff detail/);
  assert.ok(!JSON.stringify(plan.episodes).includes("zebra"));
  for (const index of [0, 2, 3]) assert.ok(!rowOf(plan.episodes[index], "elder_prayer").script.includes("the fake kickoff detail"));
  assert.equal(plan.episodes[1].auto_publish, false, "a changed episode needs approving again");
  assert.equal(plan.episodes[3].revision, 1);
  assert.ok(!plan.week_notes.some((note) => note.includes("the fake kickoff detail")), "a household detail stays off the fresh content list");

  const skipped = applyPlannerAction(plan, { action: "skip_kickoff" }, SATURDAY);
  assert.match(rowOf(skipped.episodes[1], "elder_prayer").script, /the fake kickoff detail/, "it's his profile, not the kickoff's answer");

  const alone = seedPlanner(SATURDAY, CHICAGO);
  applyPlannerAction(alone, { action: "kickoff", priorities: "", issues: "", household: [{ episode_id: "episode-1", area: "work", detail: "the fake lone detail" }] }, SATURDAY);
  assert.match(rowOf(alone.episodes[0], "elder_prayer").script, /the fake lone detail/);

  const published = seedPlanner(SATURDAY, CHICAGO);
  applyPlannerAction(published, { action: "publish", episode_id: "episode-1" });
  assert.throws(() => applyPlannerAction(published, { action: "kickoff", priorities: "Humility", issues: "", household: [{ episode_id: "episode-1", area: "work", detail: "Late" }] }, SATURDAY), /already published/);
  assert.equal(published.kickoff, null, "a refused kickoff changes nothing");
});

test("each prayer draws 3 or 4 areas, with a different combination each time for the same man", () => {
  const known = new Set(FOCUS_AREAS.map((a) => a.label));
  const lastFor = new Map();
  for (let number = 1; number <= 500; number++) {
    const { title, chips } = elderPrayerSegment(number, AIRED);
    assert.ok(chips.length === 3 || chips.length === 4, `episode ${number}`);
    assert.equal(new Set(chips).size, chips.length);
    assert.ok(chips.every((c) => known.has(c)));
    const combination = [...chips].sort().join("|");
    assert.notEqual(lastFor.get(title), combination, `${title} repeated at episode ${number}`);
    lastFor.set(title, combination);
  }
  const firstWeek = [1, 2, 3, 4].map((number) => elderPrayerSegment(number, AIRED).chips);
  assert.equal(new Set(firstWeek.map((chips) => chips.join("|"))).size, 4, "the days of a week differ");
  assert.equal(new Set(firstWeek.flat()).size, FOCUS_AREAS.length, "and the whole set comes around within it");
});

test("the rotation holds with one elder, who prays on every episode", () => {
  const solo = [ELDER_PROFILES[0]];
  const combos = Array.from({ length: 100 }, (_, i) => elderPrayerSegment(i + 1, AIRED, solo).chips.join("|"));
  for (let i = 1; i < combos.length; i++) assert.notEqual(combos[i], combos[i - 1]);
});

test("each area is followed by 15 to 20 seconds of silence, in the script and the data", () => {
  for (let number = 1; number <= 40; number++) {
    const { chips, pauses_seconds, script } = elderPrayerSegment(number, AIRED);
    assert.ok(pauses_seconds.length >= chips.length && pauses_seconds.length <= chips.length + 1, "the wife and the children each get their own");
    assert.ok(pauses_seconds.every((s) => s >= 15 && s <= 20));
    const marked = [...script.matchAll(/\[Silence: (\d+) seconds\]/g)].map((m) => Number(m[1]));
    assert.deepEqual(marked, pauses_seconds);
    assert.match(script, /Amen\.$/);
  }
});

const fakeElder = (areas) => [{ person: "Elder Fake", short_name: "Elder F.", areas }];
const windowAreas = focusAreasFor(1, 0);

test("a current detail is prayed for; a stale, blank, undated or missing one gets the general prayer", () => {
  const [first, second, third] = windowAreas;
  const fresh = { detail: "the fake current detail", as_of: "2026-10-30" };
  const { script } = elderPrayerSegment(1, AIRED, fakeElder({ [first.area]: fresh, [second.area]: { detail: "the fake stale detail", as_of: "2025-01-01" }, [third.area]: { detail: "  ", as_of: "2026-10-30" } }));
  assert.match(script, /the fake current detail/);
  assert.ok(!script.includes("the fake stale detail"));
  assert.ok(!script.includes(first.general));
  assert.ok(script.includes(second.general));
  assert.ok(script.includes(third.general));

  const on = Date.parse(AIRED);
  const daysAgo = (days) => new Date(on - days * 86_400_000).toISOString();
  assert.equal(currentDetail({ detail: "x", as_of: daysAgo(STALE_AFTER_DAYS) }, on), "x", "the last day still counts");
  assert.equal(currentDetail({ detail: "x", as_of: daysAgo(STALE_AFTER_DAYS + 1) }, on), null);
  assert.equal(currentDetail({ detail: "x", as_of: "not a date" }, on), null);
  assert.equal(currentDetail({ detail: "", as_of: daysAgo(1) }, on), null);
  assert.equal(currentDetail(undefined, on), null);
});

test("with an empty profile the prayer is only general words, and invents nothing", () => {
  const { script } = elderPrayerSegment(1, AIRED, fakeElder({}));
  const prayers = script.split("\n\n").filter((p) => windowAreas.some((a) => p.startsWith(a.prompt("Elder"))));
  assert.deepEqual(prayers, windowAreas.map((a) => `${a.prompt("Elder")} ${a.general}`));
  assert.ok(!script.includes("you know this about their home"));
  // A general prayer can't assume a wife, a child or a job he may not have.
  const ASSUMES = /\b(wife|husband|spouse|son|daughter|kids|children|marriage|boss|job)\b/i;
  for (const { general, prompt } of FOCUS_AREAS) {
    assert.ok(!ASSUMES.test(general), general);
    assert.ok(!ASSUMES.test(prompt("Elder")), prompt("Elder"));
  }
});

test("the sample covers each case, and no out-of-date detail reaches the plan", () => {
  const stale = ELDER_PROFILES.find((p) => p.person === "Caleb Ostrander");
  assert.ok(Object.keys(stale.areas).length > 0);
  assert.deepEqual(ELDER_PROFILES.find((p) => p.person === "Nathan Greer").areas, {});

  const everything = JSON.stringify(plannerView(seedPlanner(SATURDAY, CHICAGO), SATURDAY));
  assert.match(everything, /Aaron and Hannah/, "a current detail is used");
  for (const { detail } of Object.values(stale.areas)) assert.ok(!everything.includes(detail), detail);
  const caleb = rowOf(seedPlanner(SATURDAY, CHICAGO).episodes[2], "elder_prayer");
  assert.ok(caleb.chips.includes("Marriage and children"), "his stale marriage detail was due this week, so the fallback really ran");
  assert.ok(caleb.script.includes(FOCUS_AREAS.find((a) => a.area === "marriage_children").general));
  assert.ok(!everything.includes("Dana") && !everything.includes("Jonah"), "and his family isn't named from stale fields");
  const simon = ELDER_PROFILES.find((p) => p.person === "Simon Prescott");
  const simonRow = rowOf(seedPlanner(SATURDAY, CHICAGO).episodes[1], "elder_prayer").chips;
  assert.ok(simonRow.includes("Neighbors and friends") && simonRow.includes("Extended family"), "both a current and a stale field were due");
  assert.ok(everything.includes(simon.areas.neighbors.detail));
  assert.ok(!everything.includes(simon.areas.extended_family.detail));
  assert.ok(!everything.includes(simon.children[0].request.detail) && !everything.includes(simon.areas.work.detail));
});

// Runtime.
test("the seed, a kickoff, and a skip all run 25 to 30 minutes", () => {
  const inRange = (plan) => plan.episodes.every((e) => runtime(e) >= MIN_RUNTIME_MINUTES && runtime(e) <= MAX_RUNTIME_MINUTES);
  assert.ok(inRange(seedPlanner(SATURDAY, CHICAGO)));
  assert.ok(inRange(kickoff(seedPlanner(SATURDAY, CHICAGO), BROAD)));
  assert.ok(inRange(applyPlannerAction(kickoff(seedPlanner(SATURDAY, CHICAGO), BROAD), { action: "skip_kickoff" })));
  assert.deepEqual(plannerView(seedPlanner(SATURDAY, CHICAGO), SATURDAY).episodes.map((e) => e.runtime_minutes), seedPlanner(SATURDAY, CHICAGO).episodes.map(runtime));
});

test("every combination of library segments in every episode stays within 25 to 30 minutes", () => {
  const rows = Object.fromEntries(LIBRARY_ROWS.map((row) => [row, SEGMENT_LIBRARY.filter((s) => s.row === row)]));
  let checked = 0;
  for (let index = 0; index < 4; index++) {
    for (const leadership of rows.leadership) for (const devotional of rows.devotional) for (const brotherhood of rows.brotherhood) {
      const plan = seedPlanner(SATURDAY, CHICAGO);
      for (const item of [leadership, devotional, brotherhood]) applyPlannerAction(plan, { action: "set_segment", episode_id: `episode-${index + 1}`, kind: item.row, library_id: item.id });
      const episode = plan.episodes[index];
      assert.ok(runtime(episode) >= MIN_RUNTIME_MINUTES && runtime(episode) <= MAX_RUNTIME_MINUTES, `${episode.id}: ${leadership.id}, ${devotional.id}, ${brotherhood.id} ran ${runtime(episode)}`);
      assert.equal(rowOf(episode, "elder_prayer").minutes, 3, "the elder's prayer is never what's cut");
      checked++;
    }
  }
  assert.equal(checked, 4 * rows.leadership.length * rows.devotional.length * rows.brotherhood.length);
});

test("long segments trim Theology, then Our People, and the time comes back when they go", () => {
  const plan = seedPlanner(SATURDAY, CHICAGO);
  const thursday = plan.episodes[3];
  assert.equal(runtime(thursday), 30);
  // A long fake segment for each row, so this doesn't lean on the seed's lengths.
  const long = (kind, minutes) => {
    const row = rowOf(thursday, kind);
    thursday.segments = thursday.segments.map((s) => (s === row ? { ...s, minutes } : s));
    fitRuntime(thursday);
  };
  long("leadership", 4);
  assert.equal(rowOf(thursday, "theology").minutes, 4);
  assert.equal(rowOf(thursday, "people").minutes, 3);
  long("devotional", 5);
  assert.equal(rowOf(thursday, "theology").minutes, 3);
  long("brotherhood", 4);
  assert.equal(rowOf(thursday, "people").minutes, 2);
  assert.equal(runtime(thursday), 30);
  for (const kind of LIBRARY_ROWS) applyPlannerAction(plan, { action: "set_segment", episode_id: thursday.id, kind, library_id: null });
  assert.equal(rowOf(thursday, "theology").minutes, 5);
  assert.equal(rowOf(thursday, "people").minutes, 3);
  assert.equal(runtime(thursday), 30);

  const untouched = seedPlanner(SATURDAY, CHICAGO).episodes[0];
  assert.deepEqual(fitRuntime(structuredClone(untouched)).segments, untouched.segments, "nothing to trim at or under the limit");
});

test("the men's needs are an allow-list: only an explicit true, and only the words he agreed to", () => {
  const needs = [
    { person: "A", short_name: "A.", need: "n", help: "h", shareable: true, pastoral_note: "private" },
    { person: "B", short_name: "B.", need: "n", help: "h", shareable: false },
    { person: "C", short_name: "C.", need: "n", help: "h" },
    { person: "D", short_name: "D.", need: "n", help: "h", shareable: "true" },
  ];
  assert.deepEqual(manNeeds(needs), [{ person: "A", short_name: "A.", need: "n", help: "h" }]);
  assert.deepEqual(manPrayerList([], needs).filter((e) => e.source === "need").map((e) => e.name), ["A"]);
  assert.deepEqual(manNeeds().map((n) => n.person), MOCK_NEEDS.filter((n) => n.shareable === true).map((n) => n.person));
});

test("the men's episodes are this week's sample plus only what the leader published", () => {
  const plan = seedPlanner(SATURDAY, CHICAGO);
  const fresh = manEpisodes(plan, SATURDAY, "https://example.test/a.wav");
  assert.equal(fresh.length, 4, "the coming week's drafts aren't in it");
  assert.ok(fresh.every((e) => e.week_of !== plan.week_of));
  for (const segment of fresh.flatMap((e) => e.segments)) {
    assert.deepEqual(Object.keys(segment).sort(), ["chips", "kind", "label", "minutes", "script", "title", "topic"]);
  }
  applyPlannerAction(plan, { action: "publish", episode_id: "episode-2" }, SATURDAY);
  assert.deepEqual(manEpisodes(plan, SATURDAY, "x").slice(4).map((e) => e.id), [`${plan.week_of}-episode-2`]);
});

test("a check-in dates only what changed, and keeps a child's unchanged details", () => {
  const now = Date.parse("2026-11-02T18:00:00Z");
  const next = checkedInHousehold(DEMO_HOUSEHOLD, {
    wife: "Laura",
    children: DEMO_HOUSEHOLD.children.map(({ name, born }) => ({ name, born })),
    details: [{ area: "work", detail: DEMO_HOUSEHOLD.areas.work.detail }, { area: "neighbors", detail: "new neighbors on the corner" }],
  }, now, CHICAGO);
  assert.deepEqual(next.wife, DEMO_HOUSEHOLD.wife);
  assert.deepEqual(next.children, DEMO_HOUSEHOLD.children);
  assert.deepEqual(next.areas.work, DEMO_HOUSEHOLD.areas.work);
  assert.deepEqual(next.areas.neighbors, { detail: "new neighbors on the corner", as_of: "2026-11-02" });
  assert.equal(next.checked_in_at, "2026-11-02T18:00:00.000Z");
  assert.equal(DEMO_HOUSEHOLD.areas.neighbors, undefined, "the sample isn't changed");
  assert.deepEqual(householdView(next, now).areas.map((a) => a.area), FOCUS_AREAS.map((a) => a.area));
  assert.equal(new Set(MAN_TOOLS).size, 7);
});


test("an activity path is the home path plus /activity", () => {
  assert.deepEqual(parseActivityPath("/grace/dturner/activity"), { church: "grace", handle: "dturner" });
  assert.deepEqual(parseActivityPath("/grace/dturner/activity/"), { church: "grace", handle: "dturner" });
  assert.equal(activityPath("grace", "dturner"), "/grace/dturner/activity");
  for (const path of ["/grace/dturner", "/grace/dturner/page", "/grace/dturner/activity/x", "/Grace/dturner/activity"]) {
    assert.equal(parseActivityPath(path), null, path);
  }
});

test("activity never includes answer bodies or scores, and still counts unshared practice", () => {
  const now = new Date("2026-11-25T17:00:00Z");
  const activity = buildActivity({
    person_id: "00000000-0000-4000-8000-000000000011",
    name: "Sam Taylor",
    initials: "ST",
    teams: ["Elders"],
    path: "/demo/staylor",
    timezone: "America/Chicago",
    now,
    last_on_page: "2026-11-24T18:00:00Z",
    assignments: { person_id: "", open_this_week: 1, done_this_week: 2, done_30d: 2, replies_30d: 0, last_at: "2026-11-20T18:00:00Z" },
    calls: { person_id: "", calls: 1, last_call: "2026-11-18T18:00:00Z", texts: 0, photos: 0, last_text: null },
    study: { person_id: "", current_week: 3, weeks_done: [1, 2], last_week_at: "2026-11-10T18:00:00Z", answers_written: 2, answers_shared: 0, last_answer_at: "2026-11-12T18:00:00Z" },
    wall: { person_id: "", cheers: 0, prayers: 0, wins: 0, last_at: null },
    care: { person_id: "", people: 0, last_at: null },
    usage: [
      { person_id: "", tool: "His page", at: "2026-11-24T18:00:00Z" },
      { person_id: "", tool: "Self check", at: "2026-11-08T18:00:00Z", detail: "must never appear" },
    ],
  });
  const answers = activity.used.find((u) => u.tool === "Practice answers");
  assert.ok(answers);
  assert.equal(answers.private, true);
  assert.match(answers.note, /private/);
  assert.equal(answers.count_label, "2 written, 0 shared");
  const check = activity.used.find((u) => u.tool === "Self check");
  assert.ok(check);
  assert.equal(check.count_label, "Completed, not shared");
  assert.equal(JSON.stringify(activity).includes("must never appear"), false);
  assert.equal(activity.unused.some((u) => u.tool === "Self check"), false);
  assert.equal(JSON.stringify(activity).includes("\u2014"), false);
});

test("citeScripture adds an ESV cite to a bare reference", () => {
  assert.equal(citeScripture("Isaiah 40:31"), "Isaiah 40:31 (ESV)");
  assert.equal(citeScripture("Isaiah 40:31 (ESV)"), "Isaiah 40:31 (ESV)");
  assert.equal(citeScripture("  Psalm 23:4  "), "Psalm 23:4 (ESV)");
  assert.equal(citeScripture("Psalm 23 (esv)"), "Psalm 23 (ESV)");
  assert.equal(citeScripture(""), "");
});
