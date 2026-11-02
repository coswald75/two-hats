// Mock data. EVERYTHING HERE IS FAKE, and the ids match supabase/seed/demo.sql.
// Dates are relative to the moment of seeding, so the sample week always looks current.
import type { ManHousehold } from "./man.ts";
import type { ChurchData, Item } from "./views.ts";

export interface MockAudit {
  actor: string;
  action: string;
  target: string;
  at: string;
}
export interface MockDb extends ChurchData {
  audit: MockAudit[];
  /** What each man told us in his check-in, by person. Absent until the first one. */
  households?: Record<string, ManHousehold>;
}

export const DEMO_CHURCH_ID = "00000000-0000-4000-8000-000000000001";
export const DEMO_LEADER_ID = "00000000-0000-4000-8000-000000000010";
const DAVE = "00000000-0000-4000-8000-000000000011";
/** The man the demo sign-in opens the iPhone app as. */
export const DEMO_MAN_ID = DAVE;
const MIKE = "00000000-0000-4000-8000-000000000012";
const BEN = "00000000-0000-4000-8000-000000000013";
const TOM = "00000000-0000-4000-8000-000000000014";
const BIVO_MEN = "00000000-0000-4000-8000-000000000020";
const SETUP_CREW = "00000000-0000-4000-8000-000000000021";

const HOUR = 3_600_000;

export function seedDemo(now = Date.now()): MockDb {
  const at = (hours: number) => new Date(now + hours * HOUR).toISOString();
  const item = (fields: Pick<Item, "id" | "type" | "title"> & Partial<Item>): Item => ({
    body: null,
    scripture_ref: null,
    media_url: null,
    due_at: null,
    status: "draft",
    ai_generated: true,
    source_note: null,
    created_by: DEMO_LEADER_ID,
    created_at: at(-30),
    approved_by: null,
    approved_at: null,
    audience: null,
    ...fields,
  });
  const published = { status: "published" as const, approved_by: DEMO_LEADER_ID, approved_at: at(-24), due_at: at(1) };
  return {
    church: { name: "Grace Fellowship (sample)", timezone: "America/Chicago" },
    people: [
      { id: DEMO_LEADER_ID, first_name: "Sam", last_name: "Whitfield", role: "leader" },
      { id: DAVE, first_name: "Dave", last_name: "Turner", role: "member" },
      { id: MIKE, first_name: "Mike", last_name: "Alvarez", role: "member" },
      { id: BEN, first_name: "Ben", last_name: "Okafor", role: "member" },
      { id: TOM, first_name: "Tom", last_name: "Reyes", role: "member" },
    ],
    teams: [
      { id: BIVO_MEN, name: "Bivo men", person_ids: [DAVE, MIKE, BEN, TOM] },
      { id: SETUP_CREW, name: "Setup crew", person_ids: [DAVE, BEN] },
    ],
    items: [
      item({
        ...published,
        id: "00000000-0000-4000-8000-000000000030",
        type: "devotional",
        title: "The Lord is my shepherd",
        body: "Read Psalm 23 slowly before work. Where do you need to be led this week?",
        scripture_ref: "Psalm 23",
        audience: { all_members: true },
      }),
      item({
        ...published,
        id: "00000000-0000-4000-8000-000000000031",
        type: "todo",
        title: "Confirm your Saturday setup shift",
        body: "Reply if you can't make it.",
        ai_generated: false,
        audience: { team_ids: [SETUP_CREW] },
      }),
      item({
        id: "00000000-0000-4000-8000-000000000032",
        type: "devotional",
        title: "Walking through the valley",
        body: "A short reflection for the men on fear and God's nearness at work.",
        scripture_ref: "Psalm 23:4",
        source_note: "Drafted in Claude from sample sermon notes",
        audience: { all_members: true },
      }),
      item({
        id: "00000000-0000-4000-8000-000000000033",
        type: "announcement",
        title: "Men's breakfast moves to 8 AM",
        body: "Same place, one hour later this Saturday.",
      }),
      // Last week's item, which only gives Mike a last-active date for the "quiet" signal.
      item({
        id: "00000000-0000-4000-8000-000000000034",
        type: "assignment",
        title: "Read Nehemiah 1",
        status: "archived",
        approved_by: DEMO_LEADER_ID,
        approved_at: at(-24 * 14),
        audience: { all_members: true },
      }),
    ],
    events: [
      { item_id: "00000000-0000-4000-8000-000000000030", person_id: DAVE, kind: "seen", at: at(-20) },
      { item_id: "00000000-0000-4000-8000-000000000030", person_id: DAVE, kind: "done", at: at(-19) },
      { item_id: "00000000-0000-4000-8000-000000000030", person_id: BEN, kind: "seen", at: at(-6) },
      { item_id: "00000000-0000-4000-8000-000000000030", person_id: BEN, kind: "reply", at: at(-6) },
      { item_id: "00000000-0000-4000-8000-000000000031", person_id: BEN, kind: "done", at: at(-5) },
      { item_id: "00000000-0000-4000-8000-000000000034", person_id: MIKE, kind: "done", at: at(-24 * 9) },
    ],
    audit: [],
  };
}

const WEEK_HOURS = 24 * 7;

/**
 * The demo for the web board: the same church as seedDemo, plus episodes and the Pathway. Kept apart
 * because seedDemo matches supabase/seed/demo.sql, and neither has this data yet.
 */
export function seedBoardDemo(now = Date.now()): MockDb {
  const db = seedDemo(now);
  const at = (hours: number) => new Date(now + hours * HOUR).toISOString();
  const AUDIO = "/demo/sample-episode.wav";
  const base = { ...db.items[0]!, body: null, scripture_ref: null, source_note: null, audience: { all_members: true as const } };
  db.items.push(
    {
      ...base,
      id: "00000000-0000-4000-8000-000000000040",
      type: "assignment",
      title: "Read Nehemiah 2 this week",
      body: "Note one place Nehemiah prays before he acts.",
      scripture_ref: "Nehemiah 2",
      ai_generated: false,
      due_at: at(1),
    },
    {
      ...base,
      id: "00000000-0000-4000-8000-000000000041",
      type: "podcast",
      title: "The Lord is my shepherd",
      body: "Psalm 23 for the drive to work: green pastures, the valley, the table.",
      scripture_ref: "Psalm 23",
      media_url: AUDIO,
      created_at: at(-WEEK_HOURS - 30),
      approved_at: at(-WEEK_HOURS),
      due_at: at(-WEEK_HOURS + 48),
    },
    {
      ...base,
      id: "00000000-0000-4000-8000-000000000042",
      type: "podcast",
      title: "Prayer before the plan",
      body: "Nehemiah wept and prayed before he asked the king for anything.",
      scripture_ref: "Nehemiah 1",
      media_url: AUDIO,
      created_at: at(-2 * WEEK_HOURS - 30),
      approved_at: at(-2 * WEEK_HOURS),
      due_at: at(-2 * WEEK_HOURS + 48),
    },
    {
      ...base,
      id: "00000000-0000-4000-8000-000000000043",
      type: "podcast",
      title: "Walking through the valley",
      body: "A draft episode on fear and God's nearness at work, for the men to hear on Monday.",
      scripture_ref: "Psalm 23:4",
      media_url: AUDIO,
      status: "draft",
      source_note: "Script drafted in Claude from sample sermon notes",
      created_at: at(-3),
      approved_by: null,
      approved_at: null,
      due_at: null,
    },
  );
  db.events.push(
    { item_id: "00000000-0000-4000-8000-000000000040", person_id: TOM, kind: "seen", at: at(-9) },
    { item_id: "00000000-0000-4000-8000-000000000040", person_id: TOM, kind: "done", at: at(-8) },
    { item_id: "00000000-0000-4000-8000-000000000040", person_id: DAVE, kind: "seen", at: at(-7) },
    { item_id: "00000000-0000-4000-8000-000000000041", person_id: DAVE, kind: "played", at: at(-WEEK_HOURS + 20) },
    { item_id: "00000000-0000-4000-8000-000000000041", person_id: BEN, kind: "played", at: at(-WEEK_HOURS + 30) },
    { item_id: "00000000-0000-4000-8000-000000000041", person_id: TOM, kind: "played", at: at(-WEEK_HOURS + 40) },
    { item_id: "00000000-0000-4000-8000-000000000042", person_id: BEN, kind: "played", at: at(-2 * WEEK_HOURS + 26) },
  );
  db.pathway = [
    { person_id: BEN, stage: "Candidate", bible_exam_score: 94, next_assignment: "Preach the candidate sermon" },
    { person_id: DAVE, stage: "Bible exam", bible_exam_score: 72, next_assignment: "Retake the Old Testament section" },
    { person_id: TOM, stage: "Study", bible_exam_score: null, next_assignment: "Finish the Pentateuch reading plan" },
    { person_id: MIKE, stage: "Inquiry", bible_exam_score: null, next_assignment: "Meet with Pastor Sam about the calling" },
  ];
  // Mike's stays older than his "quiet 9 days" signal, and Tom has room to show a short list.
  db.tool_uses = [
    { person_id: DAVE, tool: "Bible Exam", at: at(-3) },
    { person_id: DAVE, tool: "Podcasts", at: at(-7) },
    { person_id: DAVE, tool: "This Week", at: at(-19) },
    { person_id: DAVE, tool: "Pathway", at: at(-52) },
    { person_id: DAVE, tool: "Bible Exam", at: at(-76) },
    { person_id: MIKE, tool: "This Week", at: at(-24 * 9 - 2) },
    { person_id: BEN, tool: "This Week", at: at(-5) },
    { person_id: BEN, tool: "Pathway", at: at(-30) },
    { person_id: BEN, tool: "Bible Exam", at: at(-54) },
    { person_id: TOM, tool: "This Week", at: at(-8) },
    { person_id: TOM, tool: "Podcasts", at: at(-41) },
  ];
  return db;
}

/** Any church other than the demo starts empty: real tenants never see sample rows. */
export function seedFor(churchId: string, now = Date.now(), demo = seedDemo): MockDb {
  if (churchId === DEMO_CHURCH_ID) return demo(now);
  return { church: { name: "Your church", timezone: "America/Chicago" }, people: [], teams: [], items: [], events: [], audit: [] };
}
