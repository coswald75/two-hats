// Inbound SMS and MMS for the Almost Analog agent. Every number and name here is fake.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, test } from "node:test";
import { handleSms, parseReading, smsRepliesEnabled } from "../call/src/agent/sms.ts";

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

function harness({ reading, instruction, pending = [] } = {}) {
  const calls = [];
  const mail = [];
  const fetchImpl = async (input, init = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    calls.push({ url, method, body: init.body, headers: init.headers ?? {} });
    if (url.includes("/agent_callers?")) {
      return Response.json(url.includes(encodeURIComponent(KNOWN)) ? [{ church_id: CHURCH, person_id: PERSON, email: "pastor@example.com", pin_hash: null }] : []);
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
      const text = body.system?.includes("choose one action") ? instruction : reading;
      return Response.json({ content: [{ type: "text", text }], stop_reason: "end_turn" });
    }
    if (url.includes("/Messages.json")) return Response.json({ sid: "SM1" }, { status: 201 });
    return Response.json([]);
  };
  const mailer = { async send(message) { mail.push(message); return { id: "m1" }; } };
  return { calls, mail, fetchImpl, mailer };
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
  const response = await handleSms(request, env(extraEnv), { waitUntil() {} }, { fetchImpl: h.fetchImpl, mailer: h.mailer, onBackground: (p) => (work = p) });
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
    const h = harness({ reading: RECEIPT });
    await run(smsRequest(mms(KNOWN)), h, { SMS_REPLIES_ENABLED: "true" });
    const sent = h.calls.find((c) => c.url.includes("/Messages.json"));
    assert.ok(sent);
    const params = new URLSearchParams(sent.body);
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
});
