// The Web Bot's answer path on the call worker, and the home page address rules. Every name is fake.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { cleanTurns, handleWebChat, MAX_TURNS, WEB_MAX_TOKENS } from "../call/src/agent/webchat.ts";
import { handbookAllowed, handbookKey, handbookTool, searchHandbook } from "../call/src/agent/handbook.ts";
import { assignHandles, churchPathSlug, handleBase, parseHomePath } from "../packages/shared/src/team.ts";

const CHURCH = "11111111-2222-4333-8444-555555555555";
const PERSON = "22222222-2222-4333-8444-555555555555";
const PHONE = "+15555550142";
const TOKEN = "webchat-test-token";

describe("home page addresses", () => {
  test("church is its first word, man is first initial plus last name, letters only", () => {
    assert.equal(churchPathSlug("Providence Community Church"), "providence");
    assert.equal(churchPathSlug("St. Mark's Chapel"), "st");
    assert.equal(churchPathSlug(""), "church");
    assert.equal(churchPathSlug("Bots Church"), "church");
    assert.equal(handleBase("Jim", "O'Neil-Smith"), "joneilsmith");
    assert.equal(handleBase("José", "Núñez"), "jnunez");
    assert.equal(handleBase("Cher", null), "cher");
  });

  test("a repeat handle gets a number, in order", () => {
    const men = assignHandles([{ first_name: "Noah", last_name: "Lake" }, { first_name: "Ned", last_name: "Lake" }, { first_name: "Nate", last_name: "Lake" }, { first_name: "Noah", last_name: "Larsen" }]);
    assert.deepEqual(men.map((m) => m.handle), ["nlake", "nlake2", "nlake3", "nlarsen"]);
  });

  test("only /church/handle reads as a home page, never a board page", () => {
    assert.deepEqual(parseHomePath("/grace/jsmith"), { church: "grace", handle: "jsmith" });
    assert.deepEqual(parseHomePath("/grace/jsmith2/"), { church: "grace", handle: "jsmith2" });
    for (const path of ["/bots/aa", "/podcasts/kickoff", "/onboarding/database", "/api/team", "/grace", "/grace/j-smith", "/Grace/jsmith", "/grace/jsmith/x"]) assert.equal(parseHomePath(path), null, path);
  });
});

describe("web chat turns", () => {
  test("keeps the last turns, starts and ends with the man, clips each", () => {
    const turns = cleanTurns([{ role: "assistant", content: "hi" }, { role: "user", content: "a".repeat(5000) }, { role: "system", content: "x" }, { role: "user", content: " When is service? " }]);
    assert.equal(turns.length, 1);
    assert.equal(turns[0].content, "When is service?");
    assert.deepEqual(cleanTurns([{ role: "user", content: "q" }, { role: "assistant", content: "a" }]), []);
    assert.deepEqual(cleanTurns("nope"), []);
  });
});

function fakeData(caller) {
  return { configured: () => true, findCaller: async (phone) => (phone === PHONE ? caller : null) };
}
const known = { known: true, churchId: CHURCH, personId: PERSON, firstName: "Test", churchName: "Test Church", pinHash: null };
const post = (body, token = TOKEN) =>
  new Request("https://call.example/webchat", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
const ask = { church_id: CHURCH, phone: PHONE, messages: [{ role: "user", content: "When is Sunday service?" }] };

describe("/webchat", () => {
  test("needs the shared token", async () => {
    assert.equal((await handleWebChat(post(ask), {})).status, 503);
    assert.equal((await handleWebChat(post(ask, "wrong"), { ANNOUNCE_TOKEN: TOKEN })).status, 403);
  });

  test("answers only for a man on that church's line", async () => {
    const env = { ANNOUNCE_TOKEN: TOKEN };
    const answer = async () => "Sunday service is at 10:30.";
    assert.equal((await handleWebChat(post({ ...ask, phone: "+15555550199" }), env, { data: fakeData(known), answer })).status, 403);
    assert.equal((await handleWebChat(post({ ...ask, church_id: PERSON }), env, { data: fakeData(known), answer })).status, 403);
    const ok = await handleWebChat(post(ask), env, { data: fakeData(known), answer });
    assert.equal(ok.status, 200);
    assert.equal((await ok.json()).reply, "Sunday service is at 10:30.");
  });

  test("the reply runs through the model with the web line, and never prays in its own voice", async () => {
    let sent;
    const fetchImpl = async (input, init) => {
      if (String(input).startsWith("https://api.anthropic.com/")) {
        sent = JSON.parse(init.body);
        return Response.json({ content: [{ type: "text", text: "Service is at 10:30 \u2014 see you there. I'll be praying for you." }], stop_reason: "end_turn" });
      }
      return Response.json([]);
    };
    const response = await handleWebChat(post(ask), { ANNOUNCE_TOKEN: TOKEN, ANTHROPIC_API_KEY: "k" }, { data: fakeData(known), fetchImpl });
    const { reply } = await response.json();
    assert.match(sent.system, /web chat/);
    assert.equal(sent.messages.at(-1).content, "When is Sunday service?");
    assert.doesNotMatch(reply, /\u2014/);
    assert.doesNotMatch(reply, /I'll be praying/i);
    assert.match(reply, /10:30/);
  });
});

describe("Web Bot, loosened for long studies (Nov 27)", () => {
  test("keeps up to 40 turns and long turns", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `turn ${i} ${"x".repeat(6000)}` }));
    many.push({ role: "user", content: "last" });
    const turns = cleanTurns(many);
    assert.ok(turns.length >= 39 && turns.length <= 40);
    assert.ok(turns.some((t) => t.content.length > 6000));
    assert.equal(MAX_TURNS, 40);
  });

  test("asks the model for a long answer, and the web line lifts the two-sentence rule", async () => {
    let sent;
    const fetchImpl = async (input, init) => {
      if (String(input).startsWith("https://api.anthropic.com/")) {
        sent = JSON.parse(init.body);
        return Response.json({ content: [{ type: "text", text: "A long study." }], stop_reason: "end_turn" });
      }
      return Response.json([]);
    };
    await handleWebChat(post(ask), { ANNOUNCE_TOKEN: TOKEN, ANTHROPIC_API_KEY: "k" }, { data: fakeData(known), fetchImpl });
    assert.equal(sent.max_tokens, WEB_MAX_TOKENS);
    assert.ok(WEB_MAX_TOKENS >= 4000);
    assert.match(sent.system, /does not apply here/);
    assert.ok(!sent.tools.some((t) => t.name === "leader_handbook"), "no handbook for another church");
  });
});

describe("leader handbook (Providence Web Bot only)", () => {
  const PROV = "62f1aae3-b639-4a6e-9ada-358dbdff774e";
  const kv = (text) => ({ get: async (key) => (key === handbookKey(PROV) ? text : null) });
  const doc = "# Handbook\nIntro\n## 9. Greeter Team\n- Leads: Pat Sample\n- Arrive 30 minutes early.\n## 7. Communion Ministry\n- Prepare the table.\n";

  test("only a known Providence man with the store bound, never the demo", () => {
    const env = { CHURCH_DOCS: kv(doc) };
    assert.equal(handbookAllowed(env, { ...known, churchId: PROV }), true);
    assert.equal(handbookAllowed(env, { ...known, churchId: PROV, demo: true }), false);
    assert.equal(handbookAllowed(env, { ...known, churchId: CHURCH }), false);
    assert.equal(handbookAllowed(env, { ...known, churchId: PROV, known: false }), false);
    assert.equal(handbookAllowed({}, { ...known, churchId: PROV }), false);
  });

  test("search returns the matching section, and an empty query lists sections", async () => {
    assert.match(searchHandbook(doc, "greeter arrive"), /Arrive 30 minutes early/);
    assert.doesNotMatch(searchHandbook(doc, "greeter arrive"), /Prepare the table/);
    assert.match(searchHandbook(doc, ""), /Greeter Team; 7\. Communion Ministry/);
    assert.match(await handbookTool({ CHURCH_DOCS: kv(doc) }, { ...known, churchId: PROV }, "communion"), /Prepare the table/);
    assert.match(await handbookTool({ CHURCH_DOCS: kv(doc) }, { ...known, churchId: PROV, demo: true }, "communion"), /not available/);
  });

  test("the Providence web chat offers the handbook tool", async () => {
    let sent;
    const fetchImpl = async (input, init) => {
      if (String(input).startsWith("https://api.anthropic.com/")) {
        sent = JSON.parse(init.body);
        return Response.json({ content: [{ type: "text", text: "ok" }], stop_reason: "end_turn" });
      }
      return Response.json([]);
    };
    const prov = { ...known, churchId: PROV };
    await handleWebChat(post({ ...ask, church_id: PROV }), { ANNOUNCE_TOKEN: TOKEN, ANTHROPIC_API_KEY: "k", CHURCH_DOCS: kv(doc) }, { data: fakeData(prov), fetchImpl });
    assert.ok(sent.tools.some((t) => t.name === "leader_handbook"));
  });
});
