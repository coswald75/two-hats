// The judge demo line: routing, the made-up demo church, caps, and the call time limit.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Conversation } from "../call/src/agent/conversation.ts";
import { DemoLinePastoralData, withDemoLine } from "../call/src/agent/data.ts";
import {
  DEMO_CALL_SECONDS,
  DEMO_END_HANDOFF,
  DEMO_GREETING,
  DEMO_GUEST_PERSON_ID,
  DEMO_LINE_CHURCH_ID,
  DEMO_WRAP,
  demoCaller,
  demoFacts,
  demoLineReady,
  demoLookup,
  emailIn,
  withoutEmail,
  validEmail,
} from "../call/src/agent/demo.ts";
import { admit, admitWebEmail, demoLimits, emptyState, endCall, refundWebEmail, WEB_DEMO_EMAILS_PER_DAY, WEB_DEMO_EMAILS_PER_VISITOR } from "../call/src/agent/demo-gate.ts";
import { agentSystemPrompt } from "../call/src/agent/prompt.ts";
import { reportRecipient } from "../call/src/agent/report.ts";
import { greetingFor, setDemoTimeLimit } from "../call/src/agent/route.ts";
import { callFrom } from "../call/src/agent/message.ts";
import { AGENT_TOOL_SCHEMAS, DEMO_VOICE_TOOL_SCHEMAS, DEMO_WEB_TOOL_SCHEMAS, runTool, VOICE_TOOL_SCHEMAS } from "../call/src/agent/tools.ts";
import { DemoMailer } from "../call/src/mail.ts";
import { PROVIDENCE_CHURCH_ID } from "../call/src/agent/church.ts";

const ON = { DEMO_LINE: "on", TEST_EMAIL_TO: "plans@example.com" };
const KNOWN = {
  known: true,
  personId: "person-chris",
  churchId: PROVIDENCE_CHURCH_ID,
  churchName: "Providence Community Church",
  name: "Chris Test",
  firstName: "Chris",
  email: "chris@example.com",
  pinHash: null,
  upcoming: null,
  smsWelcomeSentAt: "2026-11-01T00:00:00Z",
};

/** A live source that knows one number, and fails loudly if a demo read ever reaches it. */
function liveSource() {
  const touched = [];
  return {
    touched,
    configured: () => true,
    findCaller: async (phone) => (phone === "+19135550199" ? { ...KNOWN } : null),
    hasPeople: async (churchId) => { touched.push(`hasPeople:${churchId}`); return true; },
    lookupPerson: async (_name, churchId) => { touched.push(`lookup:${churchId}`); return { name: "Real Person", teams: [], role: null, family: null, birthday: null, anniversary: null, kids: null, lastContact: null, nextFollowUp: null, prayerNeed: "real", phone: "+19135551234" }; },
    prayerNeeds: async (churchId) => { touched.push(`prayer:${churchId}`); return [{ name: "Real Person", need: "real" }]; },
    searchTeaching: async () => [{ kind: "book", title: "Body of Divinity", author: "Thomas Watson", date: null, excerpt: "Justification is an act of God's free grace." }],
    recordCall: async (record) => { touched.push(`record:${record.churchId}:${record.summary}`); },
  };
}

describe("demo line routing", () => {
  test("a number not on the caller table becomes a demo guest; a known number is unchanged", async () => {
    const live = liveSource();
    const data = withDemoLine(ON, live);
    const stranger = await data.findCaller("+15005550006");
    assert.equal(stranger.demo, true);
    assert.equal(stranger.churchId, DEMO_LINE_CHURCH_ID);
    assert.equal(stranger.personId, DEMO_GUEST_PERSON_ID);
    assert.equal(stranger.email, null);
    const chris = await data.findCaller("+19135550199");
    assert.deepEqual(chris, KNOWN);
    assert.equal(chris.demo, undefined);
  });

  test("off by default, and never on when it points at a real church", async () => {
    const live = liveSource();
    assert.equal(withDemoLine({}, live), live);
    assert.equal(await withDemoLine({}, live).findCaller("+15005550006"), null);
    assert.equal(demoLineReady({ DEMO_LINE: "on", DEMO_LINE_CHURCH_ID: PROVIDENCE_CHURCH_ID }), false);
    assert.equal(demoLineReady({ DEMO_LINE: "on" }), true);
  });

  test("demo people and prayer reads never reach the database; real churches still do", async () => {
    const live = liveSource();
    const data = new DemoLinePastoralData(live, ON);
    const ray = await data.lookupPerson("Ray Delgado", DEMO_LINE_CHURCH_ID);
    assert.equal(ray.name, "Ray Delgado");
    assert.match(ray.phone, /555-0182/);
    const needs = await data.prayerNeeds(DEMO_LINE_CHURCH_ID);
    assert.ok(needs.length >= 3);
    assert.ok(needs.every((need) => need.need !== "real"));
    assert.deepEqual(live.touched, []);
    await data.lookupPerson("Someone", PROVIDENCE_CHURCH_ID);
    assert.deepEqual(live.touched, [`lookup:${PROVIDENCE_CHURCH_ID}`]);
    await data.recordCall({ churchId: DEMO_LINE_CHURCH_ID, personId: DEMO_GUEST_PERSON_ID, phone: null, summary: "Live conversation." });
    assert.match(live.touched.at(-1), /^record:be49e573.*:Demo line\. Live conversation\.$/);
  });

  test("the greeting names the demo church; a team caller still hears his own", async () => {
    const data = withDemoLine(ON, liveSource());
    const demo = await greetingFor(ON, "+15005550006", { data });
    assert.equal(demo.demo, true);
    assert.equal(demo.text, DEMO_GREETING);
    assert.match(demo.text, /Demo Community Church, a made-up sample church/);
    const chris = await greetingFor(ON, "+19135550199", { data });
    assert.equal(chris.demo, false);
    assert.match(chris.text, /^Hey Chris, what are you calling about today\?/);
  });
});

describe("demo tools", () => {
  const guest = () => demoCaller(ON, "+15005550006");
  const noNetwork = async (url) => { throw new Error(`no network in this test: ${url}`); };

  test("church facts, calendar, sermons, and dates come from the demo church, not ProvBot", async () => {
    const data = withDemoLine(ON, liveSource());
    const ctx = { env: ON, caller: guest(), pinOk: true, data, fetchImpl: noNetwork };
    assert.match(await runTool("church_info", { topic: "service times" }, ctx), /10 AM/);
    assert.match(await runTool("church_info", { topic: "where is it" }, ctx), /100 Sample Street/);
    assert.match(await runTool("church_schedule", {}, ctx), /Men's prayer breakfast|Sunday worship/);
    assert.match(await runTool("recent_sermons", {}, ctx), /Pastor Dan Mercer/);
    assert.match(await runTool("pastor_availability", {}, ctx), /Dan Mercer/);
    assert.match(await runTool("upcoming_dates", { days: 14 }, ctx), /Ray Delgado, birthday/);
    assert.match(await runTool("contact_info", { name: "Walt" }, ctx), /555-0181/);
    assert.match(await runTool("team_prayer_needs", {}, ctx), /Linda Park/);
    const all = await Promise.all(["church_info", "church_schedule", "recent_sermons", "upcoming_dates"].map((name) => runTool(name, { topic: "kids" }, ctx)));
    for (const text of all) assert.doesNotMatch(text, /Providence|Sovereign Grace|\u2014/);
  });

  test("teaching still uses the real library search", async () => {
    const data = withDemoLine(ON, liveSource());
    const text = await runTool("search_teaching", { query: "justification" }, { env: ON, caller: guest(), pinOk: true, data, fetchImpl: noNetwork });
    assert.match(text, /Thomas Watson/);
  });

  test("a report needs the guest's email, and goes only there, labeled as a demo", async () => {
    const caller = guest();
    assert.equal(reportRecipient(ON, caller), null);
    const data = withDemoLine(ON, liveSource());
    const ask = await runTool("email_report", { topic: "hospital visit with Linda Park", kind: "driver_plan" }, { env: ON, caller, pinOk: true, data, fetchImpl: noNetwork });
    assert.match(ask, /Ask for their email address first/);
    const sent = [];
    const mailer = new DemoMailer({ send: async (m) => { sent.push(m); return { id: "1" }; } }, "This is a Two Hats demo.");
    const done = await runTool(
      "email_report",
      { topic: "hospital visit with Linda Park", kind: "driver_plan", email: "Judge@Example.com" },
      { env: ON, caller, pinOk: true, data, fetchImpl: noNetwork, callerMailer: mailer, complete: async () => "Data\nAsk how she is sleeping.\n\nVerses\nPsalm 46:1" },
    );
    assert.match(done, /sent to your email/);
    assert.equal(caller.email, "judge@example.com");
    assert.equal(reportRecipient(ON, caller), "judge@example.com");
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, "judge@example.com");
    assert.match(sent[0].subject, /^\[Two Hats demo\] DRIVER plan/);
    assert.match(sent[0].text, /^This is a Two Hats demo\./);
  });

  test("demo exam answers are not saved", async () => {
    const text = await runTool("save_exam_attempt", { week: 1, answer: "A long enough answer about the Trinity and the creeds." }, { env: ON, caller: guest(), pinOk: true, data: withDemoLine(ON, liveSource()), fetchImpl: noNetwork });
    assert.match(text, /not saved/);
  });

  test("the voice tools are the same list, with an email field only on the demo report tool", () => {
    assert.deepEqual(DEMO_VOICE_TOOL_SCHEMAS.map((t) => t.name), VOICE_TOOL_SCHEMAS.map((t) => t.name));
    assert.ok(DEMO_VOICE_TOOL_SCHEMAS.find((t) => t.name === "email_report").input_schema.properties.email);
    assert.equal(VOICE_TOOL_SCHEMAS.find((t) => t.name === "email_report").input_schema.properties.email, undefined);
  });

  test("the web tools are the same list, with an email field only on the demo report tool", () => {
    assert.deepEqual(DEMO_WEB_TOOL_SCHEMAS.map((t) => t.name), AGENT_TOOL_SCHEMAS.map((t) => t.name));
    assert.ok(DEMO_WEB_TOOL_SCHEMAS.find((t) => t.name === "email_report").input_schema.properties.email);
    assert.equal(AGENT_TOOL_SCHEMAS.find((t) => t.name === "email_report").input_schema.properties.email, undefined);
  });

  test("a web demo report needs the visitor's email, ignores the pastor's, and is labeled as a demo", async () => {
    const caller = { ...guest(), email: "dan@demo.example.com" };
    const data = withDemoLine(ON, liveSource());
    const ctx = { env: ON, caller, pinOk: true, data, fetchImpl: noNetwork, webDemo: true, demoVisitor: "aaaaaaaaaaaaaaaa" };
    const ask = await runTool("email_report", { topic: "hospital visit with Linda Park", kind: "driver_plan" }, ctx);
    assert.match(ask, /Ask for their email address first/);
    assert.equal(caller.email, null);
    const sent = [];
    const mailer = new DemoMailer({ send: async (m) => { sent.push(m); return { id: "1" }; } }, "This is a Two Hats demo for Demo Community Church, a made-up sample church.");
    const done = await runTool(
      "email_report",
      { topic: "hospital visit with Linda Park", kind: "driver_plan", email: "Judge@Example.com" },
      { ...ctx, caller, callerMailer: mailer, complete: async () => "Data\nAsk how she is sleeping.\n\nVerses\nPsalm 46:1" },
    );
    assert.match(done, /sent to your email/);
    assert.equal(caller.email, "judge@example.com");
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, "judge@example.com");
    assert.match(sent[0].subject, /^\[Two Hats demo\]/);
    assert.match(sent[0].text, /Demo Community Church, a made-up sample church/);
    assert.doesNotMatch(sent[0].text, /Providence/);
  });

  test("the demo prompt names the made-up church and keeps the house rules", () => {
    for (const channel of ["voice", "sms"]) {
      const prompt = agentSystemPrompt(guest(), true, channel, demoFacts(new Date("2026-11-26T18:00:00Z")));
      assert.match(prompt, /Demo Community Church, a made-up sample church/);
      assert.match(prompt, /ESV/);
      assert.match(prompt, /AIs do not pray/);
      assert.doesNotMatch(prompt, /Providence/);
      assert.doesNotMatch(prompt, /\u2014/);
    }
    assert.match(agentSystemPrompt(KNOWN, true, "voice"), /Providence Community Church/);
  });

  test("emails in a text are found; bad ones are refused", () => {
    assert.equal(emailIn("what is grace? me@Example.org thanks"), "me@example.org");
    assert.equal(emailIn("no email here"), null);
    assert.equal(withoutEmail("Email me a guide for Dan at me@example.org", "me@example.org"), "Email me a guide for Dan (to the email in this text)");
    assert.equal(validEmail("not an email"), null);
    assert.equal(validEmail(" a.b@c.io "), "a.b@c.io");
  });

  test("the demo directory knows its own people only", () => {
    const now = new Date("2026-11-26T18:00:00Z");
    assert.equal(demoLookup("Linda Park", now).name, "Linda Park");
    assert.equal(demoLookup("Chris Oswald", now), null);
  });
});

describe("demo caps", () => {
  const limits = demoLimits({});

  test("three calls per number, then a refusal that is announced once", () => {
    const state = emptyState("2026-11-26");
    for (let i = 0; i < 3; i++) assert.equal(admit(state, "call", "a", limits, `CA${i}`).ok, true);
    const refused = admit(state, "call", "a", limits, "CA9");
    assert.deepEqual(refused, { ok: false, reason: "number", notify: true });
    assert.equal(admit(state, "call", "a", limits, "CA10").notify, false);
    assert.equal(admit(state, "call", "b", limits, "CA11").ok, true);
  });

  test("the daily minutes hold five minutes per call and give back what was not used", () => {
    const state = emptyState("2026-11-26");
    let n = 0;
    while (admit(state, "call", `who${n}`, limits, `CA${n}`).ok) n += 1;
    assert.equal(n, 12);
    assert.equal(admit(state, "call", "late", limits, "CAlate").reason, "global");
    for (let i = 0; i < 12; i++) endCall(state, `CA${i}`, 60);
    assert.equal(state.callSeconds, 12 * 60);
    assert.equal(admit(state, "call", "late", limits, "CAlate2").ok, true);
    assert.equal(DEMO_CALL_SECONDS, 300);
  });

  test("twenty texts per number, three hundred in all, five emails per number", () => {
    const state = emptyState("2026-11-26");
    for (let i = 0; i < 20; i++) assert.equal(admit(state, "text", "a", limits).ok, true);
    assert.equal(admit(state, "text", "a", limits).reason, "number");
    let all = 20;
    for (let w = 0; all < 300; w++) for (let i = 0; i < 20 && all < 300; i++, all++) assert.equal(admit(state, "text", `n${w}`, limits).ok, true);
    assert.equal(admit(state, "text", "fresh", limits).reason, "global");
    for (let i = 0; i < 5; i++) assert.equal(admit(state, "email", "a", limits).ok, true);
    assert.equal(admit(state, "email", "a", limits).reason, "number");
  });

  test("a call that is already admitted is not counted twice on a reconnect", () => {
    const state = emptyState("2026-11-26");
    admit(state, "call", "a", limits, "CA1");
    admit(state, "call", "a", limits, "CA1");
    assert.equal(state.numbers.a.calls, 1);
  });

  test("open web demo emails are capped at 2 per visitor and 20 a day, separate from the phone line", () => {
    const state = emptyState("2026-11-27");
    const limits = demoLimits({});
    assert.equal(WEB_DEMO_EMAILS_PER_VISITOR, 2);
    assert.equal(WEB_DEMO_EMAILS_PER_DAY, 20);
    assert.equal(admitWebEmail(state, "visitor-a").ok, true);
    assert.equal(admitWebEmail(state, "visitor-a").ok, true);
    assert.equal(admitWebEmail(state, "visitor-a").ok, false);
    assert.equal(admitWebEmail(state, "visitor-a").reason, "number");
    assert.equal(admitWebEmail(state, "visitor-b").ok, true);
    refundWebEmail(state, "visitor-a");
    assert.equal(admitWebEmail(state, "visitor-a").ok, true);
    for (let i = 0; i < 17; i++) assert.equal(admitWebEmail(state, `v${i}`).ok, true, `fill ${i}`);
    assert.equal(state.webEmails, 20);
    const full = admitWebEmail(state, "late");
    assert.equal(full.ok, false);
    assert.equal(full.reason, "global");
    // Phone demo caps are unchanged.
    assert.equal(admit(state, "email", "phone-a", limits).ok, true);
    assert.equal(state.emails, 1);
    assert.equal(state.webEmails, 20);
  });
});

describe("demo call time limit", () => {
  test("after five minutes the next turn wraps up politely and ends the call", async () => {
    let clock = 1_000_000;
    const data = withDemoLine(ON, liveSource());
    let streamed = 0;
    const convo = new Conversation({
      data,
      stream: async (_s, _m, onText, _signal, _speed, demo) => { streamed += 1; assert.equal(demo, true); onText("Sure."); return { text: "Sure.", toolCalls: [], stop: "end" }; },
      runTool: async () => "",
      now: () => clock,
      wrapDelayMs: 0,
    });
    const spoken = [];
    let handoff = null;
    const outbound = { text: (token) => spoken.push(token), end: (value) => { handoff = value; } };
    const signal = new AbortController().signal;
    await convo.handle({ type: "setup", from: "+15005550006", callSid: "CA123" }, outbound, signal);
    assert.equal(convo.caller.demo, true);
    await convo.handle({ type: "prompt", voicePrompt: "What's coming up?", last: true }, outbound, signal);
    assert.equal(streamed, 1);
    clock += 245_000;
    await convo.handle({ type: "prompt", voicePrompt: "And Sunday?", last: true }, outbound, signal);
    assert.match(spoken.join(""), /ends in about a minute/);
    clock += 60_000;
    spoken.length = 0;
    await convo.handle({ type: "prompt", voicePrompt: "One more?", last: true }, outbound, signal);
    assert.equal(streamed, 2);
    assert.match(spoken.join(""), new RegExp(DEMO_WRAP.slice(0, 30)));
    assert.equal(handoff, DEMO_END_HANDOFF);
  });

  test("a team caller has no time limit", async () => {
    let clock = 0;
    const convo = new Conversation({
      data: withDemoLine(ON, liveSource()),
      stream: async (_s, _m, onText) => { onText("Sure."); return { text: "Sure.", toolCalls: [], stop: "end" }; },
      runTool: async () => "",
      now: () => clock,
      wrapDelayMs: 0,
    });
    const spoken = [];
    const outbound = { text: (token) => spoken.push(token), end: () => assert.fail("no end for a team caller") };
    const signal = new AbortController().signal;
    await convo.handle({ type: "setup", from: "+19135550199", callSid: "CA124" }, outbound, signal);
    clock += 3_600_000;
    await convo.handle({ type: "prompt", voicePrompt: "Still there?", last: true }, outbound, signal);
    assert.equal(spoken.join(""), "Sure.");
  });
});

describe("demo line follow-ups from live testing", () => {
  const TW = { TWILIO_ACCOUNT_SID: "AC" + "a".repeat(32), TWILIO_AUTH_TOKEN: "t" };
  const SID = "CA" + "b".repeat(32);

  test("the recording callback has no From, so the caller comes from the call", async () => {
    const seen = [];
    const fetchImpl = async (url) => {
      seen.push(String(url));
      return Response.json({ from: "+15005550006" });
    };
    assert.equal(await callFrom(TW, SID, fetchImpl), "+15005550006");
    assert.match(seen[0], /\/Calls\/CAb+\.json$/);
    assert.equal(await callFrom(TW, "nope", fetchImpl), "");
    assert.equal(await callFrom({}, SID, fetchImpl), "");
    assert.equal(await callFrom(TW, SID, async () => new Response("x", { status: 404 })), "");
  });

  test("the Twilio time limit is retried until the call is answered", async () => {
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return calls < 3 ? Response.json({ code: 21220 }, { status: 400 }) : Response.json({ sid: SID });
    };
    await setDemoTimeLimit(TW, SID, fetchImpl, async () => {});
    assert.equal(calls, 3);
    let other = 0;
    await setDemoTimeLimit(TW, SID, async () => (other++, new Response("no", { status: 401 })), async () => {});
    assert.equal(other, 1);
  });
});

describe("demo silence", () => {
  const make = (clock = () => 1_000_000) =>
    new Conversation({
      data: withDemoLine(ON, liveSource()),
      stream: async (_s, _m, onText) => { onText("Sure thing."); return { text: "Sure thing.", toolCalls: [], stop: "end" }; },
      runTool: async () => "",
      now: clock,
      wrapDelayMs: 0,
    });

  test("a quiet caller hears two check-ins, then a polite goodbye, never dead air", async () => {
    const convo = make();
    const spoken = [];
    let handoff = null;
    const outbound = { text: (token) => spoken.push(token), end: (value) => { handoff = value; } };
    const signal = new AbortController().signal;
    await convo.handle({ type: "setup", from: "+15005550006", callSid: "CA200" }, outbound, signal);
    // Waits for the greeting to finish (about 45 words) plus the quiet gap.
    assert.ok(convo.silenceDelayMs(9) > 20_000);
    assert.equal(await convo.stillThere(outbound), true);
    assert.match(spoken.join(""), /Are you still there\?/);
    assert.ok(convo.silenceDelayMs(9) < 20_000);
    // Speech resets the count.
    await convo.handle({ type: "prompt", voicePrompt: "What's coming up?", last: true }, outbound, signal);
    assert.equal(convo.quietPrompts, 0);
    assert.equal(await convo.stillThere(outbound), true);
    assert.equal(await convo.stillThere(outbound), true);
    spoken.length = 0;
    assert.equal(await convo.stillThere(outbound), false);
    assert.match(spoken.join(""), /let you go/);
    assert.equal(handoff, DEMO_END_HANDOFF);
    assert.equal(await convo.stillThere(outbound), false);
  });

  test("a team caller never gets the check-in", async () => {
    const convo = make();
    const outbound = { text: () => assert.fail("no check-in for a team caller"), end: () => assert.fail("no end") };
    await convo.handle({ type: "setup", from: "+19135550199", callSid: "CA201" }, outbound, new AbortController().signal);
    assert.equal(await convo.stillThere(outbound), false);
  });

  test("what the caller said is logged by length only", async () => {
    const lines = [];
    const log = console.log;
    console.log = (line) => lines.push(String(line));
    try {
      const convo = make();
      const outbound = { text: () => {}, end: () => {} };
      const signal = new AbortController().signal;
      await convo.handle({ type: "setup", from: "+15005550006", callSid: "CA202" }, outbound, signal);
      await convo.handle({ type: "prompt", voicePrompt: "Tell me about Walt Hammond", last: true }, outbound, signal);
    } finally {
      console.log = log;
    }
    const heard = lines.find((line) => line.includes('"agent_heard"'));
    assert.ok(heard);
    assert.match(heard, /"chars":26,"words":5/);
    assert.doesNotMatch(lines.join("\n"), /Walt Hammond/);
  });
});
