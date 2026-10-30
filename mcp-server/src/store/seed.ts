// Mock data. EVERYTHING HERE IS FAKE, and the ids match supabase/seed/demo.sql.
// Dates are relative to the moment of seeding, so the sample week always looks current.
import type { Audience, ItemStatus, ItemType } from "./types";

export interface MockPerson {
  id: string;
  first_name: string;
  last_name: string;
  role: "leader" | "member";
}
export interface MockTeam {
  id: string;
  name: string;
  person_ids: string[];
}
export interface MockItem {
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
  created_by: string;
  created_at: string;
  approved_by: string | null;
  approved_at: string | null;
  audience: Audience | null;
}
export interface MockEvent {
  item_id: string;
  person_id: string;
  kind: "seen" | "done" | "undone" | "reply";
  at: string;
}
export interface MockAudit {
  actor: string;
  action: string;
  target: string;
  at: string;
}
export interface MockDb {
  church: { name: string; timezone: string };
  people: MockPerson[];
  teams: MockTeam[];
  items: MockItem[];
  events: MockEvent[];
  audit: MockAudit[];
}

export const DEMO_CHURCH_ID = "00000000-0000-4000-8000-000000000001";
export const DEMO_LEADER_ID = "00000000-0000-4000-8000-000000000010";
const DAVE = "00000000-0000-4000-8000-000000000011";
const MIKE = "00000000-0000-4000-8000-000000000012";
const BEN = "00000000-0000-4000-8000-000000000013";
const TOM = "00000000-0000-4000-8000-000000000014";
const BIVO_MEN = "00000000-0000-4000-8000-000000000020";
const SETUP_CREW = "00000000-0000-4000-8000-000000000021";

const HOUR = 3_600_000;

export function seedDemo(now = Date.now()): MockDb {
  const at = (hours: number) => new Date(now + hours * HOUR).toISOString();
  const item = (fields: Pick<MockItem, "id" | "type" | "title"> & Partial<MockItem>): MockItem => ({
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

/** Any church other than the demo starts empty: real tenants never see sample rows. */
export function seedFor(churchId: string, now = Date.now()): MockDb {
  if (churchId === DEMO_CHURCH_ID) return seedDemo(now);
  return { church: { name: "Your church", timezone: "America/Chicago" }, people: [], teams: [], items: [], events: [], audit: [] };
}
