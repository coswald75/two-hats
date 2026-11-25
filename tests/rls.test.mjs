// RLS acceptance (spec §12.1). Runs the real migrations and demo seed in PGlite, with small
// stand-ins for what Supabase provides (roles, auth.uid(), storage, the realtime publication).
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { loadDatabase } from "./fake-supabase.mjs";

const CHURCH_A = "00000000-0000-4000-8000-000000000001";
const SAM = "00000000-0000-4000-8000-000000000010";
const DAVE = "00000000-0000-4000-8000-000000000011";
const MIKE = "00000000-0000-4000-8000-000000000012";
const TOM = "00000000-0000-4000-8000-000000000014";
const ALL_MEN_ITEM = "00000000-0000-4000-8000-000000000030";
const SETUP_ITEM = "00000000-0000-4000-8000-000000000031";
const DRAFT_ITEM = "00000000-0000-4000-8000-000000000032";

const CHURCH_B = "00000000-0000-4000-8000-0000000000b1";
const LEADER_B = "00000000-0000-4000-8000-0000000000b2";
const MAN_B = "00000000-0000-4000-8000-0000000000b3";
const ITEM_B = "00000000-0000-4000-8000-0000000000b4";

const USER = {
  sam: "10000000-0000-4000-8000-000000000010",
  dave: "10000000-0000-4000-8000-000000000011",
  mike: "10000000-0000-4000-8000-000000000012",
  tom: "10000000-0000-4000-8000-000000000014",
  leaderB: "10000000-0000-4000-8000-0000000000b2",
  manB: "10000000-0000-4000-8000-0000000000b3",
};

// A second church and the links from fake sign-ins to fake people.
const FIXTURES = `
  insert into auth.users (id, email) select id::uuid, id || '@example.com' from
    (values ${Object.values(USER).map((id) => `('${id}')`).join(",")}) as v(id);
  update twohats.memberships set user_id = '${USER.sam}' where person_id = '${SAM}';
  update twohats.memberships set user_id = '${USER.dave}' where person_id = '${DAVE}';
  update twohats.memberships set user_id = '${USER.mike}' where person_id = '${MIKE}';
  update twohats.memberships set user_id = '${USER.tom}' where person_id = '${TOM}';
  insert into twohats.churches (id, name, slug) values ('${CHURCH_B}', 'Other Church (sample)', 'other');
  insert into twohats.people (id, church_id, first_name, email) values
    ('${LEADER_B}', '${CHURCH_B}', 'Lee', 'lee@example.com'), ('${MAN_B}', '${CHURCH_B}', 'Nate', 'nate@example.com');
  insert into twohats.memberships (church_id, person_id, user_id, role) values
    ('${CHURCH_B}', '${LEADER_B}', '${USER.leaderB}', 'leader'), ('${CHURCH_B}', '${MAN_B}', '${USER.manB}', 'member');
  insert into twohats.items (id, church_id, type, title, status) values ('${ITEM_B}', '${CHURCH_B}', 'todo', 'Church B item', 'published');
  insert into twohats.item_targets (item_id, all_members) values ('${ITEM_B}', true);
  insert into twohats.pastoral_notes (church_id, person_id, author_id, body) values ('${CHURCH_A}', '${DAVE}', '${SAM}', 'Fake note');
  insert into twohats.imports (church_id, source, row_count) values ('${CHURCH_A}', 'csv', 1);
  insert into twohats.audit_log (church_id, action) values ('${CHURCH_A}', 'fake');
`;

let db;
before(async () => {
  db = await loadDatabase();
  await db.exec(FIXTURES);
});

// Runs one query as a signed-in user (or anon), the way PostgREST does, then rolls back.
async function as(user, query, params = []) {
  let out;
  await db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(user ? { sub: user } : {})]);
    await tx.exec(`set local role ${user ? "authenticated" : "anon"}`);
    out = await tx.query(query, params);
    await tx.rollback();
  });
  return out;
}
const ids = (rows, key = "id") => rows.map((r) => r[key]).sort();

test("every twohats table has RLS on", async () => {
  const { rows } = await db.query(`select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'twohats' and c.relkind = 'r' and not c.relrowsecurity`);
  assert.deepEqual(rows, []);
});

test("the demo seed is one leader, four men, and fake addresses only", async () => {
  const { rows } = await db.query(`select m.role, count(*)::int as n from twohats.memberships m where m.church_id = '${CHURCH_A}' group by 1 order by 1`);
  assert.deepEqual(rows, [{ role: "leader", n: 1 }, { role: "member", n: 4 }]);
  const real = await db.query(`select email from twohats.people where email not like '%@example.com'`);
  assert.deepEqual(real.rows, []);
});

test("a member sees only published items targeted to him", async () => {
  // Dave is on the setup crew; Tom isn't.
  assert.deepEqual(ids((await as(USER.dave, "select id from twohats.items")).rows), [ALL_MEN_ITEM, SETUP_ITEM]);
  assert.deepEqual(ids((await as(USER.tom, "select id from twohats.items")).rows), [ALL_MEN_ITEM]);
});

test("a member can't read drafts, even when he's in the audience", async () => {
  const { rows } = await as(USER.dave, "select id from twohats.items where id = $1", [DRAFT_ITEM]);
  assert.deepEqual(rows, []);
});

test("a member can't publish or edit an item", async () => {
  const { affectedRows } = await as(USER.dave, "update twohats.items set status = 'published' where id = $1", [DRAFT_ITEM]);
  assert.equal(affectedRows, 0);
});

test("a member sees only his own events", async () => {
  assert.deepEqual((await as(USER.mike, "select person_id from twohats.item_events")).rows, []);
  const dave = await as(USER.dave, "select distinct person_id from twohats.item_events");
  assert.deepEqual(ids(dave.rows, "person_id"), [DAVE]);
});

test("a member can mark his own item done, and nobody else's", async () => {
  const insert = "insert into twohats.item_events (church_id, item_id, person_id, kind) values ($1, $2, $3, 'done') returning id";
  assert.equal((await as(USER.mike, insert, [CHURCH_A, ALL_MEN_ITEM, MIKE])).rows.length, 1);
  await assert.rejects(as(USER.mike, insert, [CHURCH_A, ALL_MEN_ITEM, DAVE]), /row-level security/);
  // Not targeted to Tom, and drafts are out of reach too.
  await assert.rejects(as(USER.tom, insert, [CHURCH_A, SETUP_ITEM, TOM]), /row-level security/);
  await assert.rejects(as(USER.dave, insert, [CHURCH_A, DRAFT_ITEM, DAVE]), /row-level security/);
});

test("a member has no access to notes, imports, the audit log or teams", async () => {
  for (const table of ["pastoral_notes", "imports", "audit_log", "teams", "team_members", "item_targets", "episodes"]) {
    assert.deepEqual((await as(USER.dave, `select * from twohats.${table}`)).rows, [], table);
  }
});

test("a member reads only himself in people, and leaders' name and photo in the directory", async () => {
  assert.deepEqual(ids((await as(USER.dave, "select id from twohats.people")).rows), [DAVE]);
  const { rows } = await as(USER.dave, "select * from twohats.v_directory");
  assert.deepEqual(rows.map((r) => r.id), [SAM]);
  assert.deepEqual(Object.keys(rows[0]).sort(), ["church_id", "first_name", "id", "last_name", "photo_url"]);
});

test("a member can't make himself a leader", async () => {
  const { affectedRows } = await as(USER.dave, "update twohats.memberships set role = 'leader' where user_id = $1", [USER.dave]);
  assert.equal(affectedRows, 0);
});

test("a leader sees drafts and notes in his own church", async () => {
  assert.equal((await as(USER.sam, "select id from twohats.items where status = 'draft'")).rows.length, 2);
  assert.equal((await as(USER.sam, "select id from twohats.pastoral_notes")).rows.length, 1);
  assert.equal((await as(USER.sam, "select id from twohats.people")).rows.length, 5);
});

test("a leader from church A can't read church B", async () => {
  for (const table of ["items", "people", "memberships", "teams", "item_events"]) {
    const { rows } = await as(USER.sam, `select * from twohats.${table} where church_id = $1`, [CHURCH_B]);
    assert.deepEqual(rows, [], table);
  }
  assert.deepEqual((await as(USER.sam, "select id from twohats.churches where id = $1", [CHURCH_B])).rows, []);
});

test("a leader from church B can't read church A's notes", async () => {
  assert.deepEqual((await as(USER.leaderB, "select id from twohats.pastoral_notes")).rows, []);
});

test("a leader can't write into another church or target its people", async () => {
  await assert.rejects(
    as(USER.sam, "insert into twohats.items (church_id, type, title) values ($1, 'todo', 'x')", [CHURCH_B]),
    /row-level security/,
  );
  await assert.rejects(
    as(USER.sam, "insert into twohats.item_targets (item_id, person_id) values ($1, $2)", [DRAFT_ITEM, MAN_B]),
    /row-level security/,
  );
  await assert.rejects(
    as(USER.leaderB, "insert into twohats.item_targets (item_id, all_members) values ($1, true)", [DRAFT_ITEM]),
    /row-level security/,
  );
});

test("the database refuses cross-church links even for the service role", async () => {
  await assert.rejects(
    db.query("insert into twohats.item_events (church_id, item_id, person_id, kind) values ($1, $2, $3, 'done')", [CHURCH_A, ALL_MEN_ITEM, MAN_B]),
    /foreign key/,
  );
});

test("a leader can't edit the audit log", async () => {
  await assert.rejects(as(USER.sam, "delete from twohats.audit_log"), /permission denied/);
});

test("a call log reaches leaders only once approved and shared", async () => {
  await db.exec(`insert into twohats.call_logs (church_id, person_id, channel, status, shared_with_leaders) values
    ('${CHURCH_A}', '${DAVE}', 'call_it_in', 'draft', true),
    ('${CHURCH_A}', '${DAVE}', 'call_it_in', 'approved', false),
    ('${CHURCH_A}', '${DAVE}', 'call_it_in', 'approved', true)`);
  assert.equal((await as(USER.sam, "select id from twohats.call_logs")).rows.length, 1);
  assert.equal((await as(USER.dave, "select id from twohats.call_logs")).rows.length, 3);
  assert.equal((await as(USER.mike, "select id from twohats.call_logs")).rows.length, 0);
});

test("anonymous callers get nothing", async () => {
  await assert.rejects(as(null, "select * from twohats.items"), /permission denied/);
  await assert.rejects(as(null, "select * from twohats.people"), /permission denied/);
});

test("agent caller rows stay off the church roles", async () => {
  assert.equal((await as(USER.sam, "select id from twohats.households")).rows.length, 2);
  assert.equal((await as(USER.dave, "select id from twohats.households")).rows.length, 0);
  await assert.rejects(as(USER.sam, "select phone from twohats.agent_callers"), /permission denied/);
  await assert.rejects(as(USER.dave, "select phone from twohats.agent_callers"), /permission denied/);
  await assert.rejects(as(null, "select phone from twohats.agent_callers"), /permission denied/);
});

test("usage events and feed hits stay off church roles", async () => {
  await db.exec(`insert into twohats.usage_events (church_id, person_id, tool) values ('${CHURCH_A}', '${DAVE}', 'Web Bot')`);
  await db.exec(`insert into twohats.feed_hits (church_id) values ('${CHURCH_A}')`);
  await assert.rejects(as(USER.sam, "select id from twohats.usage_events"), /permission denied/);
  await assert.rejects(as(USER.dave, "select id from twohats.usage_events"), /permission denied/);
  await assert.rejects(as(null, "select id from twohats.usage_events"), /permission denied/);
  await assert.rejects(as(USER.sam, "select id from twohats.feed_hits"), /permission denied/);
  await assert.rejects(as(USER.dave, `insert into twohats.usage_events (church_id, person_id, tool) values ('${CHURCH_A}', '${DAVE}', 'Web Bot')`), /permission denied/);
});
