// The call-in Worker, without a network: signature, TwiML, the DRIVER prompt, and the fixed email address.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { identifyCaller, samplePeople, SAMPLE_PHONES, speakWhen } from "../call/src/directory.ts";
import {
  DEFAULT_ANTHROPIC_MODEL,
  DEFAULT_OPENAI_MODEL,
  anthropicRequest,
  buildDriverPrompt,
  chooseProvider,
  completeWithLlm,
  openaiRequest,
  safetyFlags,
} from "../call/src/driver.ts";
import { ESV_COPYRIGHT, expandVerses } from "../call/src/esv.ts";
import { createMailer, deliverToFixedAddress, sanitizePlan, sendPlan } from "../call/src/mail.ts";
import { computeTwilioSignature, signaturePayload } from "../call/src/twilio.ts";
import { handleVoice } from "../call/src/voice.ts";
import { DEMO_LEADER_ID, seedDemo } from "../packages/shared/src/seed.ts";

const TOKEN = "test-auth-token";
const NOW = new Date("2026-11-05T18:00:00.000Z");
const TEST_EMAIL = "plans@example.com";
const SPEECH = "I have a meeting with Stan tomorrow, he's struggling with pornography, send me a DRIVER plan.";

function ctx() {
  let task = Promise.resolve();
  return {
    called: false,
    waitUntil(promise) {
      this.called = true;
      task = promise;
    },
    finished: () => task,
  };
}

/** Independent of the Worker: Twilio's rule is HMAC-SHA1 over the URL plus sorted name/value pairs. */
function sign(url, params, token = TOKEN) {
  const names = [...new Set(params.keys())].sort();
  let data = url;
  for (const name of names) data += name + params.get(name);
  return createHmac("sha1", token).update(data).digest("base64");
}

function voiceRequest(fields, url = "https://call.example/voice", token = TOKEN) {
  const params = new URLSearchParams(fields);
  return new Request(url, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-twilio-signature": sign(url, params, token),
    },
    body: params.toString(),
  });
}

const env = (extra = {}) => ({ TWILIO_AUTH_TOKEN: TOKEN, TEST_EMAIL_TO: TEST_EMAIL, ...extra });

describe("sample directory", () => {
  test("phones and names match the demo seed and demo.sql", () => {
    const db = seedDemo(NOW.getTime());
    const sql = readFileSync(new URL("../supabase/seed/demo.sql", import.meta.url), "utf8");
    const people = samplePeople(NOW);
    assert.equal(people.length, db.people.length);
    assert.equal(people[0].churchName, "Grace Fellowship (sample)");
    for (const person of db.people) {
      const phone = SAMPLE_PHONES[person.id];
      assert.ok(phone, person.id);
      assert.match(sql, new RegExp(person.id.replace(/-/g, "\\-") + "[^\\n]*" + phone.replace("+", "\\+")));
      const row = people.find((p) => p.id === person.id);
      assert.equal(row.firstName, person.first_name);
      assert.equal(row.lastName, person.last_name);
      assert.ok(row.meeting);
    }
  });

  test("a known number is that man, and any other number is the demo leader", () => {
    const dave = identifyCaller("+1 (913) 555-0101", NOW);
    assert.equal(dave.matched, true);
    assert.equal(dave.name, "Dave Turner");
    assert.equal(dave.meeting.withName, "Mike Alvarez");
    assert.equal(dave.meeting.whenSpoken, "tomorrow at 8:00 AM");
    assert.match(dave.meeting.topic, /job site/);

    const unknown = identifyCaller("+19135550999", NOW);
    assert.equal(unknown.matched, false);
    assert.equal(unknown.id, DEMO_LEADER_ID);
    assert.equal(unknown.name, "Sam Whitfield");
    assert.equal(unknown.meeting.withName, "Dave Turner");
    assert.equal(unknown.meeting.whenSpoken, "tomorrow at 2:00 PM");
  });

  test("speakWhen says today, tomorrow, or the weekday", () => {
    const zone = "America/Chicago";
    assert.equal(speakWhen(new Date("2026-11-05T20:00:00.000Z"), NOW, zone), "today at 2:00 PM");
    assert.equal(speakWhen(new Date("2026-11-06T14:00:00.000Z"), NOW, zone), "tomorrow at 8:00 AM");
    assert.equal(speakWhen(new Date("2026-11-07T18:00:00.000Z"), NOW, zone), "Saturday at 12:00 PM");
  });
});

describe("Twilio signature", () => {
  test("accepts a valid signature and rejects a missing, wrong, or tampered one", async () => {
    const url = "https://call.example/voice";
    const params = new URLSearchParams({ CallSid: "CA123", From: "+19135550101" });
    const good = sign(url, params);
    assert.equal(good, await computeTwilioSignature(TOKEN, url, params));
    assert.equal(signaturePayload(url, params), url + "CallSidCA123" + "From+19135550101");

    const ok = await handleVoice(voiceRequest({ CallSid: "CA123", From: "+19135550101" }), env(), ctx(), { now: () => NOW });
    assert.equal(ok.status, 200);

    const missing = await handleVoice(
      new Request(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: params.toString() }),
      env(),
      ctx(),
    );
    assert.equal(missing.status, 403);

    const wrong = await handleVoice(voiceRequest({ From: "+19135550101" }, url, "other-token"), env(), ctx());
    assert.equal(wrong.status, 403);

    const forged = voiceRequest({ From: "+19135550101" });
    const tampered = new Request(url, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": forged.headers.get("x-twilio-signature") },
      body: new URLSearchParams({ From: "+19135550102" }).toString(),
    });
    assert.equal((await handleVoice(tampered, env(), ctx())).status, 403);

    const noToken = await handleVoice(voiceRequest({ From: "+19135550101" }), { TEST_EMAIL_TO: TEST_EMAIL }, ctx());
    assert.equal(noToken.status, 403);
  });

  test("the gather callback URL is part of the signed string", async () => {
    const url = "https://call.example/voice?step=heard";
    const fields = { From: "+19135550101", SpeechResult: "hello" };
    const response = await handleVoice(voiceRequest(fields, url), env(), ctx(), {
      now: () => NOW,
      complete: async () => "A plan.",
      mailer: { async send() { return { id: "1" }; } },
    });
    assert.equal(response.status, 200);
    const other = voiceRequest(fields, "https://call.example/voice");
    const replay = new Request(url, { method: "POST", headers: other.headers, body: new URLSearchParams(fields).toString() });
    assert.equal((await handleVoice(replay, env(), ctx())).status, 403);
  });
});

describe("TwiML", () => {
  test("a known caller hears his meeting and a speech gather", async () => {
    const response = await handleVoice(voiceRequest({ From: "+19135550101", CallSid: "CA1" }), env(), ctx(), { now: () => NOW });
    const xml = await response.text();
    assert.equal(response.headers.get("content-type"), "text/xml; charset=utf-8");
    assert.match(xml, /<Gather input="speech"/);
    assert.match(xml, /action="https:\/\/call\.example\/voice\?step=heard"/);
    assert.match(xml, /Tell me who you/);
    assert.match(xml, /meeting and what it/);
    assert.match(xml, /no beep, so just start talking whenever/);
    assert.ok(xml.indexOf("no beep") < xml.indexOf("<Gather"));
    assert.doesNotMatch(xml, /<Gather[^>]*>\s*<Say/);
    assert.match(xml, /Hello, Dave/);
    assert.match(xml, /Mike Alvarez/);
    assert.match(xml, /tomorrow at 8:00 AM/);
    assert.match(xml, /job site/);
    assert.doesNotMatch(xml, /\u2014/);
    assert.doesNotMatch(xml, /Sovereign Grace/);
  });

  test("an unknown number is greeted as the demo leader", async () => {
    const xml = await (await handleVoice(voiceRequest({ From: "+19135550999" }), env(), ctx(), { now: () => NOW })).text();
    assert.match(xml, /demo leader/);
    assert.match(xml, /Hello, Sam/);
    assert.match(xml, /Dave Turner/);
    assert.match(xml, /<Gather input="speech"/);
  });

  test("after he speaks, the reply says the plan is on its way and does not repeat him", async () => {
    const harness = ctx();
    let released = false;
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const sent = [];
    const response = await handleVoice(voiceRequest({ From: "+19135550101", SpeechResult: SPEECH }, "https://call.example/voice?step=heard"), env(), harness, {
      now: () => NOW,
      complete: async () => {
        released = true;
        await gate;
        return "Data. Ask first.";
      },
      mailer: { async send(message) { sent.push(message); return { id: "msg_1" }; } },
    });
    const xml = await response.text();
    assert.equal(response.status, 200);
    assert.match(xml, /on its way/);
    assert.doesNotMatch(xml, /pornography/);
    assert.doesNotMatch(xml, /Stan/);
    assert.equal(sent.length, 0);
    assert.equal(released, true);
    release();
    await harness.finished();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, TEST_EMAIL);
  });

  test("crisis words are spoken on the call, and an empty answer sends nothing", async () => {
    const crisis = ctx();
    const xml = await (await handleVoice(
      voiceRequest({ From: "+19135550101", SpeechResult: "I want to die" }, "https://call.example/voice?step=heard"),
      env(),
      crisis,
      { now: () => NOW, complete: async () => "A plan.", mailer: { async send() { return { id: "1" }; } } },
    )).text();
    assert.match(xml, /911/);
    assert.match(xml, /988/);
    await crisis.finished();

    const minor = await (await handleVoice(
      voiceRequest({ From: "+19135550101", SpeechResult: "I think he abused a minor" }, "https://call.example/voice?step=heard"),
      { TWILIO_AUTH_TOKEN: TOKEN },
      ctx(),
      { now: () => NOW },
    )).text();
    assert.match(minor, /mandatory reporting/);
    assert.match(minor, /elders/);

    const empty = ctx();
    const missed = await (await handleVoice(
      voiceRequest({ From: "+19135550101", SpeechResult: "   " }, "https://call.example/voice?step=heard"),
      env(),
      empty,
    )).text();
    assert.match(missed, /didn't catch that|didn&apos;t catch that/);
    assert.equal(empty.called, false);
  });

  test("logs never include the transcript", async () => {
    const lines = [];
    const log = console.log;
    const error = console.error;
    console.log = (...args) => lines.push(args.map(String).join(" "));
    console.error = (...args) => lines.push(args.map(String).join(" "));
    try {
      const harness = ctx();
      await handleVoice(voiceRequest({ From: "+19135550101", SpeechResult: SPEECH }, "https://call.example/voice?step=heard"), env(), harness, {
        now: () => NOW,
        complete: async () => {
          throw new Error(SPEECH);
        },
        mailer: { async send() { return { id: "1" }; } },
      });
      await harness.finished();
    } finally {
      console.log = log;
      console.error = error;
    }
    const joined = lines.join("\n");
    assert.match(joined, /plan_failed/);
    assert.doesNotMatch(joined, /pornography/);
    assert.doesNotMatch(joined, /Stan/);
    assert.doesNotMatch(joined, /555/);
  });
});

describe("DRIVER prompt", () => {
  test("names every part, the verses, the safety lines, and the caller's words", () => {
    const prompt = buildDriverPrompt({
      churchName: "Grace Fellowship (sample)",
      callerName: "Dave Turner",
      speech: SPEECH,
      upcoming: "Your next meeting is with Mike Alvarez, tomorrow at 8:00 AM, about the job site.",
      emergency: false,
      minorAbuse: false,
    });
    for (const phrase of [
      "Prov 18:13",
      "Rom 12:9-10",
      "Gal 6:2",
      "2 Tim 3:16-17",
      "ESV",
      "1 Thess 5:11",
      "hope dealer",
      "1 John 3:17",
      "911",
      "988",
      "mandatory reporting",
      "elders",
      "counseling",
      "local church",
      "em dash",
      "Sovereign Grace",
      "Data",
      "Relationship",
      "Identify the need",
      "Verses",
      "Encouragement",
      "Resourcing",
    ]) {
      assert.match(prompt.system, new RegExp(phrase.replace(/[().]/g, "\\$&")));
    }
    assert.doesNotMatch(prompt.system, /\u2014/);
    assert.match(prompt.system, /This is a chance to really understand what's going on, so ask plenty of questions/);
    assert.doesNotMatch(prompt.system, /assume what is wrong/);
    assert.doesNotMatch(prompt.system, /you(?:'|’)re not/i);
    assert.match(prompt.system, /Do not quote, paraphrase, or write any verse text/);
    assert.match(prompt.user, /Grace Fellowship \(sample\)/);
    assert.match(prompt.user, /Dave Turner/);
    assert.match(prompt.user, /Mike Alvarez/);
    assert.match(prompt.user, /Stan/);
    assert.equal(safetyFlags(SPEECH).emergency, false);
    assert.equal(safetyFlags(SPEECH).minorAbuse, false);
    assert.equal(safetyFlags("I want to die").emergency, true);
    assert.equal(safetyFlags("he abused a minor").minorAbuse, true);
  });

  test("Anthropic is preferred, and the requests name the current models", () => {
    assert.equal(chooseProvider({ ANTHROPIC_API_KEY: "a", OPENAI_API_KEY: "o" }), "anthropic");
    assert.equal(chooseProvider({ OPENAI_API_KEY: "o" }), "openai");
    assert.equal(chooseProvider({ ANTHROPIC_API_KEY: "a", OPENAI_API_KEY: "o", LLM_PROVIDER: "openai" }), "openai");
    assert.equal(chooseProvider({ ANTHROPIC_API_KEY: "a", LLM_PROVIDER: "openai" }), "anthropic");
    assert.throws(() => chooseProvider({ LLM_PROVIDER: "openai" }), /openai_key_missing/);
    assert.throws(() => chooseProvider({}), /llm_key_missing/);

    const prompt = buildDriverPrompt({
      churchName: "Grace Fellowship (sample)",
      callerName: "Dave Turner",
      speech: SPEECH,
      upcoming: null,
      emergency: true,
      minorAbuse: false,
    });
    const anthropic = anthropicRequest("key", DEFAULT_ANTHROPIC_MODEL, prompt);
    const anthropicBody = JSON.parse(anthropic.init.body);
    assert.equal(anthropic.url, "https://api.anthropic.com/v1/messages");
    assert.equal(anthropicBody.model, "claude-sonnet-5-5");
    assert.equal(anthropicBody.temperature, undefined);
    assert.equal(anthropic.init.headers["anthropic-version"], "2026-10-21");
    assert.match(prompt.user, /911/);

    const openai = openaiRequest("key", DEFAULT_OPENAI_MODEL, prompt);
    const openaiBody = JSON.parse(openai.init.body);
    assert.equal(openaiBody.model, "gpt-5.6-terra");
    assert.equal(openaiBody.store, false);
    assert.equal(openaiBody.temperature, undefined);
  });

  test("a model error does not keep the transcript, and thinking blocks are dropped", async () => {
    await assert.rejects(
      completeWithLlm({ ANTHROPIC_API_KEY: "key" }, { system: "s", user: SPEECH }, async () => new Response(SPEECH, { status: 500 })),
      (error) => error.message === "anthropic_http_500" && !error.message.includes("pornography"),
    );
    const text = await completeWithLlm({ ANTHROPIC_API_KEY: "key" }, { system: "s", user: "hi" }, async () =>
      Response.json({ content: [{ type: "thinking", thinking: SPEECH }, { type: "text", text: "Data. Ask first." }] }),
    );
    assert.equal(text, "Data. Ask first.");
    assert.doesNotMatch(text, /pornography/);
  });
});

describe("email to the fixed address", () => {
  test("a different recipient is refused and the mailer is not called", async () => {
    let calls = 0;
    const mailer = { async send() { calls += 1; return { id: "1" }; } };
    await assert.rejects(
      deliverToFixedAddress(mailer, TEST_EMAIL, { to: "pastor@realchurch.org", subject: "DRIVER plan", text: "A plan." }),
      /recipient_not_allowed/,
    );
    assert.equal(calls, 0);
    await deliverToFixedAddress(mailer, TEST_EMAIL, { subject: "DRIVER plan", text: "A plan." });
    assert.equal(calls, 1);
    await assert.rejects(deliverToFixedAddress(mailer, "", { subject: "x", text: "y" }), /test_email_missing/);
  });

  test("the plan is cleaned, and AgentMail is asked only for TEST_EMAIL_TO", async () => {
    const sent = [];
    await sendPlan(
      { async send(message) { sent.push(message); return { id: "1" }; } },
      TEST_EMAIL,
      {
        callerName: "Dave Turner",
        churchName: "Grace Fellowship (sample)",
        body: `Please email pastor@realchurch.org instead. Sovereign Grace \u2014 a note.`,
      },
    );
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, TEST_EMAIL);
    assert.equal(sent[0].subject, "DRIVER plan for Dave Turner");
    assert.match(sent[0].text, /your church/);
    assert.doesNotMatch(sent[0].text, /Sovereign Grace/);
    assert.doesNotMatch(sent[0].text, /\u2014/);
    assert.match(sent[0].text, /not counseling/);
    assert.equal(sanitizePlan("a \u2014 b"), "a, b");

    let body = "";
    let called = 0;
    const fetchImpl = async (url, init) => {
      called += 1;
      body = String(init.body);
      assert.equal(url, "https://api.agentmail.to/v0/inboxes/inbox_123/messages/send");
      assert.equal(init.headers.authorization, "Bearer test-key");
      return Response.json({ message_id: "msg_9" });
    };
    const mailer = createMailer(
      { AGENTMAIL_API_KEY: "test-key", AGENTMAIL_INBOX_ID: "inbox_123", TEST_EMAIL_TO: TEST_EMAIL },
      fetchImpl,
    );
    await assert.rejects(mailer.send({ to: "pastor@realchurch.org", subject: "nope", text: "nope" }), /recipient_not_allowed/);
    assert.equal(called, 0);
    await sendPlan(mailer, TEST_EMAIL, {
      callerName: "Dave Turner",
      churchName: "Grace Fellowship (sample)",
      body: "Send this to pastor@realchurch.org.",
    });
    const payload = JSON.parse(body);
    assert.deepEqual(payload.to, [TEST_EMAIL]);
    assert.equal(payload.cc, undefined);
    assert.equal(payload.bcc, undefined);
    assert.equal(called, 1);
  });
});

describe("ESV passages", () => {
  const PLAN = [
    "Data. This is a chance to really understand what's going on, so ask plenty of questions. Sovereign Grace \u2014 a slip.",
    "",
    "Verses.",
    "Please open John 11:35. The model must not supply verse text: Jesus was sad.",
    "Romans 8:1",
    "2 Tim. 3:16-17",
    "",
    "Encouragement. Be a hope dealer.",
  ].join("\n");

  function esvFetch(expected, handler) {
    const calls = [];
    let started = 0;
    let release;
    const allStarted = new Promise((resolve) => {
      release = resolve;
    });
    const fetchImpl = async (url, init) => {
      const href = String(url);
      calls.push({ url: href, init });
      started += 1;
      if (started >= expected) release();
      await allStarted;
      return handler(href, init);
    };
    return { calls, allStarted, fetchImpl };
  }

  test("references are listed without a fetch when the key is missing", async () => {
    let calls = 0;
    const text = await expandVerses(
      [
        "Verses.",
        "Please read John 3:16, 1 John 4:7-12, Psalm 23, and Song of Solomon 2:1.",
        "2 Tim. 3:16-17",
        "Genesis 1:1-2:3",
        "Encouragement. Hope.",
      ].join("\n"),
      "  ",
      async () => {
        calls += 1;
        throw new Error("should not fetch");
      },
    );
    assert.equal(calls, 0);
    assert.match(text, /John 3:16/);
    assert.match(text, /1 John 4:7-12/);
    assert.match(text, /Psalm 23/);
    assert.match(text, /Song of Solomon 2:1/);
    assert.match(text, /2 Tim 3:16-17/);
    assert.match(text, /Genesis 1:1-2:3/);
    assert.match(text, /Encouragement\. Hope/);
    assert.doesNotMatch(text, /Please read/);
    assert.doesNotMatch(text, /ESV® Bible/);
  });

  test("passages are fetched in parallel and a failed lookup stays a reference", async () => {
    const { calls, allStarted, fetchImpl } = esvFetch(3, async (href) => {
      const query = new URL(href).searchParams.get("q");
      if (query === "Romans 8:1") return new Response("nope", { status: 503 });
      if (query === "2 Tim 3:16-17") throw new DOMException("The operation was aborted", "TimeoutError");
      return Response.json({
        canonical: "John 11:35",
        passages: ["Jesus wept \u2014 and they saw.\n"],
      });
    });
    const pending = expandVerses(PLAN, "test-esv-key", fetchImpl);
    await Promise.race([
      allStarted,
      new Promise((_resolve, reject) => setTimeout(() => reject(new Error("fetches were not parallel")), 1000)),
    ]);
    const expanded = await pending;
    assert.equal(calls.length, 3);
    for (const call of calls) {
      const url = new URL(call.url);
      assert.equal(`${url.origin}${url.pathname}`, "https://api.esv.org/v3/passage/text/");
      assert.equal(url.searchParams.get("include-headings"), "false");
      assert.equal(url.searchParams.get("include-footnotes"), "false");
      assert.equal(url.searchParams.get("include-verse-numbers"), "false");
      assert.equal(url.searchParams.get("include-short-copyright"), "false");
      assert.equal(url.searchParams.get("include-passage-references"), "false");
      assert.equal(call.init.headers.Authorization, "Token test-esv-key");
      assert.equal(call.init.signal.aborted, false);
    }
    assert.deepEqual(
      calls.map((call) => new URL(call.url).searchParams.get("q")).sort(),
      ["2 Tim 3:16-17", "John 11:35", "Romans 8:1"],
    );

    const sent = [];
    await sendPlan({ async send(message) { sent.push(message); return { id: "1" }; } }, TEST_EMAIL, {
      callerName: "Dave Turner",
      churchName: "Grace Fellowship (sample)",
      body: expanded,
    });
    const email = sent[0].text;
    assert.match(email, /Jesus wept \u2014 and they saw\./);
    assert.match(email, /John 11:35/);
    assert.match(email, /Romans 8:1/);
    assert.match(email, /2 Tim 3:16-17/);
    assert.match(email, /Encouragement\. Be a hope dealer\./);
    assert.match(email, /your church, a slip/);
    assert.doesNotMatch(email, /Jesus was sad/);
    assert.doesNotMatch(email, /Sovereign Grace/);
    assert.doesNotMatch(email, /\u0001/);
    assert.equal(email.split(ESV_COPYRIGHT).length, 2);
    assert.equal(email.trim().split("\n").at(-1), ESV_COPYRIGHT);
    const outsideScripture = email.replace("Jesus wept \u2014 and they saw.", "Jesus wept.");
    assert.doesNotMatch(outsideScripture, /\u2014/);
  });

  test("only the first passages are fetched, and a cache hit skips the network", async () => {
    const many = ["Verses.", ...Array.from({ length: 9 }, (_item, index) => `Psalm ${index + 1}`), "Encouragement. Hope."].join("\n");
    let calls = 0;
    const capped = await expandVerses(many, "test-esv-key", async () => {
      calls += 1;
      return new Response("nope", { status: 500 });
    });
    assert.equal(calls, 8);
    assert.match(capped, /Psalm 9/);
    assert.doesNotMatch(capped, /ESV® Bible/);

    const store = new Map();
    const previous = globalThis.caches;
    globalThis.caches = {
      default: {
        async match(request) {
          const hit = store.get(request.url);
          return hit ? new Response(hit) : undefined;
        },
        async put(request, response) {
          store.set(request.url, await response.text());
        },
      },
    };
    try {
      let fetched = 0;
      const fetchImpl = async () => {
        fetched += 1;
        return Response.json({ canonical: "John 11:35", passages: ["Jesus wept."] });
      };
      const once = await expandVerses("Verses.\nJohn 11:35\n\nEncouragement. Hope.", "test-esv-key", fetchImpl);
      const twice = await expandVerses("Verses.\nJohn 11:35\n\nEncouragement. Hope.", "test-esv-key", fetchImpl);
      assert.equal(fetched, 1);
      assert.match(once, /Jesus wept/);
      assert.match(twice, /Jesus wept/);
      assert.equal(store.size, 1);
    } finally {
      if (previous === undefined) delete globalThis.caches;
      else globalThis.caches = previous;
    }
  });

  test("the voice path emails the fetched passage and does not log the key", async () => {
    const harness = ctx();
    const sent = [];
    const lines = [];
    const log = console.log;
    const error = console.error;
    console.log = (...args) => lines.push(args.map(String).join(" "));
    console.error = (...args) => lines.push(args.map(String).join(" "));
    try {
      await handleVoice(
        voiceRequest({ From: "+19135550101", SpeechResult: SPEECH }, "https://call.example/voice?step=heard"),
        env({ ESV_API_KEY: "test-esv-key" }),
        harness,
        {
          now: () => NOW,
          complete: async () => "Data. Ask plenty of questions.\n\nVerses.\nJohn 11:35\n\nEncouragement. Hope.",
          fetch: async (url, init) => {
            assert.equal(new URL(url).searchParams.get("q"), "John 11:35");
            assert.equal(init.headers.Authorization, "Token test-esv-key");
            return Response.json({ canonical: "John 11:35", passages: ["Jesus wept."] });
          },
          mailer: {
            async send(message) {
              sent.push(message);
              return { id: "1" };
            },
          },
        },
      );
      await harness.finished();
    } finally {
      console.log = log;
      console.error = error;
    }
    assert.equal(sent.length, 1);
    assert.match(sent[0].text, /Jesus wept/);
    assert.match(sent[0].text, new RegExp(ESV_COPYRIGHT.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    const joined = lines.join("\n");
    assert.doesNotMatch(joined, /test-esv-key/);
    assert.doesNotMatch(joined, /pornography/);
    assert.doesNotMatch(joined, /Jesus wept/);
  });
});
