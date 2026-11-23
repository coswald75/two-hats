// Greeting by caller, the call announcement, ProvBot church info, and CRM dates.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, test } from "node:test";
import { handleAnnouncement } from "../call/src/agent/announce.ts";
import { buildAnnouncement, ChurchInfo, parseAnnouncementEvents, plainText, serviceTimeLine } from "../call/src/agent/church.ts";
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
    assert.match(xml, /welcomeGreeting="Hey Dov\. Coming up: a test event on Sunday, December 6\. Press 1 if you need something emailed to you, or stay on the line to talk in real time\."/);
    assert.deepEqual(church.calls, [CHURCH]);
    assert.doesNotMatch(xml, /\u2014/);
  });

  test("an unknown caller gets a plain welcome and the public schedule, with no PIN prompt", async () => {
    clearAnnouncementCache();
    const church = stubChurch("Sunday worship is at 10 AM.");
    const greeting = await buildGreeting({}, "+15555550999", { data: { findCaller: async () => null }, church });
    assert.equal(greeting, "Welcome to Two Hats. Sunday worship is at 10 AM. Press 1 if you need something emailed to you, or stay on the line to talk in real time.");
    assert.deepEqual(church.calls, [null]);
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
    assert.match((await ok.json()).preview, /^Hey Chris\./);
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
