// Greeting by caller, the call announcement, ProvBot church info, and CRM dates.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, test } from "node:test";
import { handleAnnouncement } from "../call/src/agent/announce.ts";
import { buildAnnouncement, ChurchInfo, parseAnnouncementEvents, plainText, serviceTimeLine, slugsForInfoTopic, spokenFacts } from "../call/src/agent/church.ts";
import { buildGreeting, clearAnnouncementCache, greetingCopy, handleAgent } from "../call/src/agent/route.ts";
import { runTool } from "../call/src/agent/tools.ts";
import { unknownCaller } from "../call/src/agent/types.ts";

const TOKEN = "test-auth-token";
const CHURCH = "11111111-2222-4333-8444-555555555555";
const NOW = new Date("2026-11-23T17:00:00.000Z");
const FAQ_ANNOUNCEMENTS =
  "Upcoming events. Details: https://example.org/announcements/\n\n- **Men\u2019s Night At the Smiths\u2019** \u2014 Wednesday, November 25.\n\n- **Old Event** \u2014 Sunday, November 1.\n\n- **New Member Sunday** \u2014 Sunday, December 6.\n\n- **Potluck (Italian Dinner)** \u2014 Sunday, December 6.\n";

function sign(url, params) {
  const names = [...new Set(params.keys())].sort();
  let data = url;
  for (const name of names) data += name + params.get(name);
  return createHmac("sha1", TOKEN).update(data).digest("base64");
}

function formRequest(url, fields) {
  const params = new URLSearchParams(fields);
  return new Request(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": sign(url, params) }, body: params.toString() });
}

function knownCaller(firstName = "Chris") {
  return { known: true, personId: "p1", churchId: CHURCH, churchName: "Test Church", name: `${firstName} Test`, firstName, email: null, pinHash: null, upcoming: null };
}

function stubChurch(spoken = "Coming up: a test event on Sunday, December 6.") {
  const calls = [];
  return {
    calls,
    configured: () => true,
    announcement: async (churchId) => {
      calls.push(churchId);
      return { spoken, source: "dashboard", body: spoken, updatedAt: null, updatedBy: null };
    },
  };
}

function jsonResponse(data) {
  return new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });
}

describe("caller greeting", () => {
  test("a known caller hears his first name, the announcement, then the menu", async () => {
    clearAnnouncementCache();
    const church = stubChurch();
    const data = { findCaller: async () => knownCaller("Dov") };
    const response = await handleAgent(formRequest("https://call.example/agent", { CallSid: "CA12345678", From: "+15555550123" }), { TWILIO_AUTH_TOKEN: TOKEN }, { data, church });
    const xml = await response.text();
    assert.match(xml, /welcomeGreeting="Hey Dov\. Want to hear what(&apos;|')s coming up, look up a number or address, practice your exam question, or get a report emailed\? Press 1 for a report, press 2 to leave a longer message, or just ask\."/);
    assert.deepEqual(church.calls, [], "the schedule is offered, not read in the greeting");
    assert.doesNotMatch(xml, /\u2014/);
  });

  test("an unknown caller gets a plain welcome and the public schedule, with no PIN prompt", async () => {
    clearAnnouncementCache();
    const church = stubChurch("Sunday worship is at 10 AM.");
    const greeting = await buildGreeting({}, "+15555550999", { data: { findCaller: async () => null }, church });
    assert.equal(greeting, "Welcome to Two Hats. Want to hear what's coming up at Providence? Just ask.");
    assert.deepEqual(church.calls, []);
    assert.doesNotMatch(greeting, /PIN/);
  });

  test("a slow lookup falls back to the generic welcome inside the budget", async () => {
    clearAnnouncementCache();
    const slow = { findCaller: () => new Promise((resolve) => setTimeout(() => resolve(knownCaller()), 500)) };
    const church = { configured: () => true, announcement: () => new Promise(() => {}) };
    const started = Date.now();
    const greeting = await buildGreeting({}, "+15555550123", { data: slow, church, budgetMs: 50 });
    assert.ok(Date.now() - started < 450);
    assert.equal(greeting, greetingCopy(null, ""));
  });
});

describe("announcement from ProvBot", () => {
  test("events parse, past items drop, and the spoken text is clean", () => {
    const events = parseAnnouncementEvents(FAQ_ANNOUNCEMENTS, "2026-11-23");
    assert.deepEqual(events.map((item) => item.date), ["2026-11-25", "2026-12-06", "2026-12-06"]);
    assert.equal(events[2].title, "Potluck, Italian Dinner");
    const spoken = buildAnnouncement(events, serviceTimeLine("Sunday worship begins at **10:00 AM** and ends around 11:30 AM."));
    assert.equal(
      spoken,
      "Coming up at Providence: Men's Night At the Smiths' on Wednesday, November 25; New Member Sunday on Sunday, December 6; and Potluck, Italian Dinner on Sunday, December 6. Sunday worship is at 10 AM.",
    );
    assert.doesNotMatch(spoken, /\u2014|http/);
  });

  test("a December list read in January rolls to the right year", () => {
    const events = parseAnnouncementEvents("- **Christmas Eve** \u2014 Thursday, December 24.\n- **Retreat** \u2014 Friday, January 15.", "2027-01-05");
    assert.deepEqual(events.map((item) => item.date), ["2027-01-15"]);
  });

  test("plain text never carries the network name or markdown", () => {
    const text = plainText("We are a member of **Sovereign Grace Churches**. See [our page](https://x.example) \u2014 thanks.");
    assert.doesNotMatch(text, /Sovereign Grace|\*\*|https?:/);
    assert.match(text, /our family of churches/);
  });

  test("a leader's text wins over ProvBot, and an empty one falls back", async () => {
    const reads = [];
    const fetchImpl = async (url) => {
      reads.push(String(url));
      if (String(url).includes("call_announcements")) return jsonResponse([{ body: null, updated_at: null, updated_by: "seed" }]);
      if (String(url).includes("faq_content")) return jsonResponse([{ slug: "announcements", title: "A", body: FAQ_ANNOUNCEMENTS }, { slug: "service-times", title: "S", body: "Sunday 10:00 AM" }]);
      return jsonResponse([]);
    };
    const info = new ChurchInfo({ SUPABASE_URL: "https://db.example", SUPABASE_AGENT_KEY: "k", PROVBOT_CHURCH_ID: CHURCH }, fetchImpl, () => NOW);
    const auto = await info.announcement(CHURCH);
    assert.equal(auto.source, "provbot");
    assert.match(auto.spoken, /^Coming up at Providence: Men's Night/);
    const other = await info.announcement("99999999-2222-4333-8444-555555555555");
    assert.equal(other.source, "none");
    const written = new ChurchInfo({ SUPABASE_URL: "https://db.example", SUPABASE_AGENT_KEY: "k" }, async () => jsonResponse([{ body: "Advent starts \u2014 Sunday.", updated_at: "x", updated_by: "Chris" }]), () => NOW);
    const leader = await written.announcement(CHURCH);
    assert.equal(leader.source, "dashboard");
    assert.equal(leader.spoken, "Advent starts, Sunday.");
  });
});

describe("fetch is never called as a method", () => {
  test("the data classes call fetch without a this, as Workers requires", async () => {
    const { SupabasePastoralData } = await import("../call/src/agent/supabase.ts");
    const strictFetch = function (url) {
      "use strict";
      if (this !== undefined) throw new TypeError("Illegal invocation");
      return Promise.resolve(jsonResponse(String(url).includes("faq_content") ? [] : []));
    };
    const env = { SUPABASE_URL: "https://db.example", SUPABASE_AGENT_KEY: "k" };
    await new ChurchInfo(env, strictFetch, () => NOW).announcement(CHURCH);
    assert.equal(await new SupabasePastoralData(env, strictFetch).findCaller("+15555550123"), null);
  });
});

describe("/announcement endpoint", () => {
  const url = "https://call.example/announcement";
  test("no token configured, or a wrong one, is refused", async () => {
    assert.equal((await handleAnnouncement(new Request(`${url}?church_id=${CHURCH}`), {}, stubChurch())).status, 503);
    const wrong = new Request(`${url}?church_id=${CHURCH}`, { headers: { authorization: "Bearer nope" } });
    assert.equal((await handleAnnouncement(wrong, { ANNOUNCE_TOKEN: "right" }, stubChurch())).status, 403);
  });

  test("PUT writes only the church it is given and validates the id and length", async () => {
    const writes = [];
    const church = { ...stubChurch(), setAnnouncement: async (churchId, body, by) => writes.push({ churchId, body, by }) };
    const put = (payload) =>
      handleAnnouncement(new Request(url, { method: "PUT", headers: { authorization: "Bearer right", "content-type": "application/json" }, body: JSON.stringify(payload) }), { ANNOUNCE_TOKEN: "right" }, church);
    assert.equal((await put({ church_id: "not-a-uuid", body: "x" })).status, 400);
    assert.equal((await put({ church_id: CHURCH, body: "x".repeat(601) })).status, 400);
    const ok = await put({ church_id: CHURCH, body: "Advent starts Sunday.", updated_by: "Chris" });
    assert.equal(ok.status, 200);
    assert.deepEqual(writes, [{ churchId: CHURCH, body: "Advent starts Sunday.", by: "Chris" }]);
    assert.match((await ok.json()).preview, /^When a caller asks what is coming up: /);
  });
});

describe("ProvBot parity and CRM tools", () => {
  test("unknown callers get public church info but not dates or contacts", async () => {
    const data = { lookupPerson: async () => { throw new Error("should not read people"); } };
    const church = { churchInfo: async () => "Service times: Sunday 10 AM." };
    const ctx = { env: {}, caller: unknownCaller(), pinOk: false, data, church };
    assert.match(await runTool("church_info", { topic: "times" }, ctx), /Sunday 10 AM/);
    assert.match(await runTool("upcoming_dates", { days: 7 }, ctx), /not on the team list/);
    assert.match(await runTool("contact_info", { name: "Dave" }, ctx), /not on the team list/);
  });

  test("contact_info reads phone, email, and address for the caller's church only", async () => {
    const asked = [];
    const data = {
      lookupPerson: async (name, churchId) => {
        asked.push(churchId);
        return { name: "Dave Test", role: null, teams: [], family: null, birthday: null, anniversary: null, kids: null, lastContact: null, nextFollowUp: null, prayerNeed: null, phone: "+15555550111", email: "dave@example.com", address: "1 Main St" };
      },
    };
    const out = await runTool("contact_info", { name: "Dave" }, { env: {}, caller: knownCaller(), pinOk: true, data });
    assert.match(out, /Mobile: \+15555550111\. Email: dave@example\.com\. Address: 1 Main St\./);
    assert.deepEqual(asked, [CHURCH]);
  });

  test("upcoming_dates finds birthdays across the new year and stays in one church", async () => {
    const urls = [];
    const fetchImpl = async (url) => {
      urls.push(String(url));
      if (String(url).includes("/people?")) return jsonResponse([{ first_name: "Ann", last_name: "Test", birthday: "1980-01-02", next_follow_up: null }, { first_name: "Bo", last_name: "Test", birthday: "1990-06-01", next_follow_up: null }]);
      if (String(url).includes("/households?")) return jsonResponse([{ name: "The Tests", anniversary: "2001-12-30", next_follow_up: null }]);
      return jsonResponse([]);
    };
    const info = new ChurchInfo({ SUPABASE_URL: "https://db.example", SUPABASE_AGENT_KEY: "k" }, fetchImpl, () => new Date("2026-12-28T18:00:00Z"));
    const dates = await info.upcomingDates(CHURCH, 14);
    assert.deepEqual(dates.map((item) => [item.kind, item.date]), [["anniversary", "2026-12-30"], ["birthday", "2027-01-02"]]);
    assert.ok(urls.filter((u) => u.includes("twohats") || u.includes("/people?") || u.includes("/households?")).every((u) => u.includes(`church_id=eq.${CHURCH}`)));
  });
});

describe("short live line, emailed reports", async () => {
  const { reportRecipient, writeAndSendReport } = await import("../call/src/agent/report.ts");
  const { VOICE_TOOL_NAMES, VOICE_TOOL_SCHEMAS } = await import("../call/src/agent/tools.ts");
  const DEMO = "00000000-0000-4000-8000-000000000001";

  test("the phone line only offers quick lookups, the report tool, and exam practice", () => {
    assert.deepEqual([...VOICE_TOOL_NAMES].sort(), ["church_info", "church_schedule", "contact_info", "email_report", "exam_question", "save_exam_attempt", "search_teaching", "upcoming_dates"]);
    assert.equal(VOICE_TOOL_SCHEMAS.length, 8);
  });

  test("reports go to a real church caller's own address, the sample church to the test address, strangers nowhere", () => {
    const env = { TEST_EMAIL_TO: "plans@example.com" };
    assert.equal(reportRecipient(env, { ...knownCaller(), email: "pastor@example.org" }), "pastor@example.org");
    assert.equal(reportRecipient(env, { ...knownCaller(), churchId: DEMO, email: "fake@example.org" }), "plans@example.com");
    assert.equal(reportRecipient(env, { ...knownCaller(), email: null }), null, "a real church's man with no email never falls back to the test inbox");
    assert.equal(reportRecipient(env, { ...knownCaller(), email: "  " }), null);
    assert.equal(reportRecipient(env, unknownCaller()), null);
  });

  test("driver_plan by text or Web Bot emails the man himself, never the test inbox", async () => {
    const env = { TEST_EMAIL_TO: "plans@example.com" };
    const data = { searchTeaching: async () => [], lookupPerson: async () => null };
    for (const channel of ["sms", undefined]) {
      const sent = [];
      const fixed = [];
      const out = await runTool("driver_plan", { situation: "Hospital visit with a man after surgery.", to: "plans@example.com" }, {
        env,
        caller: { ...knownCaller(), email: "pastor@example.org" },
        pinOk: true,
        data,
        channel,
        complete: async (prompt) => { assert.match(prompt.system, /DRIVER/); assert.match(prompt.user, /Hospital visit/); return "Data. Ask first.\n\nVerses\nJohn 11:35"; },
        callerMailer: { send: async (message) => { sent.push(message); return { id: "1" }; } },
        mailer: { send: async (message) => { fixed.push(message); return { id: "2" }; } },
      });
      assert.match(out, /emailed to the address on file/);
      assert.equal(fixed.length, 0, "the test-inbox mailer is never used for a real church");
      assert.equal(sent.length, 1);
      assert.equal(sent[0].to, "pastor@example.org");
      assert.match(sent[0].subject, /^DRIVER plan: Hospital visit/);
    }
  });

  test("driver_plan: no email on file means no send; the sample church still uses the test inbox", async () => {
    const env = { TEST_EMAIL_TO: "plans@example.com" };
    const sent = [];
    const mailer = { send: async (message) => { sent.push(message); return { id: "1" }; } };
    const complete = async () => "Data. Ask first.";
    const none = await runTool("driver_plan", { situation: "Counseling meeting." }, { env, caller: { ...knownCaller(), email: null }, pinOk: true, data: {}, channel: "sms", complete, mailer, callerMailer: mailer });
    assert.match(none, /no email on file/);
    assert.equal(sent.length, 0);
    const demo = await runTool("driver_plan", { situation: "Counseling meeting." }, { env, caller: { ...knownCaller(), churchId: DEMO, email: "fake@example.org" }, pinOk: true, data: {}, channel: "sms", complete, mailer, callerMailer: mailer });
    assert.match(demo, /on its way/);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, "plans@example.com");
    assert.match(await runTool("driver_plan", { situation: "x" }, { env, caller: unknownCaller(), pinOk: false, data: {}, channel: "sms" }), /not on the team list/);
  });

  test("email_report answers right away and writes the report in the background, to the caller's address", async () => {
    const sent = [];
    const deferred = [];
    const caller = { ...knownCaller(), email: "pastor@example.org" };
    const data = { searchTeaching: async () => [{ kind: "sermon", title: "On Forgiveness", author: "A Preacher", date: null, excerpt: "Forgive as you were forgiven." }], lookupPerson: async () => null };
    const out = await runTool("email_report", { topic: "forgiveness", kind: "study" }, {
      env: { TEST_EMAIL_TO: "plans@example.com" },
      caller,
      pinOk: true,
      data,
      complete: async (prompt) => {
        assert.match(prompt.user, /On Forgiveness/);
        return JSON.stringify({
          sms: "God forgives us in Christ, and we forgive because we have been forgiven.",
          sources: [{ title: "On Forgiveness", author: "A Preacher", paragraph: "This sermon says we forgive as we were forgiven, which is the heart of the question." }],
        });
      },
      callerMailer: { send: async (message) => { sent.push(message); return { id: "1" }; } },
      defer: (work) => deferred.push(work),
    });
    assert.match(out, /Report queued on: forgiveness/);
    assert.equal(deferred.length, 1);
    await Promise.all(deferred);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, "pastor@example.org");
    assert.match(sent[0].subject, /Two Hats: sources on forgiveness/);
    assert.match(sent[0].text, /1\. On Forgiveness/);
    assert.match(sent[0].text, /A Preacher/);
    assert.match(sent[0].text, /forgive as we were forgiven/);
    assert.doesNotMatch(sent[0].text, /\u2014|Sovereign Grace/);
  });

  test("a stranger cannot get a report, and a failed send is reported without throwing", async () => {
    assert.match(await runTool("email_report", { topic: "x" }, { env: {}, caller: unknownCaller(), pinOk: false, data: {} }), /not on the team list/);
    const ok = await writeAndSendReport({ kind: "study", topic: "x", person: null, details: null }, {
      env: {}, caller: { ...knownCaller(), email: "pastor@example.org" }, pinOk: true, data: { searchTeaching: async () => [] }, fetchImpl: fetch,
      complete: async () => { throw new Error("boom"); }, mailer: { send: async () => ({ id: "1" }) },
    });
    assert.equal(ok, false);
  });

  test("the voice prompt keeps answers to two sentences and answers study questions live", async () => {
    const { agentSystemPrompt } = await import("../call/src/agent/prompt.ts");
    const prompt = agentSystemPrompt(knownCaller(), true);
    assert.match(prompt, /one or two short sentences/);
    assert.match(prompt, /search_teaching first/);
    assert.match(prompt, /email a fuller outline/);
    assert.match(prompt, /email_report/);
    assert.doesNotMatch(prompt, /\u2014/);
  });
});

describe("AA Bot settings on the live line", async () => {
  const { aaDefaults, callerLine, normalizeAa } = await import("../packages/shared/src/bot-settings.ts");
  const { onTheLine } = await import("../call/src/agent/route.ts");
  const { agentSystemPrompt } = await import("../call/src/agent/prompt.ts");
  const ID = "6645ba00-1b58-43df-a079-dc981a47e3aa";

  test("missing or broken settings mean today's line, word for word", () => {
    assert.deepEqual(normalizeAa(null), aaDefaults());
    assert.deepEqual(normalizeAa({ greeting: "shout", pressOne: "yes", live: { phone: 1 }, elders: { "not-a-uuid": { calls: false } } }), aaDefaults());
    const line = callerLine(aaDefaults(), ID);
    assert.equal(greetingCopy("Dov", true, line), greetingCopy("Dov", true));
    assert.equal(greetingCopy("Dov", true), "Hey Dov. Want to hear what's coming up, look up a number or address, practice your exam question, or get a report emailed? Press 1 for a report, press 2 to leave a longer message, or just ask.");
  });

  test("greeting style and press 1 change the greeting; strangers always get the plain welcome", () => {
    assert.equal(greetingCopy("Dov", true, { greeting: "name_only", pressOne: true }), "Hey Dov. What can I help with? Press 1 for a report, press 2 to leave a longer message, or just ask.");
    assert.equal(greetingCopy("Dov", true, { greeting: "plain", pressOne: false }), "Welcome to Two Hats. What can I help with? Press 2 to leave a longer message, or just ask.");
    assert.equal(greetingCopy("Dov", true, { greeting: "name_and_offer", pressOne: false }), "Hey Dov. Want to hear what's coming up, look up a number or address, practice your exam question, or get a report emailed? Press 2 to leave a longer message, or just ask.");
    assert.equal(greetingCopy(null, false, { greeting: "name_only", pressOne: false }), "Welcome to Two Hats. Want to hear what's coming up at Providence? Just ask.");
  });

  test("a man whose calls or texts are off is treated as a stranger on that channel only", () => {
    const settings = normalizeAa({ elders: { [ID]: { calls: false, texts: true } } });
    const caller = { ...knownCaller("Dov"), personId: ID, line: callerLine(settings, ID) };
    assert.equal(onTheLine(caller, "calls"), null);
    assert.equal(onTheLine(caller, "texts"), caller);
    assert.equal(onTheLine({ ...knownCaller("Dov") }, "calls")?.firstName, "Dov");
  });

  test("topics switched off are refused live and named in the prompt, but texts still get them", async () => {
    const settings = normalizeAa({ live: { schedule: false, phone: false, address: true, email: true, birthday: true, facts: true } });
    const caller = { ...knownCaller("Dov"), line: callerLine(settings, null) };
    const data = { lookupPerson: async () => ({ name: "Sam Sample", phone: "+19135550111", homePhone: null, email: "sam@example.org", address: "1 Main St", birthday: null }) };
    assert.match(await runTool("church_schedule", {}, { env: {}, caller, pinOk: true, data }), /not answered live/);
    const contact = await runTool("contact_info", { name: "Sam" }, { env: {}, caller, pinOk: true, data });
    assert.doesNotMatch(contact, /555/);
    assert.match(contact, /sam@example\.org/);
    const texted = await runTool("contact_info", { name: "Sam" }, { env: {}, caller, pinOk: true, data, channel: "sms" });
    assert.match(texted, /555/);
    assert.match(agentSystemPrompt(caller, true), /does not answer these live on calls: what's coming up, phone numbers/);
    assert.doesNotMatch(agentSystemPrompt(knownCaller("Dov"), true), /does not answer these live/);
  });
});


describe("church calendar on the line", () => {
  test("church_schedule reads the main calendar when the board returns events", async () => {
    const church = new ChurchInfo(
      { ANNOUNCE_TOKEN: "tok", WEB_WORKER_URL: "https://two-hats-web.internal" },
      async (url, init) => {
        assert.match(String(url), /\/api\/internal\/calendar\?church_id=/);
        assert.ok(String(url).includes(CHURCH));
        assert.equal(init?.headers?.authorization, "Bearer tok");
        return jsonResponse({
          spoken: "On the church calendar for the week of 2026-11-23: Wednesday 7 PM, Midweek gathering.",
          event_count: 1,
          ok: true,
          week_start: "2026-11-23",
        });
      },
      () => NOW,
    );
    church.announcement = async () => ({ spoken: "Pray for the Smiths this week.", source: "dashboard", body: "Pray for the Smiths this week.", updatedAt: null, updatedBy: null });
    const spoken = await church.schedule(CHURCH);
    assert.match(spoken, /church calendar/);
    assert.match(spoken, /Midweek gathering/);
    assert.match(spoken, /pastors' announcement/);
    assert.match(spoken, /Pray for the Smiths/);
  });

  test("church_schedule falls back to the pastors' announcement when no calendar is connected", async () => {
    const church = new ChurchInfo({ ANNOUNCE_TOKEN: "tok", WEB_WORKER_URL: "https://two-hats-web.internal" }, async () => jsonResponse({ spoken: "No church calendar is connected.", event_count: 0, ok: true }), () => NOW);
    church.announcement = async () => ({ spoken: "Men's night on Wednesday.", source: "dashboard", body: "Men's night on Wednesday.", updatedAt: null, updatedBy: null });
    const spoken = await church.schedule(CHURCH);
    assert.match(spoken, /pastors' announcement/);
    assert.match(spoken, /Men's night/);
    assert.doesNotMatch(spoken, /No church calendar is connected/);
  });

  test("church_schedule ignores a missing web binding and still reads the announcement", async () => {
    const church = new ChurchInfo({}, async () => { throw new Error("should not fetch"); }, () => NOW);
    church.announcement = async () => ({ spoken: "Sunday worship is at 10 AM.", source: "provbot", body: "Sunday worship is at 10 AM.", updatedAt: null, updatedBy: null });
    const spoken = await church.schedule(CHURCH);
    assert.match(spoken, /Coming up, from the church schedule/);
    assert.match(spoken, /Sunday worship is at 10 AM/);
  });
});

describe("faster live lookups", () => {
  test("church_info returns only the requested fact, and an empty topic asks which one", async () => {
    const urls = [];
    const info = new ChurchInfo({ SUPABASE_URL: "https://db.example", SUPABASE_AGENT_KEY: "k" }, async (url) => {
      urls.push(decodeURIComponent(String(url)));
      const u = decodeURIComponent(String(url));
      if (u.includes("service-times")) return jsonResponse([{ slug: "service-times", title: "Service times", body: "Sunday at 10 AM." }]);
      return jsonResponse([{ slug: "beliefs", title: "Beliefs", body: "Should not be returned." }]);
    }, () => NOW);
    const out = await info.churchInfo("Sunday service times");
    assert.match(out, /Sunday at 10 AM/);
    assert.doesNotMatch(out, /Should not be returned/);
    assert.match(urls[0], /slug=in\./);
    assert.match(urls[0], /service-times/);
    assert.match(await info.churchInfo(""), /Ask which fact/);
    assert.deepEqual(slugsForInfoTopic("Sunday service times"), ["service-times"]);
    assert.deepEqual(slugsForInfoTopic("where do you meet"), ["location"]);
  });

  test("prefetch loads the calendar and service times together", async () => {
    const info = new ChurchInfo(
      { SUPABASE_URL: "https://db.example", SUPABASE_AGENT_KEY: "k", ANNOUNCE_TOKEN: "tok", WEB_WORKER_URL: "https://two-hats-web.internal" },
      async (url) => {
        if (String(url).includes("/api/internal/calendar")) {
          return jsonResponse({ spoken: "Wednesday 7 PM, Midweek gathering.", event_count: 1, ok: true });
        }
        if (String(url).includes("faq_content")) {
          return jsonResponse([{ slug: "service-times", title: "S", body: "Sunday 10 AM." }, { slug: "location", title: "L", body: "At the church building." }]);
        }
        return jsonResponse([]);
      },
      () => NOW,
    );
    const facts = await info.prefetch(CHURCH);
    assert.match(facts.calendar, /Midweek/);
    assert.match(facts.serviceTimes, /Sunday 10 AM/);
    assert.match(spokenFacts(facts), /Service times:.*Sunday 10 AM/);
    assert.match(spokenFacts(facts), /Midweek/);
  });

  test("a second church_info in the same turn is refused, and cached service times are used first", async () => {
    const church = { churchInfo: async () => "Should not be called." };
    const once = await runTool("church_info", { topic: "times" }, { env: {}, caller: knownCaller(), pinOk: true, data: {}, church, already: new Set(["church_info"]) });
    assert.match(once, /already have that church fact/);
    const cached = await runTool("church_info", { topic: "service times" }, { env: {}, caller: knownCaller(), pinOk: true, data: {}, church, facts: { calendar: null, serviceTimes: "Sunday 9 AM." } });
    assert.match(cached, /Sunday 9 AM/);
    const schedule = await runTool("church_schedule", {}, { env: {}, caller: knownCaller(), pinOk: true, data: {}, church, facts: { calendar: "Thursday 7 PM, elders meeting.", serviceTimes: null } });
    assert.match(schedule, /elders meeting/);
  });
});
