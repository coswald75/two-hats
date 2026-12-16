// A call that cannot answer offers to pass the question along. A yes is stored. Nothing is sent.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Conversation } from "../call/src/agent/conversation.ts";
import { demoTextPrompt, demoVoicePrompt } from "../call/src/agent/demo.ts";
import {
  PASS_ALONG_NO,
  PASS_ALONG_OFFER,
  PASS_ALONG_YES,
  admitsGap,
  isMissingInfo,
  passAlongAnswer,
  passAlongRow,
  savePassAlongRequest,
} from "../call/src/agent/pass-along.ts";
import { agentSystemPrompt } from "../call/src/agent/prompt.ts";
import { unknownCaller } from "../call/src/agent/types.ts";

const CHURCH = "11111111-2222-4333-8444-555555555555";
const PERSON = "22222222-3333-4444-8555-666666666666";
const QUESTION = "What is the office fax number?";
const MISSING = "Say: I don't have that person on file. Do not guess a number or address.";

function dave() {
  return { ...unknownCaller(), known: true, firstName: "Dave", name: "Dave Turner", churchId: CHURCH, personId: PERSON };
}

function harness(overrides = {}) {
  const saved = [];
  const spoken = [];
  let streams = 0;
  const deps = {
    data: { findCaller: async () => null },
    fillerDelayMs: 60_000,
    savePassAlong: async (caller, question) => {
      saved.push({ name: caller.name, known: caller.known, question });
    },
    stream: async (_system, _messages, onText) => {
      streams += 1;
      if (streams === 1) return { text: "", toolCalls: [{ id: "t1", name: "contact_info", input: { name: "office" } }], stop: "tool_use" };
      onText("Sunday worship is at 10 AM.");
      return { text: "Sunday worship is at 10 AM.", toolCalls: [], stop: "end" };
    },
    runTool: async () => MISSING,
    ...overrides,
  };
  const convo = new Conversation(deps);
  convo.caller = dave();
  const signal = new AbortController().signal;
  const outbound = { text: (token) => spoken.push(token) };
  const ask = (voicePrompt) => convo.handle({ type: "prompt", voicePrompt, last: true }, outbound, signal);
  return { convo, deps, saved, spoken, streams: () => streams, ask };
}

describe("pass along on a dead end", () => {
  test("a missing lookup asks the offer and does not save or send anything yet", async () => {
    const { ask, spoken, saved, streams } = harness();
    await ask(QUESTION);
    assert.equal(spoken.join(""), PASS_ALONG_OFFER);
    assert.equal(streams(), 1);
    assert.deepEqual(saved, []);
    assert.doesNotMatch(spoken.join(""), /\u2014/);
  });

  test("yes says it will pass that along and stores who asked and what he asked", async () => {
    const { convo, deps, ask, spoken, saved } = harness();
    await ask(QUESTION);
    spoken.length = 0;
    const restored = new Conversation(deps);
    restored.restore(convo.snapshot());
    await restored.handle({ type: "prompt", voicePrompt: "Yes.", last: true }, { text: (token) => spoken.push(token) }, new AbortController().signal);
    assert.equal(spoken.join(""), PASS_ALONG_YES);
    assert.deepEqual(saved, [{ name: "Dave Turner", known: true, question: QUESTION }]);
    assert.equal(restored.passAlong, null);
  });

  test("no says no problem, stores nothing, and the next question is answered", async () => {
    const { ask, spoken, saved, streams } = harness();
    await ask(QUESTION);
    spoken.length = 0;
    await ask("No thanks.");
    assert.equal(spoken.join(""), PASS_ALONG_NO);
    assert.deepEqual(saved, []);
    spoken.length = 0;
    await ask("What time is worship?");
    assert.equal(streams(), 2);
    assert.match(spoken.join(""), /Sunday worship is at 10 AM/);
    assert.doesNotMatch(spoken.join(""), /Chris's bot/);
    assert.deepEqual(saved, []);
  });

  test("a real answer, including an empty list, is not a dead end", async () => {
    const { ask, spoken } = harness({
      stream: async (_s, _m, onText) => {
        onText("Nothing is listed in the next two weeks.");
        return { text: "Nothing is listed in the next two weeks.", toolCalls: [], stop: "end" };
      },
      runTool: async () => "No birthdays, anniversaries, or follow-ups in the next 14 days. Say so.",
    });
    await ask("Any birthdays coming up?");
    assert.equal(spoken.join(""), "Nothing is listed in the next two weeks.");
    assert.equal(isMissingInfo("No prayer needs are on file. Say so."), false);
    assert.equal(isMissingInfo("No archive match for this question. Answer the doctrine."), false);
    assert.equal(isMissingInfo(MISSING), true);
    assert.equal(isMissingInfo("That fact is not on file. You can offer service times."), true);
    assert.equal(isMissingInfo("That lookup is not available right now."), true);
  });

  test("yes and no are only the whole reply", () => {
    assert.equal(passAlongAnswer("Yes."), "yes");
    assert.equal(passAlongAnswer("Yeah, please."), "yes");
    assert.equal(passAlongAnswer("No."), "no");
    assert.equal(passAlongAnswer("No thanks."), "no");
    assert.equal(passAlongAnswer("What time is worship?"), null);
    assert.equal(passAlongAnswer("Yes, what time is worship?"), null);
    assert.equal(admitsGap("I don't have that on file."), true);
    assert.equal(admitsGap("If someone is in danger, call 911."), false);
    assert.equal(admitsGap(PASS_ALONG_OFFER), false);
  });

  test("the voice prompts ask the offer, and the text prompts do not", () => {
    const caller = dave();
    assert.match(agentSystemPrompt(caller, true, "voice"), new RegExp(PASS_ALONG_OFFER.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(agentSystemPrompt(caller, true, "voice"), /Do not email, text, or message anyone/);
    assert.doesNotMatch(agentSystemPrompt(caller, true, "sms"), /Chris's bot/);
    assert.match(demoVoicePrompt(caller), /Chris's bot/);
    assert.doesNotMatch(demoTextPrompt(caller), /Chris's bot/);
    assert.doesNotMatch(agentSystemPrompt(caller, true, "voice"), /\u2014/);
  });
});

describe("where a yes is stored", () => {
  test("the row names him and the question, and it is not a phone number or an email", () => {
    const row = passAlongRow(dave(), QUESTION, CHURCH);
    assert.equal(row.item_type, "voice");
    assert.equal(row.kind, "pass_along");
    assert.equal(row.status, "kept");
    assert.equal(row.church_id, CHURCH);
    assert.equal(row.person_id, PERSON);
    assert.equal(row.body, "Dave Turner asked: What is the office fax number?");
    assert.equal(row.summary, "Pass along from Dave Turner");
    assert.equal("phone" in row, false);
    assert.equal("email" in row, false);
    assert.equal("from_phone" in row, false);
    assert.doesNotMatch(JSON.stringify(row), /\+1|@/);
    const unknown = passAlongRow(unknownCaller(), QUESTION, CHURCH);
    assert.equal(unknown.person_id, null);
    assert.equal(unknown.body, "Unknown caller asked: What is the office fax number?");
  });

  test("saving posts only to the inbox and does not call a mail or text service", async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url: String(url), method: init.method, body: init.body });
      return new Response(JSON.stringify([{ id: "row-1" }]), { status: 201 });
    };
    const ok = await savePassAlongRequest(
      { SUPABASE_URL: "https://db.example", SUPABASE_AGENT_KEY: "test-key" },
      dave(),
      QUESTION,
      fetchImpl,
    );
    assert.equal(ok, true);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /^https:\/\/db\.example\/rest\/v1\/inbox_items/);
    assert.equal(calls[0].method, "POST");
    assert.doesNotMatch(calls[0].url, /agentmail|twilio|messages\/send/i);
    const row = JSON.parse(calls[0].body);
    assert.equal(row.body, "Dave Turner asked: What is the office fax number?");
    assert.equal(row.kind, "pass_along");
    const skipped = await savePassAlongRequest({ SUPABASE_URL: "https://db.example", SUPABASE_AGENT_KEY: "test-key" }, unknownCaller(), QUESTION, fetchImpl);
    assert.equal(skipped, false);
    assert.equal(calls.length, 1);
  });
});
