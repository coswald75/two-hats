// Inbound SMS and MMS for the Almost Analog agent. Every number and name here is fake.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, test } from "node:test";
import { formatOutboundSms, handleSms, parseReading, smsRepliesEnabled, welcomeTexts, withCampaignPrefix, WELCOME_TEXT_2, WELCOME_TEXT_3 } from "../call/src/agent/sms.ts";
import { EMAIL_NOTE, formatSourceReport, parseTeachingModel } from "../call/src/agent/source-report.ts";

const TOKEN = "test-auth-token";
const URL_SMS = "https://call.example/sms";
const CHURCH = "11111111-2222-4333-8444-555555555555";
const PERSON = "22222222-2222-4333-8444-555555555555";
const KNOWN = "+15555550142";
const STRANGER = "+15555550199";
const LINE = "+15555550100";

function sign(url, params) {
  const names = [...new Set(params.keys())].sort();
  let data = url;
  for (const name of names) data += name + params.get(name);
  return createHmac("sha1", TOKEN).update(data).digest("base64");
}

function smsRequest(fields, { signed = true } = {}) {
  const params = new URLSearchParams(fields);
  const headers = { "content-type": "application/x-www-form-urlencoded" };
  if (signed) headers["x-twilio-signature"] = sign(URL_SMS, params);
  return new Request(URL_SMS, { method: "POST", headers, body: params.toString() });
}

const mms = (from, extra = {}) => ({
  MessageSid: "MM0123456789abcdef0123456789abcdef",
  From: from,
  To: LINE,
  Body: "",
  NumMedia: "1",
  MediaUrl0: "https://api.twilio.com/2010-04-01/Accounts/AC123/Messages/MM1/Media/ME1",
  MediaContentType0: "image/jpeg",
  ...extra,
});

function harness({ reading, instruction, pending = [], welcomeSent = null, photos, smsStatus = "delivered", toolUse = null, complete, data } = {}) {
  const calls = [];
  const mail = [];
  const fetchImpl = async (input, init = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    calls.push({ url, method, body: init.body, headers: init.headers ?? {} });
    if (url.includes("/agent_callers") && method === "PATCH") return new Response(null, { status: 204 });
    if (url.includes("/agent_callers?")) {
      return Response.json(url.includes(encodeURIComponent(KNOWN)) ? [{ church_id: CHURCH, person_id: PERSON, email: "pastor@example.com", pin_hash: null, sms_welcome_sent_at: welcomeSent }] : []);
    }
    if (url.includes("/rest/v1/bot_settings?")) {
      const settings = photos === false ? { photos: false } : {};
      return Response.json(Object.keys(settings).length ? [{ settings }] : []);
    }
    if (url.includes("/rest/v1/people?id=eq.")) return Response.json([{ first_name: "Test", last_name: "Pastor" }]);
    if (url.includes("/rest/v1/churches?")) return Response.json([{ name: "Test Church" }]);
    if (url.startsWith("https://api.twilio.com/2010-04-01/Accounts/AC123/Messages/MM1/Media/")) return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
    if (url.includes("/storage/v1/object/twohats-inbox/")) return Response.json({ Key: "ok" });
    if (url.includes("/rest/v1/inbox_items") && method === "POST") return Response.json([{ id: "item-1" }]);
    if (url.includes("/rest/v1/inbox_items") && method === "PATCH") return new Response(null, { status: 204 });
    if (url.includes("/rest/v1/inbox_items?") && url.includes("status=eq.awaiting_instruction")) return Response.json(pending);
    if (url.startsWith("https://api.anthropic.com/")) {
      const body = JSON.parse(init.body);
      if (toolUse && !body.system?.includes("choose one action")) {
        return Response.json({
          content: [{ type: "tool_use", id: "tu1", name: toolUse.name, input: toolUse.input }],
          stop_reason: "tool_use",
        });
      }
      const text = body.system?.includes("choose one action") ? instruction : reading;
      return Response.json({ content: [{ type: "text", text }], stop_reason: "end_turn" });
    }
    if (url.includes("/Messages.json") && method === "POST") return Response.json({ sid: "SM1" }, { status: 201 });
    if (/\/Messages\/SM[A-Za-z0-9]+\.json$/.test(url) && method === "GET") {
      return Response.json({ sid: "SM1", status: smsStatus });
    }
    return Response.json([]);
  };
  const mailer = { async send(message) { mail.push(message); return { id: "m1" }; } };
  return { calls, mail, fetchImpl, mailer, complete, data };
}

const env = (extra = {}) => ({
  TWILIO_AUTH_TOKEN: TOKEN,
  TWILIO_ACCOUNT_SID: "AC123",
  SUPABASE_URL: "https://db.example",
  SUPABASE_AGENT_KEY: "service-key",
  ANTHROPIC_API_KEY: "anthropic-key",
  SMS_REPLIES_ENABLED: "false",
  ...extra,
});

async function run(request, h, extraEnv) {
  let work;
  const response = await handleSms(request, env(extraEnv), { waitUntil() {} }, { fetchImpl: h.fetchImpl, mailer: h.mailer, onBackground: (p) => (work = p), sleep: async () => {}, complete: h.complete, data: h.data });
  if (work) await work;
  return response;
}

const RECEIPT = JSON.stringify({ kind: "receipt", summary: "A hardware store receipt.", text: "TOTAL 42.17", vendor: "Sample Hardware", date: "2026-11-20", amount: 42.17, currency: "USD" });

describe("sms webhook", () => {
  test("an unsigned request is refused", async () => {
    const h = harness();
    const response = await run(smsRequest(mms(KNOWN), { signed: false }), h);
    assert.equal(response.status, 403);
    assert.equal(h.calls.length, 0);
  });

  test("a signed MMS receipt from a known caller is saved, read, logged, and answered by email", async () => {
    const h = harness({ reading: RECEIPT });
    const response = await run(smsRequest(mms(KNOWN)), h);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /<Response><\/Response>/);
    const media = h.calls.find((c) => c.url.includes("/Media/ME1"));
    assert.equal(media.headers.authorization, `Basic ${Buffer.from("AC123:" + TOKEN).toString("base64")}`);
    const upload = h.calls.find((c) => c.url.includes("/storage/v1/object/twohats-inbox/"));
    assert.match(upload.url, new RegExp(`${CHURCH}/${PERSON}/MM0123456789abcdef0123456789abcdef-0\\.jpeg$`));
    const vision = h.calls.find((c) => c.url.startsWith("https://api.anthropic.com/"));
    assert.equal(JSON.parse(vision.body).messages[0].content[0].type, "image");
    const insert = JSON.parse(h.calls.find((c) => c.url.includes("/rest/v1/inbox_items") && c.method === "POST").body);
    assert.equal(insert.church_id, CHURCH);
    assert.equal(insert.person_id, PERSON);
    assert.equal(insert.kind, "receipt");
    assert.equal(insert.vendor, "Sample Hardware");
    assert.equal(insert.receipt_date, "2026-11-20");
    assert.equal(insert.amount, 42.17);
    assert.equal(insert.status, "awaiting_instruction");
    assert.equal(h.mail.length, 1);
    assert.equal(h.mail[0].to, "pastor@example.com");
    assert.match(h.mail[0].text, /What do you want me to do with this\?/);
    assert.match(h.mail[0].text, /\$42\.17/);
    assert.ok(!h.calls.some((c) => c.url.includes("/Messages.json")), "no texted reply before approval");
  });

  test("an unknown number stores nothing and gets no reply before approval", async () => {
    const h = harness({ reading: RECEIPT });
    const response = await run(smsRequest(mms(STRANGER, { Body: "What is grace?" })), h);
    assert.equal(response.status, 200);
    assert.ok(!h.calls.some((c) => c.url.includes("/storage/") || c.url.includes("/inbox_items") || c.url.includes("/Media/") || c.url.includes("anthropic")));
    assert.equal(h.mail.length, 0);
  });

  test("with the flag on, the reply is texted from the line, not emailed", async () => {
    const h = harness({ reading: RECEIPT, welcomeSent: "2026-11-24T12:00:00.000Z" });
    await run(smsRequest(mms(KNOWN)), h, { SMS_REPLIES_ENABLED: "true" });
    const sent = h.calls.filter((c) => c.url.includes("/Messages.json"));
    assert.equal(sent.length, 1);
    const params = new URLSearchParams(sent[0].body);
    assert.equal(params.get("From"), LINE);
    assert.equal(params.get("To"), KNOWN);
    assert.equal(h.mail.length, 0);
  });

  test("\"keep this\" saves the pending picture without another model call", async () => {
    const h = harness({ pending: [{ id: "item-1", summary: "A handwritten note.", vendor: null, receipt_date: null, amount: null }] });
    await run(smsRequest({ MessageSid: "SM0123456789abcdef0123456789abcdef", From: KNOWN, To: LINE, Body: "keep this", NumMedia: "0" }), h);
    const patch = h.calls.find((c) => c.method === "PATCH");
    assert.equal(JSON.parse(patch.body).status, "kept");
    assert.match(patch.url, /id=in\.\(item-1\)/);
    assert.ok(!h.calls.some((c) => c.url.includes("anthropic")));
    assert.equal(h.mail.length, 1);
    assert.match(h.mail[0].text, /Saved\./);
  });

  test("readings never invent malformed fields, and the flag defaults off", () => {
    const r = parseReading('{"kind":"receipt","summary":"x","text":"","vendor":"","date":"Nov 20","amount":"12"}');
    assert.equal(r.vendor, null);
    assert.equal(r.date, null);
    assert.equal(r.amount, null);
    assert.equal(smsRepliesEnabled({}), false);
  });

  test("the approved welcome is three single-SMS texts", () => {
    const parts = welcomeTexts("Test");
    assert.equal(parts[1], WELCOME_TEXT_2);
    assert.equal(parts[2], WELCOME_TEXT_3);
    assert.match(parts[0], /^Hi Test, this is Two Hats\./);
    assert.ok(parts[0].length <= 160);
    assert.ok(parts[1].length <= 160);
    assert.ok(parts[2].length <= 160);
    assert.equal(parts[1].includes("pastor times"), false);
  });

  test("the first text from a known caller sends the welcome, then the answer, and is stamped", async () => {
    const h = harness({ reading: "The schedule is on the board." });
    await run(
      smsRequest({ MessageSid: "SM0123456789abcdef0123456789abcdef", From: KNOWN, To: LINE, Body: "What's coming up?", NumMedia: "0" }),
      h,
      { SMS_REPLIES_ENABLED: "true" },
    );
    const sent = h.calls.filter((c) => c.url.includes("/Messages.json")).map((c) => new URLSearchParams(c.body).get("Body"));
    const parts = welcomeTexts("Test");
    assert.deepEqual(sent.slice(0, 3), parts);
    assert.equal(sent.length, 4);
    assert.match(sent[3], /schedule is on the board/);
    const stamp = h.calls.find((c) => c.url.includes("/agent_callers") && c.method === "PATCH");
    assert.ok(stamp);
    assert.ok(JSON.parse(stamp.body).sms_welcome_sent_at);
    assert.match(stamp.url, /phone=eq\./);
    assert.equal(h.mail.length, 0);
  });

  test("a later text from a known caller does not send the welcome again", async () => {
    const h = harness({ reading: "Sunday worship is at 10 AM.", welcomeSent: "2026-11-24T12:00:00.000Z" });
    await run(
      smsRequest({ MessageSid: "SM0123456789abcdef0123456789abcdef", From: KNOWN, To: LINE, Body: "When is church?", NumMedia: "0" }),
      h,
      { SMS_REPLIES_ENABLED: "true" },
    );
    const sent = h.calls.filter((c) => c.url.includes("/Messages.json"));
    assert.equal(sent.length, 1);
    assert.match(new URLSearchParams(sent[0].body).get("Body"), /Sunday worship is at 10 AM/);
    assert.ok(!h.calls.some((c) => c.method === "PATCH" && c.url.includes("/agent_callers")));
  });

  test("an unknown number never gets the welcome and nothing is stored", async () => {
    const h = harness({ reading: "Sunday worship is at 10 AM." });
    await run(
      smsRequest({ MessageSid: "SM0123456789abcdef0123456789abcdef", From: STRANGER, To: LINE, Body: "When is church?", NumMedia: "0" }),
      h,
      { SMS_REPLIES_ENABLED: "true" },
    );
    const sent = h.calls.filter((c) => c.url.includes("/Messages.json"));
    assert.equal(sent.length, 1);
    assert.equal(new URLSearchParams(sent[0].body).get("Body").includes("Hi "), false);
    assert.ok(!h.calls.some((c) => c.url.includes("/inbox_items") || c.url.includes("/storage/") || (c.method === "PATCH" && c.url.includes("/agent_callers"))));
  });

  test("a first picture from a known caller gets the welcome, then the picture question", async () => {
    const h = harness({ reading: RECEIPT });
    await run(smsRequest(mms(KNOWN)), h, { SMS_REPLIES_ENABLED: "true" });
    const sent = h.calls.filter((c) => c.url.includes("/Messages.json") && c.method === "POST").map((c) => new URLSearchParams(c.body).get("Body"));
    assert.deepEqual(sent.slice(0, 3), welcomeTexts("Test"));
    assert.equal(sent.length, 4);
    assert.match(sent[3], /What do you want me to do with this\?/);
  });

  test("formatOutboundSms turns kebab titles into words, and replies get the campaign prefix", () => {
    assert.equal(formatOutboundSms('Chris Oswald\'s sermon "the-offer" is on God\'s love.'), 'Chris Oswald\'s sermon "The Offer" is on God\'s love.');
    assert.equal(withCampaignPrefix('Chris Oswald\'s sermon "the-offer" is on God\'s love.'), 'Two Hats: Chris Oswald\'s sermon "The Offer" is on God\'s love.');
    assert.equal(withCampaignPrefix("Hi Test, this is Two Hats. Text me about the schedule."), "Hi Test, this is Two Hats. Text me about the schedule.");
    assert.equal(formatOutboundSms(WELCOME_TEXT_2), WELCOME_TEXT_2);
    assert.equal(formatOutboundSms(WELCOME_TEXT_3), WELCOME_TEXT_3);
    assert.equal(formatOutboundSms(""), "");
  });

  test("a texted reply goes out through the messaging service, with the same From number", async () => {
    const h = harness({ reading: "Sunday worship is at 10 AM.", welcomeSent: "2026-11-24T12:00:00.000Z" });
    await run(
      smsRequest({ MessageSid: "SM0123456789abcdef0123456789abcdef", From: KNOWN, To: LINE, Body: "When is church?", NumMedia: "0" }),
      h,
      { SMS_REPLIES_ENABLED: "true", TWILIO_MESSAGING_SERVICE_SID: "MG123" },
    );
    const sent = h.calls.filter((c) => c.url.includes("/Messages.json") && c.method === "POST");
    assert.equal(sent.length, 1);
    const params = new URLSearchParams(sent[0].body);
    assert.equal(params.get("MessagingServiceSid"), "MG123");
    assert.equal(params.get("From"), LINE);
    assert.equal(params.get("To"), KNOWN);
    assert.equal(params.get("Body"), "Two Hats: Sunday worship is at 10 AM.");
    assert.equal(h.mail.length, 0);
  });

  test("an undelivered text is emailed to the caller so the answer is not lost", async () => {
    const h = harness({ reading: "Sunday worship is at 10 AM.", welcomeSent: "2026-11-24T12:00:00.000Z", smsStatus: "undelivered" });
    await run(
      smsRequest({ MessageSid: "SM0123456789abcdef0123456789abcdef", From: KNOWN, To: LINE, Body: "When is church?", NumMedia: "0" }),
      h,
      { SMS_REPLIES_ENABLED: "true", TWILIO_MESSAGING_SERVICE_SID: "MG123" },
    );
    assert.equal(h.mail.length, 1);
    assert.equal(h.mail[0].to, "pastor@example.com");
    assert.equal(h.mail[0].subject, "Two Hats: your text reply");
    assert.match(h.mail[0].text, /Two Hats: Sunday worship is at 10 AM/);
    assert.match(h.mail[0].text, /didn't go through/);
  });

  test("parseTeachingModel keeps a ranked source list and turns slugs into titles", () => {
    const parsed = parseTeachingModel('```json\n{"sms":"God loves us in Christ.","sources":[{"title":"the-offer","author":"Chris Oswald","paragraph":"God\'s love has more than one degree."},{"title":"","paragraph":""}]}\n```');
    assert.equal(parsed.sms, "God loves us in Christ.");
    assert.equal(parsed.sources.length, 1);
    assert.equal(parsed.sources[0].title, "The Offer");
    const report = formatSourceReport("God's love", parsed.sources);
    assert.match(report, /Sources on God's love/);
    assert.match(report, /1\. The Offer/);
    assert.match(report, /Chris Oswald/);
    assert.doesNotMatch(report, /\u2014|Sovereign Grace/);
  });

  test("a resources text gets a synthesized reply with no citations, and a ranked source email", async () => {
    const caller = {
      known: true,
      personId: PERSON,
      churchId: CHURCH,
      churchName: "Test Church",
      name: "Test Pastor",
      firstName: "Test",
      email: "pastor@example.com",
      pinHash: null,
      upcoming: null,
      smsWelcomeSentAt: "2026-11-24T12:00:00.000Z",
    };
    const hits = [
      { kind: "book", title: "Desiring God - Lesson 1", author: "John Piper", date: null, excerpt: "Piper asks how God's pursuit of his own glory is loving." },
      { kind: "sermon", title: "the-offer", author: "Chris Oswald", date: null, excerpt: "God has more than one degree of love." },
      { kind: "book", title: "The Relationship of Marriage", author: "Charles Haddon Spurgeon", date: null, excerpt: "Spurgeon preaches on Peter and our love for God in the marriage of Christ and the church." },
      { kind: "book", title: "1 John 4", author: "Matthew Henry", date: null, excerpt: "God is love, and he first loved us in the sending of his Son." },
    ];
    const h = harness({
      welcomeSent: "2026-11-24T12:00:00.000Z",
      toolUse: { name: "search_teaching", input: { query: "resources on God's love" } },
      data: {
        findCaller: async () => caller,
        searchTeaching: async (query, opts) => {
          assert.match(query, /God's love/);
          assert.equal(opts.limit, 20);
          return hits;
        },
      },
      complete: async (prompt) => {
        assert.match(prompt.user, /The Relationship of Marriage/);
        assert.match(prompt.user, /the-offer|The Offer/);
        return JSON.stringify({
          sms: "God's love is not a thin feeling. He sets his love on sinners in Christ and keeps it there.",
          sources: [
            { title: "The Offer", author: "Chris Oswald", paragraph: "This sermon shows that God's love has more than one degree, so a pastor can help people see its different facets." },
            { title: "Desiring God, Lesson 1", author: "John Piper", paragraph: "Piper takes up how God's pursuit of his own glory is loving, which belongs at the center of a study on God's love." },
            { title: "1 John 4", author: "Matthew Henry", paragraph: "Henry opens the claim that God is love and that he first loved us in the sending of his Son." },
          ],
        });
      },
    });
    await run(
      smsRequest({ MessageSid: "SM0123456789abcdef0123456789abcdef", From: KNOWN, To: LINE, Body: "Can you show me some resources on gods love", NumMedia: "0" }),
      h,
      { SMS_REPLIES_ENABLED: "true", TWILIO_MESSAGING_SERVICE_SID: "MG123", TEST_EMAIL_TO: "plans@example.com" },
    );
    const sent = h.calls.filter((c) => c.url.includes("/Messages.json") && c.method === "POST");
    assert.equal(sent.length, 1);
    const body = new URLSearchParams(sent[0].body).get("Body");
    assert.equal(new URLSearchParams(sent[0].body).get("MessagingServiceSid"), "MG123");
    assert.match(body, /^Two Hats: God's love is not a thin feeling/);
    assert.match(body, new RegExp(EMAIL_NOTE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.doesNotMatch(body, /Piper|Oswald|Henry|Spurgeon|The Offer|Desiring God|Relationship of Marriage|the-offer/);
    assert.doesNotMatch(body, /\u2014|Sovereign Grace/);
    assert.equal(h.mail.length, 1);
    assert.equal(h.mail[0].to, "pastor@example.com");
    assert.match(h.mail[0].subject, /Two Hats: sources on God's love/);
    assert.match(h.mail[0].text, /1\. The Offer/);
    assert.match(h.mail[0].text, /2\. Desiring God, Lesson 1/);
    assert.match(h.mail[0].text, /3\. 1 John 4/);
    assert.doesNotMatch(h.mail[0].text, /Relationship of Marriage/);
    assert.doesNotMatch(h.mail[0].text, /the-offer/);
    assert.doesNotMatch(h.mail[0].text, /\u2014|Sovereign Grace/);
  });

  test("a teaching text with no address on file still answers, and does not mention an email", async () => {
    const caller = {
      known: true,
      personId: PERSON,
      churchId: CHURCH,
      churchName: "Test Church",
      name: "Test Pastor",
      firstName: "Test",
      email: null,
      pinHash: null,
      upcoming: null,
      smsWelcomeSentAt: "2026-11-24T12:00:00.000Z",
    };
    const h = harness({
      welcomeSent: "2026-11-24T12:00:00.000Z",
      toolUse: { name: "search_teaching", input: { query: "justification" } },
      data: {
        findCaller: async () => caller,
        searchTeaching: async () => [{ kind: "sermon", title: "Justified", author: "Chris Oswald", date: null, excerpt: "Justified by faith." }],
      },
      complete: async () => JSON.stringify({ sms: "We are justified by faith in Christ, not by our own works.", sources: [{ title: "Justified", author: "Chris Oswald", paragraph: "The sermon teaches justification by faith." }] }),
    });
    await run(
      smsRequest({ MessageSid: "SM0123456789abcdef0123456789abcdef", From: KNOWN, To: LINE, Body: "What is justification?", NumMedia: "0" }),
      h,
      { SMS_REPLIES_ENABLED: "true" },
    );
    const body = new URLSearchParams(h.calls.find((c) => c.url.includes("/Messages.json") && c.method === "POST").body).get("Body");
    assert.match(body, /^Two Hats: We are justified by faith in Christ/);
    assert.doesNotMatch(body, /source report|email/);
    assert.equal(h.mail.length, 0);
  });
});
