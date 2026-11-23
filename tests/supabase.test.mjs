// The Supabase data layer and sign-in (spec §12.2-4), end to end: the real Worker and OAuth flow, and
// supabase-js, talking to the real migrations and demo seed in PGlite through a fake PostgREST.
// Nothing here touches a cloud project.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { after, before, describe, test } from "node:test";
import { startFakeSupabase } from "./fake-supabase.mjs";
import { browser, connect, exchange, form, openSignIn, startWorker, stopWorkers } from "./helpers.mjs";

const WORKER_PORT = 8795;
const FAKE_PORT = 8796;
const LINK_FAKE_PORT = 8797;
const EMAIL = "sam@example.com";
const KEY = randomBytes(16).toString("hex");
const PASSCODE = randomBytes(24).toString("hex");

const DEMO_CHURCH = "00000000-0000-4000-8000-000000000001";
const SAM = "00000000-0000-4000-8000-000000000010";
const DAVE = "00000000-0000-4000-8000-000000000011";
const SETUP_CREW = "00000000-0000-4000-8000-000000000021";
const SEEDED_DRAFT = "00000000-0000-4000-8000-000000000032";
const OTHER_CHURCH = "00000000-0000-4000-8000-0000000000b1";
const OTHER_LEADER = "00000000-0000-4000-8000-0000000000b2";
const OTHER_MAN = "00000000-0000-4000-8000-0000000000b3";
const OTHER_TEAM = "00000000-0000-4000-8000-0000000000b5";
const OTHER_DRAFT = "00000000-0000-4000-8000-0000000000b4";

const SAM_USER = "10000000-0000-4000-8000-000000000010";
const DAVE_USER = "10000000-0000-4000-8000-000000000011";
const OTHER_USER = "10000000-0000-4000-8000-0000000000b2";

const FIXTURES = `
  insert into auth.users (id, email) values ('${SAM_USER}', 'sam@example.com'), ('${DAVE_USER}', 'dave@example.com'), ('${OTHER_USER}', 'lee@example.com');
  update twohats.memberships set user_id = '${SAM_USER}' where person_id = '${SAM}';
  update twohats.memberships set user_id = '${DAVE_USER}' where person_id = '${DAVE}';
  insert into twohats.churches (id, name, slug) values ('${OTHER_CHURCH}', 'Other Church (sample)', 'other');
  insert into twohats.people (id, church_id, first_name, last_name) values
    ('${OTHER_LEADER}', '${OTHER_CHURCH}', 'Lee', 'Other'), ('${OTHER_MAN}', '${OTHER_CHURCH}', 'Nate', 'Other');
  insert into twohats.memberships (church_id, person_id, user_id, role) values
    ('${OTHER_CHURCH}', '${OTHER_LEADER}', '${OTHER_USER}', 'leader'), ('${OTHER_CHURCH}', '${OTHER_MAN}', null, 'member');
  insert into twohats.teams (id, church_id, name) values ('${OTHER_TEAM}', '${OTHER_CHURCH}', 'Other team');
  insert into twohats.items (id, church_id, type, title, status, created_by) values ('${OTHER_DRAFT}', '${OTHER_CHURCH}', 'todo', 'Other church draft', 'draft', '${OTHER_LEADER}');
  insert into twohats.item_targets (item_id, all_members) values ('${OTHER_DRAFT}', true);
`;

after(stopWorkers);

describe("with Supabase secrets", () => {
  let fake;
  let base;
  let mcp;

  async function requestCode() {
    const flow = await openSignIn(base);
    const response = await flow.go(`${base}/authorize`, form({ handle: flow.handle, decision: "approve", email: EMAIL }));
    assert.equal(response.status, 200);
    const action = (await response.text()).match(/action="([^"]+)"/)[1];
    return { ...flow, action };
  }

  async function signInAs(userId) {
    fake.state.users[EMAIL] = userId;
    const { go, action, client, verifier } = await requestCode();
    const response = await go(`${base}${action}`, form({ code: fake.state.code }));
    assert.equal(response.status, 302);
    return connect(base, await exchange(base, client, verifier, response.headers.get("location")));
  }

  const rows = async (query, params) => (await fake.db.query(query, params)).rows;

  before(async () => {
    fake = await startFakeSupabase({ port: FAKE_PORT, key: KEY, users: { [EMAIL]: SAM_USER } });
    await fake.db.exec(FIXTURES);
    base = await startWorker(WORKER_PORT, { LEADER_EMAIL: EMAIL, LEADER_PASSCODE: PASSCODE, SUPABASE_URL: fake.url, SUPABASE_SERVICE_ROLE_KEY: KEY });
    mcp = await signInAs(SAM_USER);
  }, { timeout: 120_000 });
  after(async () => {
    await mcp?.close();
    fake?.close();
  });

  describe("signing in", () => {
    test("a non-leader email sends no code", async () => {
      const before = fake.state.otpRequests.length;
      const { go, handle } = await openSignIn(base);
      const response = await go(`${base}/authorize`, form({ handle, decision: "approve", email: "someone@example.com" }));
      assert.equal(response.status, 403);
      assert.equal(fake.state.otpRequests.length, before);
    });

    test("the code request never creates a Supabase user", async () => {
      await requestCode();
      assert.equal(fake.state.otpRequests.at(-1).create_user, false);
      assert.equal(fake.state.otpRequests.at(-1).email, EMAIL);
    });

    test("a wrong code gets a fresh form, and the right code then signs in", async () => {
      const { go, action, client, verifier } = await requestCode();
      const wrong = await go(`${base}${action}`, form({ code: "000000" }));
      assert.equal(wrong.status, 401);
      const retry = (await wrong.text()).match(/action="([^"]+)"/)[1];
      const right = await go(`${base}${retry}`, form({ code: fake.state.code }));
      assert.equal(right.status, 302);
      const second = await connect(base, await exchange(base, client, verifier, right.headers.get("location")));
      const { structuredContent } = await second.callTool({ name: "show_board", arguments: {} });
      assert.equal(structuredContent.church.name, "Grace Fellowship (sample)");
      await second.close();
    });

    test("the code step refuses a browser without the sign-in cookie", async () => {
      const { action } = await requestCode();
      const response = await browser()(`${base}${action}`, form({ code: fake.state.code }));
      assert.equal(response.status, 400);
    });

    test("a verified sign-in whose membership isn't a leader gets the refusal and no token", async () => {
      fake.state.users[EMAIL] = DAVE_USER;
      try {
        const { go, action } = await requestCode();
        const response = await go(`${base}${action}`, form({ code: fake.state.code }));
        assert.equal(response.status, 403);
        assert.match(await response.text(), /This connector is for church leaders/);
        assert.equal(response.headers.get("location"), null);
      } finally {
        fake.state.users[EMAIL] = SAM_USER;
      }
    });

    test("a failed email send says so plainly and issues nothing", async () => {
      fake.state.failOtp = true;
      try {
        const { go, handle } = await openSignIn(base);
        const response = await go(`${base}/authorize`, form({ handle, decision: "approve", email: EMAIL }));
        assert.equal(response.status, 502);
        assert.match(await response.text(), /couldn&#39;t email a code|couldn't email a code/);
        assert.equal(response.headers.get("location"), null);
      } finally {
        fake.state.failOtp = false;
      }
    });

    test("removing the membership cuts access on the next call, with the token still valid", async () => {
      const client = await signInAs(SAM_USER);
      assert.ok(!(await client.callTool({ name: "show_board", arguments: {} })).isError);
      await fake.db.query("update twohats.memberships set user_id = null where person_id = $1", [SAM]);
      try {
        const result = await client.callTool({ name: "show_board", arguments: {} });
        assert.equal(result.isError, true);
        assert.match(result.content[0].text, /church leaders/);
      } finally {
        await fake.db.query("update twohats.memberships set user_id = $1 where person_id = $2", [SAM_USER, SAM]);
        await client.close();
      }
    });
  });

  describe("the passcode fallback", () => {
    test("the page offers the email code first and the passcode as the fallback", async () => {
      const { html } = await openSignIn(base);
      assert.ok(html.indexOf('value="approve"') < html.indexOf('value="passcode"'));
      assert.match(html, /Use the passcode instead/);
    });

    test("the passcode reaches the demo church in Supabase, and nothing else", async () => {
      const { client, verifier, go, handle } = await openSignIn(base);
      const response = await go(`${base}/authorize`, form({ handle, decision: "passcode", email: EMAIL, passcode: PASSCODE }));
      assert.equal(response.status, 302);
      const viaPasscode = await connect(base, await exchange(base, client, verifier, response.headers.get("location")));
      const { structuredContent: made } = await viaPasscode.callTool({ name: "create_item", arguments: { type: "todo", title: "Via passcode" } });
      const [row] = await rows("select church_id, created_by, status from twohats.items where id = $1", [made.item.id]);
      assert.deepEqual(row, { church_id: DEMO_CHURCH, created_by: SAM, status: "draft" });
      await viaPasscode.close();
    });

    test("a wrong passcode gets no code", async () => {
      const { go, handle } = await openSignIn(base);
      const response = await go(`${base}/authorize`, form({ handle, decision: "passcode", email: EMAIL, passcode: "wrong" }));
      assert.equal(response.status, 401);
      assert.equal(response.headers.get("location"), null);
    });
  });

  describe("the tools", () => {
    test("show_board reads the demo church from the database", async () => {
      // The seed's devotional is due tomorrow, which on a Sunday is already next week's board.
      const tomorrow = new Date(Date.now() + 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
      const { structuredContent: board } = await mcp.callTool({ name: "show_board", arguments: { week_of: tomorrow } });
      assert.equal(board.church.name, "Grace Fellowship (sample)");
      assert.equal(board.team.length, 4);
      assert.ok(board.drafts.some((d) => d.id === SEEDED_DRAFT));
      assert.ok(!JSON.stringify(board).includes("Other church draft"));
      const dave = board.team.find((p) => p.name === "Dave Turner");
      assert.ok(dave.last_active);
      assert.deepEqual(dave.teams.sort(), ["Bivo men", "Setup crew"]);
      const devotional = board.this_week.find((i) => i.title === "The Lord is my shepherd");
      assert.equal(devotional.audience_label, "All the men");
      assert.equal(devotional.progress.find((p) => p.person_id === DAVE).done, true);
    });

    test("create_item saves a draft, whatever the input says", async () => {
      const { structuredContent } = await mcp.callTool({
        name: "create_item",
        arguments: { type: "devotional", title: "Sneaky", status: "published", approved_by: DAVE, church_id: OTHER_CHURCH, audience: { all_members: true } },
      });
      assert.equal(structuredContent.item.status, "draft");
      assert.equal(structuredContent.item.recipient_count, 4);
      const [row] = await rows("select church_id, status, approved_by, created_by, ai_generated from twohats.items where id = $1", [structuredContent.item.id]);
      assert.deepEqual(row, { church_id: DEMO_CHURCH, status: "draft", approved_by: null, created_by: SAM, ai_generated: true });
    });

    test("the church comes from the membership: another church's leader sees only their own", async () => {
      const other = await signInAs(OTHER_USER);
      fake.state.users[EMAIL] = SAM_USER;
      try {
        const { structuredContent: board } = await other.callTool({ name: "show_board", arguments: { church_id: DEMO_CHURCH } });
        assert.equal(board.church.name, "Other Church (sample)");
        assert.deepEqual(board.drafts.map((d) => d.id), [OTHER_DRAFT]);
        assert.equal((await other.callTool({ name: "approve_draft", arguments: { item_id: SEEDED_DRAFT } })).isError, true);
        const [row] = await rows("select status from twohats.items where id = $1", [SEEDED_DRAFT]);
        assert.equal(row.status, "draft");
      } finally {
        await other.close();
      }
    });

    test("another church's items can't be read or changed", async () => {
      for (const [name, args] of [
        ["approve_draft", { item_id: OTHER_DRAFT }],
        ["discard_draft", { item_id: OTHER_DRAFT }],
        ["dispatch_item", { item_id: OTHER_DRAFT, audience: { all_members: true } }],
      ]) {
        const result = await mcp.callTool({ name, arguments: args });
        assert.equal(result.isError, true, name);
        assert.match(result.content[0].text, /not found in this church/);
      }
      const [row] = await rows("select status from twohats.items where id = $1", [OTHER_DRAFT]);
      assert.equal(row.status, "draft");
      assert.equal((await rows("select id from twohats.item_targets where item_id = $1", [OTHER_DRAFT])).length, 1);
    });

    test("an audience from another church is refused and saves nothing", async () => {
      const count = async () => (await rows("select count(*)::int as n from twohats.items"))[0].n;
      const before = await count();
      for (const audience of [{ person_ids: [OTHER_MAN] }, { team_ids: [OTHER_TEAM] }, { person_ids: ["not-a-uuid"] }, { person_ids: [DAVE, OTHER_MAN] }]) {
        const result = await mcp.callTool({ name: "create_item", arguments: { type: "todo", title: "x", audience } });
        assert.equal(result.isError, true);
        assert.match(result.content[0].text, /isn't in this church/);
      }
      assert.equal(await count(), before);
    });

    test("a made-up item id is a plain not-found", async () => {
      const result = await mcp.callTool({ name: "approve_draft", arguments: { item_id: "nonsense" } });
      assert.match(result.content[0].text, /not found in this church/);
    });

    test("dispatch_item replaces the audience, and the item stays a draft", async () => {
      const { structuredContent: made } = await mcp.callTool({ name: "create_item", arguments: { type: "todo", title: "Crew task", audience: { all_members: true } } });
      const { structuredContent } = await mcp.callTool({ name: "dispatch_item", arguments: { item_id: made.item.id, audience: { team_ids: [SETUP_CREW, SETUP_CREW] } } });
      assert.equal(structuredContent.item.status, "draft");
      assert.equal(structuredContent.item.recipient_count, 2);
      assert.equal(structuredContent.item.audience_label, "Setup crew");
      const targets = await rows("select team_id, all_members from twohats.item_targets where item_id = $1", [made.item.id]);
      assert.deepEqual(targets, [{ team_id: SETUP_CREW, all_members: false }]);
    });

    test("approve_draft refuses a draft with no audience", async () => {
      const { structuredContent } = await mcp.callTool({ name: "create_item", arguments: { type: "todo", title: "Nobody yet" } });
      const result = await mcp.callTool({ name: "approve_draft", arguments: { item_id: structuredContent.item.id } });
      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /no audience/);
      assert.equal((await rows("select status from twohats.items where id = $1", [structuredContent.item.id]))[0].status, "draft");
    });

    test("approving publishes once, records who, and writes the audit log", async () => {
      const { structuredContent: made } = await mcp.callTool({
        name: "create_item",
        arguments: { type: "devotional", title: "Monday devotional", audience: { all_members: true }, due_at: new Date(Date.now() + 3_600_000).toISOString() },
      });
      const id = made.item.id;
      const { structuredContent: approved } = await mcp.callTool({ name: "approve_draft", arguments: { item_id: id, edits: { title: "Monday devotional, edited" } } });
      assert.equal(approved.item.status, "published");
      assert.equal(approved.item.title, "Monday devotional, edited");
      assert.equal(approved.item.approved_by, "Sam");
      assert.equal(approved.item.progress.length, 4);

      const [row] = await rows("select status, approved_by, approved_at from twohats.items where id = $1", [id]);
      assert.equal(row.status, "published");
      assert.equal(row.approved_by, SAM);
      assert.ok(row.approved_at);
      const audit = await rows("select church_id, actor, action from twohats.audit_log where target = $1", [id]);
      assert.deepEqual(audit, [{ church_id: DEMO_CHURCH, actor: SAM, action: "approve_draft" }]);

      assert.equal((await mcp.callTool({ name: "approve_draft", arguments: { item_id: id } })).isError, true);
      assert.equal((await mcp.callTool({ name: "discard_draft", arguments: { item_id: id } })).isError, true);
      assert.equal((await rows("select id from twohats.audit_log where target = $1", [id])).length, 1);
      const { structuredContent: board } = await mcp.callTool({ name: "show_board", arguments: {} });
      assert.ok(board.this_week.some((i) => i.id === id));
      assert.ok(!board.drafts.some((i) => i.id === id));
    });

    test("a man's Done from the phone shows on the board", async () => {
      const { structuredContent: made } = await mcp.callTool({ name: "create_item", arguments: { type: "todo", title: "Slice", audience: { person_ids: [DAVE] } } });
      await mcp.callTool({ name: "approve_draft", arguments: { item_id: made.item.id } });
      await fake.db.query("insert into twohats.item_events (church_id, item_id, person_id, kind) values ($1, $2, $3, 'done')", [DEMO_CHURCH, made.item.id, DAVE]);
      const { structuredContent: board } = await mcp.callTool({ name: "show_board", arguments: {} });
      const item = board.this_week.find((i) => i.id === made.item.id);
      assert.deepEqual(item.progress.map((p) => [p.person_id, p.done]), [[DAVE, true]]);
    });

    test("discarding removes a draft from the list and writes the audit log", async () => {
      const { structuredContent: made } = await mcp.callTool({ name: "create_item", arguments: { type: "todo", title: "Throw away" } });
      const { structuredContent } = await mcp.callTool({ name: "discard_draft", arguments: { item_id: made.item.id } });
      assert.equal(structuredContent.item.status, "discarded");
      const { structuredContent: list } = await mcp.callTool({ name: "list_drafts", arguments: { limit: 100 } });
      assert.ok(!list.drafts.some((d) => d.id === made.item.id));
      assert.equal((await rows("select action from twohats.audit_log where target = $1", [made.item.id]))[0].action, "discard_draft");
    });

    test("list_drafts filters and limits, and counts the total", async () => {
      const { structuredContent } = await mcp.callTool({ name: "list_drafts", arguments: { type: "devotional", limit: 1 } });
      assert.equal(structuredContent.drafts.length, 1);
      assert.ok(structuredContent.total >= 1);
      assert.equal(structuredContent.drafts[0].type, "devotional");
    });

    test("a database failure is a plain message with no database detail", async () => {
      fake.state.failTable = "items";
      try {
        const result = await mcp.callTool({ name: "list_drafts", arguments: {} });
        assert.equal(result.isError, true);
        assert.match(result.content[0].text, /Please try again/);
        assert.ok(!result.content[0].text.includes("secret detail"));
      } finally {
        fake.state.failTable = null;
      }
    });
  });

  test("every request the Worker made stayed in twohats and named the church", () => {
    const allowedUnscoped = {
      // Found by the signed-in user's own id.
      // Passcode sign-in: the leader's own address, then that person's leader membership.
      memberships: (r) => r.query.has("user_id") || r.query.has("church_id") || (r.query.has("person_id") && r.query.get("role") === "eq.leader"),
      people: (r) => /^eq\./.test(r.query.get("church_id") ?? "") || (r.method === "GET" && /^ilike\./.test(r.query.get("email") ?? "") && r.query.get("select") === "id"),
      churches: (r) => r.query.has("id"),
      // No church_id column; the ids come from church-scoped queries first.
      team_members: (r) => r.query.has("team_id"),
      item_targets: (r) => r.query.has("item_id") || [r.body].flat().every((row) => row?.item_id),
    };
    assert.ok(fake.state.requests.length > 50);
    for (const request of fake.state.requests) {
      const label = `${request.method} ${request.table}?${request.query}`;
      assert.equal(request.profile, "twohats", label);
      const scoped = allowedUnscoped[request.table]
        ? allowedUnscoped[request.table](request)
        : request.method === "POST"
          ? [request.body].flat().every((row) => row.church_id === DEMO_CHURCH || row.church_id === OTHER_CHURCH)
          : /^eq\./.test(request.query.get("church_id") ?? "");
      assert.ok(scoped, `unscoped: ${label}`);
    }
  });
});

test("every query in the Supabase store is church-scoped in the source (spec §12.4)", () => {
  const source = readFileSync(new URL("../packages/shared/src/supabase-store.ts", import.meta.url), "utf8");
  const chains = source.split(/(?=\.from\()/).slice(1).map((chunk) => chunk.split(/;\n|,\s*"[a-z ]+",?\s*\n?\s*\)/)[0]);
  assert.ok(chains.length >= 15, `found only ${chains.length} queries`);
  for (const chain of chains) {
    const table = chain.match(/\.from\(("?\w+"?)\)/)[1];
    const ok =
      /\.eq\("church_id", churchId\)/.test(chain) ||
      /church_id: churchId/.test(chain) ||
      (table === '"churches"' && /\.eq\("id", churchId\)/.test(chain)) ||
      (table === '"team_members"' && /\.in\("team_id"/.test(chain)) ||
      (table === '"item_targets"' && (/\.in\("item_id"/.test(chain) || /\.eq\("item_id", item\.id\)/.test(chain) || /\.insert\(rows\)/.test(chain)));
    assert.ok(ok, `unscoped query: ${chain.slice(0, 120)}`);
  }
  assert.ok(!/church_id: (input|args|edits)/.test(source));
});

test("the Worker never names a schema other than twohats", () => {
  for (const file of ["supabase.ts", "supabase-store.ts", "identity.ts"]) {
    const source = readFileSync(new URL(`../packages/shared/src/${file}`, import.meta.url), "utf8");
    assert.ok(!/\.schema\(/.test(source), `${file} switches schema`);
  }
  const client = readFileSync(new URL("../packages/shared/src/supabase.ts", import.meta.url), "utf8");
  assert.match(client, /db: \{ schema: "twohats" \}/);
  assert.ok(!readFileSync(new URL("../packages/shared/src/identity.ts", import.meta.url), "utf8").includes("createClient"));
});

describe("the link-demo-leader script", () => {
  const SCRIPT = new URL("../mcp-server/scripts/link-demo-leader.mjs", import.meta.url).pathname;
  const CHRIS_USER = "10000000-0000-4000-8000-0000000000c1";
  const SECOND_USER = "10000000-0000-4000-8000-0000000000c2";
  let fake;

  const linked = async () =>
    (await fake.db.query("select user_id from twohats.memberships where person_id = $1", [SAM])).rows[0].user_id;

  // Not spawnSync: the fake answers on this event loop, so the script has to run alongside it.
  const run = (...args) =>
    new Promise((resolve) => {
      const env = { ...process.env, SUPABASE_URL: fake.url, SUPABASE_SERVICE_ROLE_KEY: KEY };
      execFile(process.execPath, [SCRIPT, ...args], { env, encoding: "utf8" }, (error, stdout, stderr) =>
        resolve({ status: error ? error.code : 0, stdout, stderr }),
      );
    });

  before(async () => {
    fake = await startFakeSupabase({
      port: LINK_FAKE_PORT,
      key: KEY,
      users: { "leader@example.com": CHRIS_USER, "second@example.com": SECOND_USER, "lee@example.com": OTHER_USER },
    });
    await fake.db.exec(`insert into auth.users (id, email) values ('${CHRIS_USER}', 'leader@example.com'), ('${SECOND_USER}', 'second@example.com'), ('${OTHER_USER}', 'lee@example.com');
      insert into twohats.churches (id, name, slug) values ('${OTHER_CHURCH}', 'Other Church (sample)', 'other');
      insert into twohats.people (id, church_id, first_name) values ('${OTHER_LEADER}', '${OTHER_CHURCH}', 'Lee');
      insert into twohats.memberships (church_id, person_id, user_id, role) values ('${OTHER_CHURCH}', '${OTHER_LEADER}', '${OTHER_USER}', 'leader');`);
  });
  after(() => fake?.close());

  test("without an email it prints the usage", async () => {
    assert.equal((await run()).status, 2);
  });

  test("an unknown email changes nothing and creates no user", async () => {
    const result = await run("nobody@example.com");
    assert.equal(result.status, 1);
    assert.match(result.stderr, /No sign-in exists/);
    assert.equal(await linked(), null);
  });

  test("a sign-in that already belongs to another church is refused", async () => {
    const result = await run("lee@example.com");
    assert.equal(result.status, 1);
    assert.match(result.stderr, /already belongs/);
    assert.equal(await linked(), null);
  });

  test("it links only the demo leader's row, ignoring email case, and never prints the key", async () => {
    const before = (await fake.db.query("select person_id, user_id, role from twohats.memberships where person_id <> $1 order by person_id", [SAM])).rows;
    const result = await run("LEADER@example.com");
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Linked leader@example\.com to the demo leader of Grace Fellowship \(sample\)/);
    assert.ok(!(result.stdout + result.stderr).includes(KEY));
    assert.equal(await linked(), CHRIS_USER);
    const afterRows = (await fake.db.query("select person_id, user_id, role from twohats.memberships where person_id <> $1 order by person_id", [SAM])).rows;
    assert.deepEqual(afterRows, before);
    const person = (await fake.db.query("select first_name, email from twohats.people where id = $1", [SAM])).rows[0];
    assert.deepEqual(person, { first_name: "Sam", email: "sam@example.com" });
  });

  test("running it again changes nothing", async () => {
    const result = await run("leader@example.com");
    assert.equal(result.status, 0);
    assert.match(result.stdout, /already linked/);
    assert.equal(await linked(), CHRIS_USER);
  });

  test("it won't take over a demo leader linked to someone else", async () => {
    const result = await run("second@example.com");
    assert.equal(result.status, 1);
    assert.match(result.stderr, /different sign-in/);
    assert.equal(await linked(), CHRIS_USER);
  });
});
