// The live /agent line: menu, signature, tool gates, streaming, and the sample fallback.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, test } from "node:test";
import { Conversation, FILLER_DELAY_MS, toolFiller } from "../call/src/agent/conversation.ts";
import { FallbackPastoralData, SamplePastoralData } from "../call/src/agent/data.ts";
import { agentAnthropicRequest, agentModel, streamAgentTurn } from "../call/src/agent/llm.ts";
import { hashPin } from "../call/src/agent/pin.ts";
import { agentSystemPrompt, isTeachingSpeech } from "../call/src/agent/prompt.ts";
import { handleAgent, handleRelay, MENU_COPY, relaySignatureOk } from "../call/src/agent/route.ts";
import { classifyMessage, safeRecordingUrl } from "../call/src/agent/message.ts";
import { sampleLookup, samplePrayer } from "../call/src/agent/sample.ts";
import { spokenText, TokenBuffer } from "../call/src/agent/speak.ts";
import { bookSearchRequest, cachedEmbedding, cacheKeyForQuery, clearEmbeddingCache, DataError, isAllowedTeachingRpc, isPublicTeachingPreacher, librarySemanticRequest, libraryTextRequest, matchSermonUnitsRequest, parseLibraryRows, parseMatchSermonRows, rememberEmbedding, sermonSearchRequest, SupabasePastoralData, readableTeachingTitle, trimHits, voyageRequest } from "../call/src/agent/supabase.ts";
import { runTool } from "../call/src/agent/tools.ts";
import { unknownCaller } from "../call/src/agent/types.ts";
import worker from "../call/src/index.ts";

const TOKEN = "test-auth-token";
const NOW = new Date("2026-11-05T18:00:00.000Z");
const TEST_EMAIL = "plans@example.com";
const SPEECH = "Tell me about Dave, he is struggling and I need a plan.";

function sign(url, params, token = TOKEN) {
  const names = [...new Set(params.keys())].sort();
  let data = url;
  for (const name of names) data += name + params.get(name);
  return createHmac("sha1", token).update(data).digest("base64");
}

function formRequest(url, fields, token = TOKEN) {
  const params = new URLSearchParams(fields);
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": sign(url, params, token) },
    body: params.toString(),
  });
}

const env = (extra = {}) => ({ TWILIO_AUTH_TOKEN: TOKEN, TEST_EMAIL_TO: TEST_EMAIL, ...extra });

function sampleData() {
  return new SamplePastoralData(() => NOW);
}

describe("agent menu", () => {
  test("the greeting, schedule, and press 1 play in the relay's ElevenLabs voice, and the session can hand off", async () => {
    const url = "https://call.example/agent";
    const response = await handleAgent(formRequest(url, { CallSid: "CA12345678", From: "+19135550101" }), env());
    const xml = await response.text();
    assert.equal(response.headers.get("content-type"), "text/xml; charset=utf-8");
    assert.doesNotMatch(xml, /<Gather|<Say/);
    assert.match(xml, /welcomeGreeting="[^"]*(Press 1 for a report, press 2 to leave a longer message, or just ask|Press 2 to leave a longer message, or just ask|Just ask)\."/);
    assert.match(xml, /welcomeGreetingInterruptible="any"/);
    assert.match(xml, /ttsProvider="ElevenLabs" voice="nPczCjzI2devNBz1zQrb-v4_turbo" elevenlabsTextNormalization="on"/);
    assert.match(xml, /transcriptionProvider="Deepgram" speechModel="nova-3-general"/);
    assert.match(xml, /<Connect action="https:\/\/call\.example\/agent\?step=done" method="POST">/);
    assert.match(xml, /wss:\/\/call\.example\/relay\/CA12345678/);
    assert.match(xml, /dtmfDetection="true"/);
    assert.match(xml, /Bye-vocational/);
    assert.doesNotMatch(xml, /\u2014/);
    assert.doesNotMatch(xml, /Sovereign Grace/);
    assert.equal(MENU_COPY.includes("\u2014"), false);
  });

  test("the voice comes from config, and gather mode keeps the old menu", async () => {
    const url = "https://call.example/agent";
    const xml = await (await handleAgent(formRequest(url, { CallSid: "CA12345678", From: "+19135550101" }), env({ AGENT_GREETING_MODE: "gather", AGENT_TTS_PROVIDER: "Amazon", AGENT_VOICE: "Joanna-Neural" }))).text();
    assert.match(xml, /<Gather input="dtmf speech"/);
    assert.match(xml, /action="https:\/\/call\.example\/agent\?step=menu"/);
    assert.match(xml, /Press 1 for a report, press 2 to leave a longer message, or just ask|Press 2 to leave a longer message, or just ask|Just ask/);
    assert.match(xml, /ttsProvider="Amazon" voice="Joanna-Neural"/);
    assert.doesNotMatch(xml, /elevenlabsTextNormalization/);
  });

  test("when the session ends, a press-1 handoff goes to the report, press 2 records a message, and anything else hangs up", async () => {
    const done = "https://call.example/agent?step=done";
    const report = await (await handleAgent(formRequest(done, { CallSid: "CA12345678", HandoffData: JSON.stringify({ next: "report" }) }), env())).text();
    assert.match(report, /<Redirect method="POST">https:\/\/call\.example\/voice<\/Redirect>/);
    const message = await (await handleAgent(formRequest(done, { CallSid: "CA12345678", HandoffData: JSON.stringify({ next: "message" }) }), env())).text();
    assert.match(message, /<Record maxLength="600" finishOnKey="#"/);
    assert.match(message, /Leave your message after the tone/);
    assert.match(message, /action="https:\/\/call\.example\/agent\?step=recorded"/);
    assert.match(message, /recordingStatusCallback="https:\/\/call\.example\/agent\?step=recording"/);
    assert.doesNotMatch(message, /\u2014/);
    const ended = await (await handleAgent(formRequest(done, { CallSid: "CA12345678" }), env())).text();
    assert.match(ended, /<Hangup\/>/);
  });

  test("pressing 1 before the conversation starts asks for the report topic, but not later, and strangers are told no", async () => {
    const make = () =>
      new Conversation({ data: sampleData(), stream: async (_s, _m, onText) => { onText("Sure."); return { text: "Sure.", toolCalls: [], stop: "end" }; }, runTool: async () => "" });
    const spoken = [];
    const outbound = { text: (token) => spoken.push(token) };
    const signal = new AbortController().signal;
    const known = make();
    known.caller = { ...unknownCaller(), known: true, firstName: "Chris", name: "Chris Test" };
    await known.handle({ type: "dtmf", digit: "1" }, outbound, signal);
    assert.match(spoken.join(""), /What should the report be about\?/);
    assert.equal(known.messages.length, 2);
    const stranger = make();
    spoken.length = 0;
    await stranger.handle({ type: "dtmf", digit: "1" }, outbound, signal);
    assert.match(spoken.join(""), /Reports are for the pastors on the team list/);
    const talking = make();
    talking.caller = known.caller;
    await talking.handle({ type: "prompt", voicePrompt: "Hello there", last: true }, outbound, signal);
    spoken.length = 0;
    await talking.handle({ type: "dtmf", digit: "1" }, outbound, signal);
    assert.doesNotMatch(spoken.join(""), /report be about/);
  });

  test("pressing 2 before the conversation starts hands off to a long recording, but not later, and strangers are told no", async () => {
    const make = () =>
      new Conversation({ data: sampleData(), stream: async (_s, _m, onText) => { onText("Sure."); return { text: "Sure.", toolCalls: [], stop: "end" }; }, runTool: async () => "" });
    const spoken = [];
    let handoff = null;
    const outbound = { text: (token) => spoken.push(token), end: (data) => { handoff = data; } };
    const signal = new AbortController().signal;
    const known = make();
    known.caller = { ...unknownCaller(), known: true, firstName: "Chris", name: "Chris Test", churchId: "church-1", personId: "person-1" };
    await known.handle({ type: "dtmf", digit: "2" }, outbound, signal);
    assert.equal(handoff, JSON.stringify({ next: "message" }));
    assert.equal(spoken.join(""), "");
    const stranger = make();
    spoken.length = 0;
    handoff = null;
    await stranger.handle({ type: "dtmf", digit: "2" }, outbound, signal);
    assert.match(spoken.join(""), /pastors on the team list/);
    assert.equal(handoff, null);
    const talking = make();
    talking.caller = known.caller;
    await talking.handle({ type: "prompt", voicePrompt: "Hello there", last: true }, outbound, signal);
    spoken.length = 0;
    handoff = null;
    await talking.handle({ type: "dtmf", digit: "2" }, outbound, signal);
    assert.equal(handoff, null);
    assert.doesNotMatch(spoken.join(""), /pastors on the team list/);
  });

  test("press 1 redirects to /voice, and speech connects without putting the words in the log", async () => {
    const lines = [];
    const log = console.log;
    console.log = (...args) => lines.push(args.map(String).join(" "));
    try {
      const pressed = await (
        await handleAgent(formRequest("https://call.example/agent?step=menu", { CallSid: "CA12345678", Digits: "1", From: "+19135550101" }), env())
      ).text();
      assert.match(pressed, /<Redirect method="POST">https:\/\/call\.example\/voice<\/Redirect>/);
      assert.doesNotMatch(pressed, /ConversationRelay/);

      const spoken = await (
        await handleAgent(
          formRequest("https://call.example/agent?step=menu", { CallSid: "CA12345678", SpeechResult: SPEECH, From: "+19135550101" }),
          env(),
        )
      ).text();
      assert.match(spoken, /<Parameter name="opening"/);
      assert.match(spoken, /ConversationRelay/);
      assert.doesNotMatch(spoken, /welcomeGreeting/);
    } finally {
      console.log = log;
    }
    const joined = lines.join("\n");
    assert.match(joined, /agent_report/);
    assert.match(joined, /agent_connect/);
    assert.doesNotMatch(joined, /struggling/);
    assert.doesNotMatch(joined, /555/);
  });

  test("a bad signature is refused, and /voice through the worker is unchanged", async () => {
    const url = "https://call.example/agent";
    const unsigned = new Request(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "CallSid=CA12345678" });
    assert.equal((await handleAgent(unsigned, env())).status, 403);
    assert.equal((await handleAgent(formRequest(url, { CallSid: "CA12345678" }, "other"), env())).status, 403);

    const voice = await worker.fetch(formRequest("https://call.example/voice", { From: "+19135550101", CallSid: "CA1" }), env(), { waitUntil() {} });
    const xml = await voice.text();
    assert.match(xml, /Hello, Dave/);
    assert.match(xml, /action="https:\/\/call\.example\/voice\?step=heard"/);
    assert.doesNotMatch(xml, /ConversationRelay/);
  });

  test("press 2 on the gather menu records for a known caller and refuses a stranger", async () => {
    const menu = "https://call.example/agent?step=menu";
    const known = await (await handleAgent(formRequest(menu, { CallSid: "CA12345678", Digits: "2", From: "+19135550101" }), env({ AGENT_GREETING_MODE: "gather" }), { data: sampleData() })).text();
    assert.match(known, /<Record maxLength="600"/);
    assert.match(known, /transcribe="true"/);
    assert.match(known, /transcribeCallback="https:\/\/call.example\/agent\?step=transcript"/);
    assert.match(known, /Leave your message after the tone/);
    assert.doesNotMatch(known, /ConversationRelay/);
    const stranger = await (await handleAgent(formRequest(menu, { CallSid: "CA12345678", Digits: "2", From: "+15550000000" }), env({ AGENT_GREETING_MODE: "gather" }), { data: sampleData() })).text();
    assert.match(stranger, /pastors on the team list/);
    assert.doesNotMatch(stranger, /<Record/);
  });

  test("after a recording, the caller hears thanks, and the message is saved even without a transcript", async () => {
    const lines = [];
    const log = console.log;
    const err = console.error;
    console.log = (...args) => lines.push(args.map(String).join(" "));
    console.error = (...args) => lines.push(args.map(String).join(" "));
    const stored = [];
    const usage = [];
    const recSid = "REaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const recUrl = `https://api.twilio.com/2010-04-01/Accounts/ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/Recordings/${recSid}`;
    const fetchImpl = async (url, init = {}) => {
      const href = String(url);
      if (href.includes("/v1/audio/transcriptions") || href.includes("api.deepgram.com")) return new Response("should not be called", { status: 500 });
      if (href.startsWith(recUrl)) return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
      if (href.includes("/storage/v1/object/")) return new Response("{}", { status: 200 });
      if (href.includes("/rest/v1/inbox_items?message_sid=")) return Response.json([]);
      if (href.includes("/rest/v1/inbox_items?select=id") && init.method === "POST") {
        stored.push(JSON.parse(init.body));
        return Response.json([{ id: "item-voice-1" }]);
      }
      if (href.includes("/rest/v1/usage_events")) {
        usage.push(JSON.parse(init.body));
        return new Response(null, { status: 201 });
      }
      return new Response("no", { status: 404 });
    };
    const pending = [];
    try {
      const thanks = await (
        await handleAgent(
          formRequest("https://call.example/agent?step=recorded", {
            CallSid: "CA12345678",
            From: "+19135550101",
            RecordingSid: recSid,
            RecordingUrl: recUrl,
            RecordingDuration: "42",
            RecordingStatus: "completed",
          }),
          env({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_AGENT_KEY: "test-key", TWILIO_ACCOUNT_SID: "ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }),
          { data: sampleData(), fetch: fetchImpl, waitUntil: (work) => pending.push(work) },
        )
      ).text();
      assert.match(thanks, /Thanks. I have it/);
      assert.match(thanks, /<Hangup\/>/);
      await Promise.all(pending);
      assert.equal(stored.length, 1);
      assert.equal(stored[0].item_type, "voice");
      assert.equal(stored[0].kind, "other");
      assert.equal(stored[0].summary, "Longer message");
      assert.equal(stored[0].body, null);
      assert.equal(stored[0].status, "kept");
      assert.match(stored[0].storage_path, /voice\/REaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\.mp3$/);
      assert.equal(usage[0].tool, "Long message");
      assert.equal(usage[0].detail, "other");
      const joined = lines.join("\n");
      assert.doesNotMatch(joined, /openai/);
      assert.doesNotMatch(joined, /555/);
    } finally {
      console.log = log;
      console.error = err;
    }
  });

  test("Twilio's transcript is filed on the saved message, without logging the words", async () => {
    const lines = [];
    const log = console.log;
    const err = console.error;
    console.log = (...args) => lines.push(args.map(String).join(" "));
    console.error = (...args) => lines.push(args.map(String).join(" "));
    const SPEECH = "After the Saturday setup meeting we decided to move the work day to the 12th.";
    const recSid = "REaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const patches = [];
    const fetchImpl = async (url, init = {}) => {
      const href = String(url);
      if (href.includes("/v1/audio/transcriptions") || href.includes("api.deepgram.com")) return new Response("should not be called", { status: 500 });
      if (href.includes("/rest/v1/inbox_items?message_sid=")) {
        return Response.json([{ id: "item-voice-1", body: null, storage_path: "church/person/voice/rec.mp3" }]);
      }
      if (href.includes("/rest/v1/inbox_items?id=in.") && init.method === "PATCH") {
        patches.push(JSON.parse(init.body));
        return new Response(null, { status: 204 });
      }
      return new Response("no", { status: 404 });
    };
    const pending = [];
    try {
      const reply = await (
        await handleAgent(
          formRequest("https://call.example/agent?step=transcript", {
            CallSid: "CA12345678",
            From: "+19135550101",
            RecordingSid: recSid,
            TranscriptionSid: "TRaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            TranscriptionStatus: "completed",
            TranscriptionText: SPEECH,
          }),
          env({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_AGENT_KEY: "test-key", TWILIO_ACCOUNT_SID: "ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }),
          { data: sampleData(), fetch: fetchImpl, waitUntil: (work) => pending.push(work) },
        )
      ).text();
      assert.equal(reply, "ok");
      await Promise.all(pending);
      assert.equal(patches.length, 1);
      assert.equal(patches[0].kind, "debrief");
      assert.equal(patches[0].summary, "Meeting debrief");
      assert.equal(patches[0].body, SPEECH);
      assert.equal(patches[0].extracted_text, SPEECH);
      assert.equal(patches[0].status, "kept");
      const joined = lines.join("\n");
      assert.doesNotMatch(joined, /work day/);
      assert.doesNotMatch(joined, /12th/);
      assert.doesNotMatch(joined, /555/);
    } finally {
      console.log = log;
      console.error = err;
    }
  });

  test("a failed Twilio transcript leaves the saved message in place", async () => {
    const patches = [];
    const stored = [];
    const recSid = "REaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const fetchImpl = async (url, init = {}) => {
      const href = String(url);
      if (href.includes("/rest/v1/inbox_items?message_sid=")) {
        return Response.json([{ id: "item-voice-1", body: null, storage_path: "church/person/voice/rec.mp3" }]);
      }
      if (href.includes("/rest/v1/inbox_items?id=in.") && init.method === "PATCH") {
        patches.push(JSON.parse(init.body));
        return new Response(null, { status: 204 });
      }
      if (href.includes("/rest/v1/inbox_items?select=id") && init.method === "POST") {
        stored.push(JSON.parse(init.body));
        return Response.json([{ id: "item-voice-2" }]);
      }
      return new Response("no", { status: 404 });
    };
    const pending = [];
    const reply = await (
      await handleAgent(
        formRequest("https://call.example/agent?step=transcript", {
          CallSid: "CA12345678",
          From: "+19135550101",
          RecordingSid: recSid,
          TranscriptionStatus: "failed",
        }),
        env({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_AGENT_KEY: "test-key" }),
        { data: sampleData(), fetch: fetchImpl, waitUntil: (work) => pending.push(work) },
      )
    ).text();
    assert.equal(reply, "ok");
    await Promise.all(pending);
    assert.deepEqual(patches, []);
    assert.deepEqual(stored, []);
  });
});


  test("when a Deepgram key is set, a long recording is transcribed and filed, without logging the words", async () => {
    const lines = [];
    const log = console.log;
    const err = console.error;
    console.log = (...args) => lines.push(args.map(String).join(" "));
    console.error = (...args) => lines.push(args.map(String).join(" "));
    const SPEECH = "After the hospital visit meeting I debriefed with the family. They are doing better, and I will follow up on Friday.";
    const recSid = "REaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const recUrl = `https://api.twilio.com/2010-04-01/Accounts/ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/Recordings/${recSid}`;
    const audio = new Uint8Array([1, 2, 3, 4, 5]);
    const stored = [];
    const patches = [];
    const deepgram = [];
    const fetchImpl = async (url, init = {}) => {
      const href = String(url);
      if (href.includes("api.deepgram.com/v1/listen")) {
        deepgram.push({ href, method: init.method, headers: init.headers, body: init.body });
        return Response.json({ results: { channels: [{ alternatives: [{ transcript: SPEECH }] }] } });
      }
      if (href.startsWith(recUrl)) return new Response(audio, { status: 200 });
      if (href.includes("/storage/v1/object/")) return new Response("{}", { status: 200 });
      if (href.includes("/rest/v1/inbox_items?message_sid=")) return Response.json([]);
      if (href.includes("/rest/v1/inbox_items?select=id") && init.method === "POST") {
        stored.push(JSON.parse(init.body));
        return Response.json([{ id: "item-voice-long-1" }]);
      }
      if (href.includes("/rest/v1/inbox_items?id=in.") && init.method === "PATCH") {
        patches.push(JSON.parse(init.body));
        return new Response(null, { status: 204 });
      }
      if (href.includes("/rest/v1/usage_events")) return new Response(null, { status: 201 });
      return new Response("no", { status: 404 });
    };
    const pending = [];
    try {
      const thanks = await (
        await handleAgent(
          formRequest("https://call.example/agent?step=recorded", {
            CallSid: "CA12345678",
            From: "+19135550101",
            RecordingSid: recSid,
            RecordingUrl: recUrl,
            RecordingDuration: "181",
            RecordingStatus: "completed",
          }),
          env({
            SUPABASE_URL: "https://example.supabase.co",
            SUPABASE_AGENT_KEY: "test-key",
            TWILIO_ACCOUNT_SID: "ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            DEEPGRAM_API_KEY: "test-deepgram-key",
          }),
          { data: sampleData(), fetch: fetchImpl, waitUntil: (work) => pending.push(work) },
        )
      ).text();
      assert.match(thanks, /Thanks. I have it/);
      await Promise.all(pending);
      assert.equal(stored.length, 1);
      assert.equal(stored[0].body, null);
      assert.equal(stored[0].item_type, "voice");
      assert.equal(deepgram.length, 1);
      const listen = new URL(deepgram[0].href);
      assert.equal(listen.origin + listen.pathname, "https://api.deepgram.com/v1/listen");
      assert.equal(listen.searchParams.get("model"), "nova-3");
      assert.equal(listen.searchParams.get("smart_format"), "true");
      assert.equal(listen.searchParams.get("punctuate"), "true");
      assert.equal(deepgram[0].method, "POST");
      assert.equal(deepgram[0].headers.authorization, "Token test-deepgram-key");
      assert.equal(deepgram[0].headers["content-type"], "audio/mpeg");
      assert.deepEqual(deepgram[0].body, audio);
      assert.equal(patches.length, 1);
      assert.equal(patches[0].body, SPEECH);
      assert.equal(patches[0].extracted_text, SPEECH);
      assert.equal(patches[0].kind, "debrief");
      assert.equal(patches[0].summary, "Meeting debrief");
      assert.equal(patches[0].status, "kept");
      const joined = lines.join("\n");
      assert.doesNotMatch(joined, /hospital visit/);
      assert.doesNotMatch(joined, /follow up on Friday/);
      assert.doesNotMatch(joined, /test-deepgram-key/);
      assert.doesNotMatch(joined, /555/);
    } finally {
      console.log = log;
      console.error = err;
    }
  });

  test("Twilio's transcript is ignored when Deepgram already filed the message", async () => {
    const patches = [];
    const recSid = "REaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const already = "After the meeting we moved the work day to the 12th.";
    const fetchImpl = async (url, init = {}) => {
      const href = String(url);
      if (href.includes("/rest/v1/inbox_items?message_sid=")) {
        return Response.json([{ id: "item-voice-1", body: already, storage_path: "church/person/voice/rec.mp3" }]);
      }
      if (href.includes("/rest/v1/inbox_items?id=in.") && init.method === "PATCH") {
        patches.push(JSON.parse(init.body));
        return new Response(null, { status: 204 });
      }
      return new Response("no", { status: 404 });
    };
    const pending = [];
    const reply = await (
      await handleAgent(
        formRequest("https://call.example/agent?step=transcript", {
          CallSid: "CA12345678",
          From: "+19135550101",
          RecordingSid: recSid,
          TranscriptionStatus: "completed",
          TranscriptionText: "A later Twilio transcript should not replace the Deepgram text.",
        }),
        env({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_AGENT_KEY: "test-key" }),
        { data: sampleData(), fetch: fetchImpl, waitUntil: (work) => pending.push(work) },
      )
    ).text();
    assert.equal(reply, "ok");
    await Promise.all(pending);
    assert.deepEqual(patches, []);
  });

  test("if Deepgram fails, Twilio's later transcript is still filed", async () => {
    const lines = [];
    const log = console.log;
    const err = console.error;
    console.log = (...args) => lines.push(args.map(String).join(" "));
    console.error = (...args) => lines.push(args.map(String).join(" "));
    const SPEECH = "After the Saturday setup meeting we decided to move the work day to the 12th.";
    const recSid = "REaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const recUrl = `https://api.twilio.com/2010-04-01/Accounts/ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/Recordings/${recSid}`;
    const stored = [];
    const patches = [];
    const fetchImpl = async (url, init = {}) => {
      const href = String(url);
      if (href.includes("api.deepgram.com/v1/listen")) return new Response("unavailable", { status: 503 });
      if (href.startsWith(recUrl)) return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
      if (href.includes("/storage/v1/object/")) return new Response("{}", { status: 200 });
      if (href.includes("/rest/v1/inbox_items?message_sid=")) {
        if (stored.length) return Response.json([{ id: "item-voice-1", body: null, storage_path: "church/person/voice/rec.mp3" }]);
        return Response.json([]);
      }
      if (href.includes("/rest/v1/inbox_items?select=id") && init.method === "POST") {
        stored.push(JSON.parse(init.body));
        return Response.json([{ id: "item-voice-1" }]);
      }
      if (href.includes("/rest/v1/inbox_items?id=in.") && init.method === "PATCH") {
        patches.push(JSON.parse(init.body));
        return new Response(null, { status: 204 });
      }
      if (href.includes("/rest/v1/usage_events")) return new Response(null, { status: 201 });
      return new Response("no", { status: 404 });
    };
    const pending = [];
    const deps = { data: sampleData(), fetch: fetchImpl, waitUntil: (work) => pending.push(work) };
    const voiceEnv = env({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_AGENT_KEY: "test-key",
      TWILIO_ACCOUNT_SID: "ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      DEEPGRAM_API_KEY: "test-deepgram-key",
    });
    try {
      await handleAgent(
        formRequest("https://call.example/agent?step=recording", {
          CallSid: "CA12345678",
          From: "+19135550101",
          RecordingSid: recSid,
          RecordingUrl: recUrl,
          RecordingDuration: "181",
          RecordingStatus: "completed",
        }),
        voiceEnv,
        deps,
      );
      await Promise.all(pending);
      pending.length = 0;
      assert.equal(stored.length, 1);
      assert.equal(stored[0].body, null);
      assert.deepEqual(patches, []);
      const reply = await (
        await handleAgent(
          formRequest("https://call.example/agent?step=transcript", {
            CallSid: "CA12345678",
            From: "+19135550101",
            RecordingSid: recSid,
            TranscriptionStatus: "completed",
            TranscriptionText: SPEECH,
          }),
          voiceEnv,
          deps,
        )
      ).text();
      assert.equal(reply, "ok");
      await Promise.all(pending);
      assert.equal(patches.length, 1);
      assert.equal(patches[0].body, SPEECH);
      assert.equal(patches[0].kind, "debrief");
      const joined = lines.join("\n");
      assert.doesNotMatch(joined, /work day/);
      assert.doesNotMatch(joined, /test-deepgram-key/);
    } finally {
      console.log = log;
      console.error = err;
    }
  });

describe("long message classify", () => {
  test("classifies prayer first, then a debrief or a request, and never uses an em dash", async () => {
    assert.equal(classifyMessage("Please pray for my neighbor after the meeting."), "prayer_need");
    assert.equal(classifyMessage("After the meeting we moved the work day to the 12th."), "debrief");
    assert.equal(classifyMessage("After the Saturday setup meeting we decided to move the work day to the 12th."), "debrief");
    assert.equal(classifyMessage("Can you send the roster to the elders this week?"), "request");
    assert.equal(classifyMessage("Just thinking out loud about Sunday."), "other");
    assert.equal(safeRecordingUrl("https://evil.example/recording.mp3"), null);
    assert.equal(
      safeRecordingUrl("https://api.twilio.com/2010-04-01/Accounts/ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/Recordings/REaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
      "https://api.twilio.com/2010-04-01/Accounts/ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/Recordings/REaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.mp3",
    );
    assert.equal(MENU_COPY.includes("press 2 to leave a longer message"), true);
    assert.equal(MENU_COPY.includes("\u2014"), false);
  });
});

describe("relay handshake", () => {
  test("accepts the signature on the wss url Twilio requested", async () => {
    const wss = "wss://call.example/relay/CA12345678";
    const https = "https://call.example/relay/CA12345678";
    const request = new Request(https, { headers: { Upgrade: "websocket", "X-Twilio-Signature": sign(wss, new URLSearchParams()) } });
    assert.equal(await relaySignatureOk(TOKEN, request), true);
    let forwarded = "";
    const namespace = {
      idFromName(name) {
        forwarded = name;
        return name;
      },
      get() {
        return { fetch: async () => new Response("forwarded", { status: 200 }) };
      },
    };
    const response = await handleRelay(request, env({ CALL_SESSION: namespace }));
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "forwarded");
    assert.equal(forwarded, "CA12345678");
    const bad = new Request(https, { headers: { Upgrade: "websocket", "X-Twilio-Signature": "nope" } });
    assert.equal((await handleRelay(bad, env({ CALL_SESSION: namespace }))).status, 403);
  });
});

describe("sample tools and gates", () => {
  test("an unknown caller can search teaching and cannot read a household", async () => {
    const data = sampleData();
    const caller = unknownCaller();
    const teaching = await runTool("search_teaching", { query: "hope" }, { env: {}, caller, pinOk: false, data });
    assert.match(teaching, /Psalm 23/);
    assert.match(teaching, /Sample library/);
    const hidden = await runTool("lookup_person", { name: "Dave Turner" }, { env: {}, caller, pinOk: true, data });
    assert.match(hidden, /not on the team list/);
    assert.doesNotMatch(hidden, /Laura/);
  });

  test("a sample caller hears Dave's household, and private sample needs stay out", async () => {
    const data = sampleData();
    const caller = await data.findCaller("+1 (913) 555-0101");
    assert.equal(caller.firstName, "Dave");
    assert.equal(caller.email, "dave@example.com");
    const prep = await runTool("meeting_prep", { name: "Dave Turner" }, { env: {}, caller, pinOk: true, data });
    assert.match(prep, /Laura/);
    assert.match(prep, /Owen/);
    assert.match(prep, /Claire/);
    assert.match(prep, /Bivo men/);
    const prayer = samplePrayer(NOW).map((need) => need.name + " " + need.need).join(" ");
    assert.match(prayer, /Walt Brenner/);
    assert.doesNotMatch(prayer, /Greg Novak/);
    assert.doesNotMatch(prayer, /biopsy/);
    assert.equal(sampleLookup("Greg Novak", NOW), null);
  });

  test("a PIN gates person tools, and the digits are not logged", async () => {
    const pinHash = await hashPin("8642");
    const data = sampleData();
    const base = await data.findCaller("+19135550100");
    const caller = { ...base, pinHash };
    const blocked = await runTool("lookup_person", { name: "Dave" }, { env: {}, caller, pinOk: false, data });
    assert.match(blocked, /PIN required/);
    assert.doesNotMatch(blocked, /Laura/);

    const lines = [];
    const log = console.log;
    console.log = (...args) => lines.push(args.map(String).join(" "));
    const spoken = [];
    const convo = new Conversation({
      data,
      stream: async () => ({ text: "", toolCalls: [], stop: "end" }),
      runTool: async () => "",
    });
    convo.caller = caller;
    try {
      for (const digit of "8642") {
        await convo.handle({ type: "dtmf", digit }, { text: (token) => spoken.push(token) }, new AbortController().signal);
      }
    } finally {
      console.log = log;
    }
    assert.equal(convo.pinOk, true);
    assert.match(spoken.join(" "), /Thank you/);
    assert.doesNotMatch(lines.join("\n"), /8642/);
    const open = await runTool("lookup_person", { name: "Dave" }, { env: {}, caller, pinOk: true, data });
    assert.match(open, /Laura/);
  });

  test("driver_plan emails only TEST_EMAIL_TO, and send_summary uses the address on file", async () => {
    const data = sampleData();
    const caller = await data.findCaller("+19135550101");
    const plans = [];
    const notes = [];
    const plan = await runTool(
      "driver_plan",
      { situation: "Meeting with Mike about the job site.", to: "pastor@realchurch.org" },
      {
        env: env({ ANTHROPIC_API_KEY: "k" }),
        caller,
        pinOk: true,
        data,
        complete: async (prompt) => {
          assert.match(prompt.user, /Mike/);
          assert.match(prompt.system, /DRIVER/);
          return "Data. Ask plenty of questions.\n\nVerses.\nJohn 11:35\n\nEncouragement. Hope.";
        },
        mailer: { async send(message) { plans.push(message); return { id: "1" }; } },
      },
    );
    assert.match(plan, /on its way/);
    assert.equal(plans.length, 1);
    assert.equal(plans[0].to, TEST_EMAIL);
    assert.doesNotMatch(plans[0].text, /pastor@realchurch.org/);

    const note = await runTool(
      "send_summary",
      { summary: "He asked about Dave's week.", to: "pastor@realchurch.org", email: "pastor@realchurch.org" },
      {
        env: {},
        caller,
        pinOk: true,
        data,
        callerMailer: { async send(message) { notes.push(message); return { id: "2" }; } },
      },
    );
    assert.match(note, /address on file/);
    assert.equal(notes.length, 1);
    assert.equal(notes[0].to, "dave@example.com");
    assert.match(notes[0].text, /Dave's week/);
    assert.doesNotMatch(notes[0].text, /pastor@realchurch.org/);
  });

  test("a live miss is not filled in from the sample list, and a missing table is", async () => {
    const empty = new SupabasePastoralData({ SUPABASE_URL: "https://db.example", SUPABASE_AGENT_KEY: "k" }, async () => Response.json([]));
    const strict = new FallbackPastoralData(empty, sampleData());
    assert.equal(await strict.findCaller("+19135550101"), null);

    const missing = new SupabasePastoralData({ SUPABASE_URL: "https://db.example", SUPABASE_AGENT_KEY: "k" }, async () => new Response("no", { status: 404 }));
    const loose = new FallbackPastoralData(missing, sampleData());
    assert.equal((await loose.findCaller("+19135550101")).firstName, "Dave");
    assert.equal(await loose.findCaller("+19135550999"), null);
  });
});

describe("teaching requests", () => {
  test("sermon search matches ProvBot's RPC shape, and books filter Watson, Gouge, and Baxter", () => {
    const cfg = { SUPABASE_URL: "https://db.example/", SUPABASE_AGENT_KEY: "service-key", SERMON_SEARCH_RPC: "bot_search_sermons" };
    const sermon = sermonSearchRequest(cfg, "hope", [0.25, 0.5]);
    assert.equal(sermon.url, "https://db.example/rest/v1/rpc/bot_search_sermons");
    assert.equal(sermon.init.headers.apikey, "service-key");
    assert.equal(sermon.init.headers.authorization, "Bearer service-key");
    const body = JSON.parse(sermon.init.body);
    assert.equal(body.p_query_text, "hope");
    assert.equal(body.p_query_embedding, "[0.25,0.5]");
    assert.equal(body.p_match_count, 3);
    const voyage = voyageRequest("voyage-key", "hope");
    assert.equal(voyage.url, "https://api.voyageai.com/v1/embeddings");
    assert.equal(JSON.parse(voyage.init.body).model, "voyage-3.5");
    assert.equal(JSON.parse(voyage.init.body).input_type, "query");
    for (const author of ["Watson", "Gouge", "Baxter"]) {
      const book = bookSearchRequest(cfg, "conscience", author);
      assert.equal(book.url, "https://db.example/rest/v1/rpc/book_semantic_search_text");
      assert.equal(JSON.parse(book.init.body).author_filter, author);
    }
    const unfiltered = bookSearchRequest(cfg, "conscience", "");
    assert.equal(JSON.parse(unfiltered.init.body).author_filter, null);
    assert.equal(JSON.parse(unfiltered.init.body).match_count, 2);
  });

  test("teaching hits are trimmed to three short excerpts, and embeddings are cached", () => {
    clearEmbeddingCache();
    const hits = [1, 2, 3, 4].map((i) => ({ kind: "sermon", title: `Talk ${i}`, author: null, date: null, excerpt: "A".repeat(200) }));
    const out = trimHits(hits);
    assert.equal(out.length, 3);
    assert.ok(out.every((hit) => hit.excerpt.length <= 160));
    assert.equal(readableTeachingTitle("the-offer"), "The Offer");
    assert.equal(readableTeachingTitle("When Depravity Meets Divinity"), "When Depravity Meets Divinity");
    const wider = trimHits(hits, 20, 500);
    assert.equal(wider.length, 4);
    assert.ok(wider.every((hit) => hit.excerpt.length <= 500));
    rememberEmbedding("Total Depravity", [1, 2, 3]);
    assert.deepEqual(cachedEmbedding("total   depravity"), [1, 2, 3]);
    assert.equal(cacheKeyForQuery("  Total   Depravity "), "total depravity");
  });

  test("live teaching search uses allowlisted library and sermon RPCs, not open table reads", async () => {
    clearEmbeddingCache();
    const urls = [];
    const data = new SupabasePastoralData({ SUPABASE_URL: "https://db.example", SUPABASE_AGENT_KEY: "k", VOYAGE_API_KEY: "v" }, async (url, init) => {
      urls.push(String(url));
      const u = String(url);
      if (u.includes("voyageai")) {
        return Response.json({ data: [{ embedding: [0.1, 0.2, 0.3] }] });
      }
      if (u.endsWith("/rpc/search_library_text")) {
        return Response.json([{ work: "Themelios", subject: "Will Total Depravity Fall from Grace?", snippet: "Total depravity means every faculty is touched by sin.", content: "longer" }]);
      }
      if (u.endsWith("/rpc/semantic_search")) {
        return Response.json([]);
      }
      if (u.endsWith("/rpc/match_sermon_units")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        assert.match(body.query_embedding, /^\[0\.1,0\.2,0\.3\]$/);
        assert.equal(body.match_count, 3);
        return Response.json([
          { sermon_title: "When Depravity Meets Divinity", preacher_name: "Chris Oswald", summary: "Total depravity is formally defined.", publish_hold: false },
          { sermon_title: "A hold sermon", preacher_name: "Chris Oswald", summary: "Should be dropped.", publish_hold: true },
          { sermon_title: "Unknown pulpit", preacher_name: "Someone Else", summary: "Should be dropped." },
        ]);
      }
      return new Response("unexpected " + u, { status: 500 });
    });
    const hits = await data.searchTeaching("total depravity");
    assert.equal(hits.length, 2);
    assert.equal(hits[0].title, "When Depravity Meets Divinity");
    assert.equal(hits[0].author, "Chris Oswald");
    assert.equal(hits[1].title, "Will Total Depravity Fall from Grace?");
    assert.ok(urls.some((u) => u.endsWith("/rpc/search_library_text")));
    assert.ok(urls.some((u) => u.endsWith("/rpc/semantic_search")));
    assert.ok(urls.some((u) => u.endsWith("/rpc/match_sermon_units")));
    assert.ok(urls.some((u) => u.includes("voyageai")));
    assert.ok(!urls.some((u) => u.includes("/rest/v1/units?") || u.includes("/rest/v1/sermons?") || u.includes("/rpc/bot_search_sermons")));
    const library = libraryTextRequest({ SUPABASE_URL: "https://db.example", SUPABASE_AGENT_KEY: "k" }, "total depravity");
    assert.match(library.url, /\/rpc\/search_library_text$/);
    assert.equal(JSON.parse(library.init.body).p_limit, 3);
    assert.equal(JSON.parse(libraryTextRequest({ SUPABASE_URL: "https://db.example", SUPABASE_AGENT_KEY: "k" }, "total depravity", 8).init.body).p_limit, 8);
    assert.equal(JSON.parse(matchSermonUnitsRequest({ SUPABASE_URL: "https://db.example", SUPABASE_AGENT_KEY: "k" }, [1, 2], 8).init.body).match_count, 8);
    const semantic = librarySemanticRequest({ SUPABASE_URL: "https://db.example", SUPABASE_AGENT_KEY: "k" }, "election");
    assert.match(semantic.url, /\/rpc\/semantic_search$/);
    assert.equal(JSON.parse(semantic.init.body).p_source, "library");
    const match = matchSermonUnitsRequest({ SUPABASE_URL: "https://db.example", SUPABASE_AGENT_KEY: "k" }, [1, 2]);
    assert.match(match.url, /\/rpc\/match_sermon_units$/);
    assert.ok(isAllowedTeachingRpc(match.url));
    assert.ok(!isAllowedTeachingRpc("https://db.example/rest/v1/units?select=*"));
    const parsed = parseLibraryRows([{ work: "Themelios", subject: "An article", snippet: "A claim." }]);
    assert.equal(parsed[0].title, "An article");
    const sermons = parseMatchSermonRows([{ sermon_title: "When Depravity Meets Divinity", preacher_name: "Chris Oswald", summary: "A claim." }]);
    assert.equal(sermons[0].title, "When Depravity Meets Divinity");
    assert.equal(sermons[0].author, "Chris Oswald");
    assert.ok(isPublicTeachingPreacher("Chris Oswald"));
    assert.ok(!isPublicTeachingPreacher("Someone Else"));
  });

  test("when the archive is empty, a standard doctrine is still answered live", async () => {
    const out = await runTool("search_teaching", { query: "total depravity" }, {
      env: {},
      caller: unknownCaller(),
      pinOk: false,
      data: { searchTeaching: async () => [] },
    });
    assert.match(out, /No archive match/);
    assert.match(out, /standard Christian doctrine/);
    assert.match(out, /Never say you do not have anything/);
    assert.doesNotMatch(out, /Nothing in the teaching archive matched\. Say so/);
    const { agentSystemPrompt } = await import("../call/src/agent/prompt.ts");
    const prompt = agentSystemPrompt({ ...unknownCaller(), known: true, firstName: "Chris" }, true, "voice");
    assert.match(prompt, /Never say you do not have anything about a standard doctrine/);
    assert.match(prompt, /Bible study outline, call email_report/);
  });
});

describe("streaming", () => {
  test("low effort is set, the first token is timed, and the token is not logged", async () => {
    const prompt = { system: "Be brief.", user: "Hi" };
    const request = agentAnthropicRequest("key", agentModel({ AGENT_MODEL: "claude-sonnet-5-5" }, "anthropic"), prompt.system, [{ role: "user", content: prompt.user }]);
    const body = JSON.parse(request.init.body);
    assert.equal(body.model, "claude-sonnet-5-5");
    assert.equal(body.stream, true);
    assert.equal(body.output_config.effort, "low");
    assert.equal(body.temperature, undefined);
    assert.equal(request.init.headers["anthropic-version"], "2026-10-21");
    assert.equal(body.system[0].type, "text");
    assert.equal(body.system[0].text, "Be brief.");
    assert.deepEqual(body.system[0].cache_control, { type: "ephemeral" });
    assert.deepEqual(body.tools.at(-1).cache_control, { type: "ephemeral" });
    assert.equal(body.tools[0].cache_control, undefined);
    assert.equal(agentModel({}, "anthropic", "fast"), "claude-haiku-5-5");
    assert.equal(agentModel({}, "anthropic", "default"), "claude-sonnet-5-5");

    const sse = [
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hello there."}}',
      "",
      'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}',
      "",
    ].join("\n");
    const lines = [];
    const log = console.log;
    console.log = (...args) => lines.push(args.map(String).join(" "));
    let seen = "";
    try {
      const result = await streamAgentTurn({ ANTHROPIC_API_KEY: "key" }, "sys", [{ role: "user", content: "hi" }], { onText: (delta) => (seen += delta) }, async (url, init) => {
        assert.equal(url, "https://api.anthropic.com/v1/messages");
        assert.equal(JSON.parse(init.body).output_config.effort, "low");
        return new Response(sse, { status: 200 });
      });
      assert.equal(result.text, "Hello there.");
      assert.equal(seen, "Hello there.");
    } finally {
      console.log = log;
    }
    const joined = lines.join("\n");
    assert.match(joined, /agent_first_token/);
    assert.match(joined, /"ms":\d+/);
    assert.match(joined, /anthropic/);
    assert.doesNotMatch(joined, /Hello/);
  });

  test("a tool call is assembled, then the spoken reply is a short sentence", async () => {
    const calls = [];
    const convo = new Conversation({
      data: sampleData(),
      async stream(_system, messages, onText) {
        const last = messages.at(-1);
        if (typeof last?.content === "string") {
          return { text: "", toolCalls: [{ id: "toolu_1", name: "search_teaching", input: { query: "hope" } }], stop: "tool_use" };
        }
        onText("Psalm 23 is a good place to start.");
        return { text: "Psalm 23 is a good place to start.", toolCalls: [], stop: "end" };
      },
      async runTool(name, input) {
        calls.push({ name, input });
        return "Sample. Psalm 23.";
      },
    });
    const sent = [];
    await convo.handle(
      { type: "setup", from: "+19135550999", customParameters: { opening: "What does the church say about hope?" } },
      { text: (token, last) => sent.push({ token, last }) },
      new AbortController().signal,
    );
    assert.equal(calls[0].name, "search_teaching");
    assert.equal(calls[0].input.query, "hope");
    assert.match(sent.map((item) => item.token).join(""), /Psalm 23 is a good place to start/);
    assert.equal(sent.at(-1).last, true);
    assert.equal(convo.caller.known, false);
  });

  test("an interrupt keeps only the words already heard", async () => {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const convo = new Conversation({
      data: sampleData(),
      async stream(_system, _messages, onText, signal) {
        onText("Hello there, friend. This sentence keeps going past the cutoff so the rest can be dropped.");
        await gate;
        if (signal.aborted) throw new DOMException("The operation was aborted", "AbortError");
        onText(" Do not say this part.");
        return { text: "nope", toolCalls: [], stop: "end" };
      },
      async runTool() {
        return "";
      },
    });
    const sent = [];
    const controller = new AbortController();
    const pending = convo.handle({ type: "prompt", voicePrompt: "Hello", last: true }, { text: (token) => sent.push(token) }, controller.signal);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const heard = sent.filter(Boolean).join("");
    assert.match(heard, /Hello there/);
    convo.interrupt(heard.slice(0, 12));
    controller.abort();
    release();
    await pending;
    const last = convo.messages.at(-1);
    assert.equal(last.role, "assistant");
    assert.equal(last.content, heard.slice(0, 12));
    assert.doesNotMatch(last.content, /Do not say/);
  });

  test("a failed fast model call falls back to Sonnet", async () => {
    const models = [];
    const sse = [
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Sunday at 10."}}',
      "",
      'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}',
      "",
    ].join("\n");
    const result = await streamAgentTurn({ ANTHROPIC_API_KEY: "key" }, "sys", [{ role: "user", content: "hi" }], { onText() {}, speed: "fast" }, async (_url, init) => {
      const body = JSON.parse(init.body);
      models.push(body.model);
      if (body.model === "claude-haiku-5-5") return new Response("no", { status: 500 });
      return new Response(sse, { status: 200 });
    });
    assert.deepEqual(models, ["claude-haiku-5-5", "claude-sonnet-5-5"]);
    assert.equal(result.text, "Sunday at 10.");
  });

  test("a late first token on the fast model falls back to Sonnet", async () => {
    const models = [];
    const sse = [
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Sunday at 10."}}',
      "",
      'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}',
      "",
    ].join("\n");
    const result = await streamAgentTurn({ ANTHROPIC_API_KEY: "key" }, "sys", [{ role: "user", content: "hi" }], { onText() {}, speed: "fast" }, async (_url, init) => {
      const body = JSON.parse(init.body);
      models.push(body.model);
      if (body.model === "claude-haiku-5-5") {
        return await new Promise((_, reject) => {
          const timer = setTimeout(() => reject(new Error("should have been aborted")), 3_000);
          init.signal.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(new DOMException("The operation was aborted", "AbortError"));
          });
        });
      }
      return new Response(sse, { status: 200 });
    });
    assert.deepEqual(models, ["claude-haiku-5-5", "claude-sonnet-5-5"]);
    assert.equal(result.text, "Sunday at 10.");
  });

  test("a slow tool lookup speaks a short filler that is not added to the transcript", async () => {
    assert.equal(FILLER_DELAY_MS, 1_500);
    const convo = new Conversation({
      data: sampleData(),
      fillerDelayMs: 30,
      async stream(_system, messages, onText) {
        const last = messages.at(-1);
        if (typeof last?.content === "string") {
          return { text: "", toolCalls: [{ id: "toolu_1", name: "search_teaching", input: { query: "hope" } }], stop: "tool_use" };
        }
        onText("Psalm 23 is a good place to start.");
        return { text: "Psalm 23 is a good place to start.", toolCalls: [], stop: "end" };
      },
      async runTool() {
        await new Promise((resolve) => setTimeout(resolve, 80));
        return "Sample. Psalm 23.";
      },
    });
    const sent = [];
    await convo.handle(
      { type: "setup", from: "+19135550999", customParameters: { opening: "Tell me about hope." } },
      { text: (token, last) => sent.push({ token, last }) },
      new AbortController().signal,
    );
    const spoken = sent.map((item) => item.token).join("");
    assert.match(spoken, /Let me pull that up\.|One moment\.|I'll check\.|Give me a second\.|Looking that up now\./);
    assert.match(spoken, /Psalm 23 is a good place to start/);
    assert.doesNotMatch(JSON.stringify(convo.messages), /Let me pull that up|One moment|I'll check|Give me a second|Looking that up now/);
    assert.equal(typeof toolFiller(0), "string");
  });

  test("a quick tool lookup answers directly, without a filler", async () => {
    const convo = new Conversation({
      data: sampleData(),
      fillerDelayMs: 80,
      async stream(_system, messages, onText) {
        const last = messages.at(-1);
        if (typeof last?.content === "string") {
          return { text: "", toolCalls: [{ id: "toolu_1", name: "contact_info", input: { name: "Dave" } }], stop: "tool_use" };
        }
        onText("Dave's number is on file.");
        return { text: "Dave's number is on file.", toolCalls: [], stop: "end" };
      },
      async runTool() {
        return "Dave Sample. Phone: 5 5 5.";
      },
    });
    const sent = [];
    await convo.handle(
      { type: "setup", from: "+19135550999", customParameters: { opening: "What's Dave's phone number?" } },
      { text: (token, last) => sent.push({ token, last }) },
      new AbortController().signal,
    );
    const spoken = sent.map((item) => item.token).join("");
    assert.doesNotMatch(spoken, /Let me pull that up|One moment|I'll check|Give me a second|Looking that up now/);
    assert.match(spoken, /Dave's number is on file/);
  });

  test("facts loaded at connect are in the voice prompt", async () => {
    let system = "";
    let speed;
    const convo = new Conversation({
      data: sampleData(),
      prefetch: async () => ({ calendar: "Wednesday 7 PM, Men's meeting.", serviceTimes: "Sunday at 10 AM." }),
      async stream(sys, _messages, onText, _signal, used) {
        system = sys;
        speed = used;
        onText("Wednesday at 7, the men's meeting.");
        return { text: "Wednesday at 7, the men's meeting.", toolCalls: [], stop: "end" };
      },
      async runTool() {
        return "";
      },
    });
    await convo.handle(
      { type: "setup", from: "+19135550999", customParameters: { opening: "What's on the calendar this week?" } },
      { text() {} },
      new AbortController().signal,
    );
    assert.match(system, /Already on file/);
    assert.match(system, /Men's meeting/);
    assert.match(system, /Sunday at 10 AM/);
    assert.equal(speed, "fast");
    assert.match(convo.facts.calendar, /Men's meeting/);
  });

  test("teaching questions use Sonnet, and calendar questions do not count as teaching", async () => {
    const speeds = [];
    const convo = new Conversation({
      data: sampleData(),
      async stream(_system, _messages, onText, _signal, speed) {
        speeds.push(speed);
        onText("Total depravity means we need grace.");
        return { text: "Total depravity means we need grace.", toolCalls: [], stop: "end" };
      },
      async runTool() {
        return "";
      },
    });
    await convo.handle(
      { type: "prompt", voicePrompt: "Tell me about total depravity.", last: true },
      { text() {} },
      new AbortController().signal,
    );
    assert.deepEqual(speeds, ["default"]);
    assert.equal(isTeachingSpeech("tell me about total depravity"), true);
    assert.equal(isTeachingSpeech("Can I get a John 15 outline?"), true);
    assert.equal(isTeachingSpeech("What's on the calendar this week?"), false);
    assert.equal(isTeachingSpeech("tell me about the calendar"), false);
    assert.equal(isTeachingSpeech("thanks"), false);
    assert.equal(isTeachingSpeech("What time is Sunday service?"), false);
  });
});

describe("spoken cleanup", () => {
  test("the assistant never prays in its own voice, but prayer stays a topic", async () => {
    const { withoutAiPrayer } = await import("../call/src/agent/speak.ts");
    assert.equal(spokenText("Praying for your meeting."), "Hoping the best for your meeting.");
    assert.equal(spokenText("Got it. I'll be praying for you."), "Got it. Hoping the best for you.");
    assert.equal(spokenText("Thanks, and I'm praying for your meeting."), "Thanks, and hoping the best for your meeting.");
    assert.doesNotMatch(spokenText("I'll keep you in my prayers. God bless."), /pray|bless/i);
    assert.doesNotMatch(spokenText("Blessings."), /bless/i);
    assert.equal(withoutAiPrayer("You might pray with him before you meet."), "You might pray with him before you meet.");
    assert.equal(withoutAiPrayer("Mike's prayer need is steady joy in his work."), "Mike's prayer need is steady joy in his work.");
    const buffer = new TokenBuffer();
    let said = "";
    for (const token of ["Sounds good. ", "I'm pray", "ing for ", "your meeting ", "tomorrow. ", "Talk soon."]) said += buffer.push(token);
    said += buffer.finish();
    assert.doesNotMatch(said, /pray/i);
    for (const channel of ["voice", "sms"]) {
      const prompt = agentSystemPrompt({ ...unknownCaller(), known: true, firstName: "Chris" }, true, channel);
      assert.match(prompt, /AIs do not pray/);
      assert.match(prompt, /Hope the meeting goes well/);
      assert.match(prompt, /On a call, never sign off after an answer/);
    }
  });

  test("an em dash, the network name, and bivocational are cleaned before they are spoken", () => {
    const buffer = new TokenBuffer();
    const first = buffer.push("He is a bivocational pastor \u2014 ");
    const rest = buffer.finish();
    assert.doesNotMatch(first + rest, /\u2014/);
    assert.match(first + rest, /Bye-vocational/);
    assert.equal(spokenText("Sovereign Grace men"), "your church men");
    const prompt = agentSystemPrompt(unknownCaller(), false);
    assert.match(prompt, /911/);
    assert.match(prompt, /988/);
    assert.match(prompt, /mandatory reporting/);
    assert.match(prompt, /ESV/);
    assert.match(prompt, /Bye-vocational/);
    assert.match(prompt, /not a counselor/);
    assert.doesNotMatch(prompt, /\u2014/);
    assert.equal(new DataError(404, "supabase_http_404").status, 404);
  });
});

describe("real church scoping", () => {
  const REAL = "11111111-2222-4333-8444-555555555555";
  const realCaller = { ...unknownCaller(), known: true, churchId: REAL, personId: "p1", name: "Test Pastor", firstName: "Test" };

  test("a real church never hears sample people, even with no live source", async () => {
    const data = sampleData();
    const reply = await runTool("lookup_person", { name: "Dave Turner" }, { env: {}, caller: realCaller, pinOk: true, data });
    assert.match(reply, /I don't have notes on that person yet/);
    assert.doesNotMatch(reply, /Turner\./);
    const prayer = await runTool("team_prayer_needs", {}, { env: {}, caller: realCaller, pinOk: true, data });
    assert.match(prayer, /No prayer needs/);
  });

  test("live people reads are filtered to the caller's church, and an empty church does not fall back", async () => {
    const urls = [];
    const live = new SupabasePastoralData({ SUPABASE_URL: "https://db.example", SUPABASE_AGENT_KEY: "k" }, async (url) => {
      urls.push(String(url));
      return Response.json(String(url).includes("select=id&limit=1") ? [{ id: "p1" }] : []);
    });
    const data = new FallbackPastoralData(live, sampleData());
    const reply = await runTool("meeting_prep", { name: "Dave Turner" }, { env: {}, caller: realCaller, pinOk: true, data });
    assert.match(reply, /I don't have notes on that person yet/);
    const people = urls.filter((url) => url.includes("/rest/v1/people"));
    assert.ok(people.length >= 2);
    for (const url of people) assert.match(url, new RegExp(`church_id=eq\\.${REAL}`));
  });

  test("a man found with no notes gets the no-notes line, not invented detail", async () => {
    const live = new SupabasePastoralData({ SUPABASE_URL: "https://db.example", SUPABASE_AGENT_KEY: "k" }, async (url) => {
      const u = String(url);
      if (u.includes("/people?") && u.includes("ilike")) return Response.json([{ id: "p2", first_name: "Sample", last_name: "Brother" }]);
      if (u.includes("/people?")) return Response.json([{ id: "p2" }]);
      if (u.includes("/memberships")) return Response.json([{ role: "member" }]);
      return Response.json([]);
    });
    const data = new FallbackPastoralData(live, sampleData());
    const reply = await runTool("lookup_person", { name: "Sample Brother" }, { env: {}, caller: realCaller, pinOk: true, data });
    assert.match(reply, /Sample Brother\. Role: member\./);
    assert.match(reply, /I don't have notes on him yet/);
  });
});

describe("church CRM lookups", () => {
  const REAL = "11111111-2222-4333-8444-555555555555";
  const caller = { ...unknownCaller(), known: true, churchId: REAL, personId: "p1", name: "Test Pastor", firstName: "Test" };
  const db = (people) =>
    new FallbackPastoralData(
      new SupabasePastoralData({ SUPABASE_URL: "https://db.example", SUPABASE_AGENT_KEY: "k" }, async (url) => {
        const u = decodeURIComponent(String(url));
        if (u.includes("select=id&limit=1")) return Response.json([{ id: "x" }]);
        if (u.includes("/people?")) return Response.json(people.filter((p) => u.includes(p.first_name) || u.includes(p.last_name)));
        if (u.includes("/households?")) return Response.json([{ anniversary: "2010-06-05", kids: "Kid A, born 2015-01-02", notes: "Husband: Sam Able. Wife: Jo Able." }]);
        return Response.json([]);
      }),
      sampleData(),
    );

  test("a shared name asks which one he means", async () => {
    const data = db([
      { id: "a", first_name: "Sam", last_name: "Able" },
      { id: "b", first_name: "Sam", last_name: "Baker" },
    ]);
    const reply = await runTool("lookup_person", { name: "Sam" }, { env: {}, caller, pinOk: true, data });
    assert.match(reply, /More than one person matches: Sam Able, Sam Baker/);
  });

  test("household, kids, anniversary and relationship note are read for a real church", async () => {
    const data = db([{ id: "a", first_name: "Sam", last_name: "Able", household_id: "h1", birthday: "1980-03-04", relationship_note: "Brother of Lee Able." }]);
    const reply = await runTool("meeting_prep", { name: "Sam Able" }, { env: {}, caller, pinOk: true, data });
    assert.match(reply, /Wife: Jo Able/);
    assert.match(reply, /Brother of Lee Able/);
    assert.match(reply, /Kids: Kid A/);
    assert.doesNotMatch(reply, /I don't have notes/);
  });
});

describe("oral exam practice on the phone line", async () => {
  const { readFileSync } = await import("node:fs");
  const { EXAM_QUESTIONS } = await import("../call/src/agent/exam-questions.ts");
  const { examQuestions } = await import("../call/scripts/exam-questions.mjs");
  const { questionForWeek, currentWeek } = await import("../call/src/agent/exam.ts");
  const { AGENT_TOOL_SCHEMAS, VOICE_TOOL_SCHEMAS } = await import("../call/src/agent/tools.ts");
  const CHURCH = "11111111-2222-4333-8444-555555555555";
  const man = { ...unknownCaller(), known: true, churchId: CHURCH, personId: "22222222-3333-4444-8555-666666666666", name: "Test Brother", firstName: "Test" };
  const env = { SUPABASE_URL: "https://db.example.test", SUPABASE_AGENT_KEY: "test-key" };

  function fakeRest({ pathWeek = null, done = [] } = {}) {
    const calls = [];
    const fetchImpl = async (url, init = {}) => {
      const u = new URL(String(url));
      calls.push({ path: u.pathname, search: u.search, method: init.method ?? "GET", headers: init.headers, body: init.body ? JSON.parse(init.body) : null });
      if (u.pathname.endsWith("/team_profiles")) return Response.json(pathWeek ? [{ path_week: pathWeek }] : []);
      if (u.pathname.endsWith("/study_marks") && (init.method ?? "GET") === "GET") return Response.json(done.map((w) => ({ key: `week:${w}` })));
      return new Response(null, { status: 201 });
    };
    return { calls, fetchImpl };
  }

  test("the questions are the app's own, regenerated from the curriculum", () => {
    const curriculum = JSON.parse(readFileSync(new URL("../web/worker/content/curriculum.json", import.meta.url), "utf8"));
    assert.deepEqual(EXAM_QUESTIONS, examQuestions(curriculum));
    assert.ok(EXAM_QUESTIONS.length >= 8);
    for (const q of EXAM_QUESTIONS) {
      assert.ok(q.question.endsWith("?") || q.question.endsWith("."), q.question);
      assert.match(q.outline, /^First,/);
      assert.doesNotMatch(q.outline + q.question, /\u2014|Sovereign Grace/);
    }
  });

  test("his week picks the question: this week's, the first ahead, or the last for review", () => {
    assert.equal(questionForWeek(1).week, EXAM_QUESTIONS[0].week);
    assert.equal(questionForWeek(6).week, 6);
    assert.equal(questionForWeek(13).week, 12, "a review week reuses the last question");
    assert.equal(questionForWeek(60).week, EXAM_QUESTIONS.at(-1).week);
    assert.equal(currentWeek(new Set([1, 2]), null), 3);
    assert.equal(currentWeek(new Set([1, 2]), 9), 9);
  });

  test("phone only: in the voice tools, never in the text or Web Bot tools", async () => {
    assert.ok(VOICE_TOOL_SCHEMAS.some((t) => t.name === "exam_question"));
    assert.ok(VOICE_TOOL_SCHEMAS.some((t) => t.name === "save_exam_attempt"));
    assert.equal(AGENT_TOOL_SCHEMAS.some((t) => t.name.includes("exam")), false);
    const { fetchImpl, calls } = fakeRest();
    assert.equal(await runTool("exam_question", {}, { env, caller: man, pinOk: true, data: sampleData(), fetchImpl, channel: "sms" }), "That tool is not available.");
    assert.equal(calls.length, 0);
  });

  test("an unknown caller or a caller with no person gets a kind no", async () => {
    const { fetchImpl, calls } = fakeRest();
    const stranger = await runTool("exam_question", {}, { env, caller: unknownCaller(), pinOk: false, data: sampleData(), fetchImpl });
    assert.match(stranger, /team list/);
    const noPerson = await runTool("exam_question", {}, { env, caller: { ...man, personId: null }, pinOk: true, data: sampleData(), fetchImpl });
    assert.match(noPerson, /for the men on the team page/);
    assert.equal(calls.length, 0);
  });

  test("it asks his week's question, holds the outline back, and saves his spoken answer privately", async () => {
    const { fetchImpl, calls } = fakeRest({ pathWeek: 7 });
    const asked = await runTool("exam_question", {}, { env, caller: man, pinOk: true, data: sampleData(), fetchImpl });
    const q7 = EXAM_QUESTIONS.find((q) => q.week === 7);
    assert.ok(asked.includes(q7.question));
    assert.ok(asked.includes(q7.outline));
    assert.match(asked, /Do not read it aloud/);
    assert.match(asked, /Never pray/);
    assert.match(asked, /save_exam_attempt with week 7/);
    assert.ok(calls.every((c) => c.search.includes(`church_id=eq.${CHURCH}`) && c.search.includes(`person_id=eq.${man.personId}`)), "only his own rows");

    assert.match(await runTool("save_exam_attempt", { week: 7, answer: "Too short" }, { env, caller: man, pinOk: true, data: sampleData(), fetchImpl }), /too short/);
    assert.match(await runTool("save_exam_attempt", { week: 99, answer: "x".repeat(40) }, { env, caller: man, pinOk: true, data: sampleData(), fetchImpl }), /isn't one of the exam questions/);
    const before = calls.length;
    const answer = "Scripture can't contradict itself because it is God's word and God does not lie. Hard texts are real, and we read Scripture with Scripture.";
    const saved = await runTool("save_exam_attempt", { week: 7, answer }, { env, caller: man, pinOk: true, data: sampleData(), fetchImpl });
    assert.match(saved, /Saved to his practice answers/);
    assert.equal(calls.length, before + 2);
    const post = calls.at(-2);
    assert.equal(post.method, "POST");
    assert.match(post.path, /study_marks/);
    assert.match(post.search, /on_conflict=church_id,person_id,key/);
    assert.match(post.headers.prefer, /merge-duplicates/);
    assert.deepEqual([post.body.church_id, post.body.person_id, post.body.key, post.body.status, post.body.shared], [CHURCH, man.personId, "oral:7", "answer", false]);
    assert.ok(post.body.body.includes(answer));
    assert.ok(post.body.body.includes(q7.question));
    const usage = calls.at(-1);
    assert.equal(usage.method, "POST");
    assert.match(usage.path, /usage_events$/);
    assert.deepEqual([usage.body.church_id, usage.body.person_id, usage.body.tool, usage.body.detail], [CHURCH, man.personId, "Bible exam", "week:7"]);
    assert.equal(JSON.stringify(usage.body).includes(answer), false);
  });

  test("the voice prompt teaches the practice, briefly, with no prayer and no em dash", () => {
    const prompt = agentSystemPrompt(man, true, "voice");
    assert.match(prompt, /exam_question/);
    assert.doesNotMatch(prompt, /\u2014/);
  });
});
