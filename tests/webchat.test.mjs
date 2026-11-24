// The Web Bot's answer path on the call worker, and the home page address rules. Every name is fake.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { cleanTurns, handleWebChat } from "../call/src/agent/webchat.ts";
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
