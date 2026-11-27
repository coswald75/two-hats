// Build your own: the call worker's script writer and the dashboard's voicing helpers. No network: a
// stand-in plays Anthropic. Every name is fake.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { capWords, cleanScript, handlePodcastScript, PODCAST_SCRIPT_SYSTEM } from "../call/src/agent/podcast-script.ts";
import { fitVoiceChars, pieces, voiceFailureReason, voiceText } from "../web/worker/byo-text.ts";

const CHURCH = "11111111-2222-4333-8444-555555555555";
const TOKEN = "script-test-token";
const env = { ANNOUNCE_TOKEN: TOKEN, ANTHROPIC_API_KEY: "test-key" };
const req = (body, token = TOKEN) =>
  new Request("https://call.example/podcast-script", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });

describe("/podcast-script", () => {
  test("refuses without the dashboard's token", async () => {
    const r = await handlePodcastScript(req({ church_id: CHURCH, prompt: "x" }, "wrong"), env, { fetchImpl: () => assert.fail("no model call") });
    assert.equal(r.status, 403);
  });

  test("refuses an empty or over-long prompt before calling the model", async () => {
    const never = () => assert.fail("no model call");
    assert.equal((await handlePodcastScript(req({ church_id: CHURCH, prompt: "  " }), env, { fetchImpl: never })).status, 400);
    assert.equal((await handlePodcastScript(req({ church_id: CHURCH, prompt: "a".repeat(2_001) }), env, { fetchImpl: never })).status, 400);
    assert.equal((await handlePodcastScript(req({ church_id: "nope", prompt: "hi" }), env, { fetchImpl: never })).status, 400);
  });

  test("asks Sonnet 5.5 with the house rules and cleans what comes back", async () => {
    let sent;
    const fetchImpl = async (url, init) => {
      sent = { url, body: JSON.parse(init.body), headers: init.headers };
      return Response.json({ content: [{ type: "text", text: "# Title\n\n**Narrator:** Good morning, men \u2014 grab coffee.\n\nI'll be praying for you. God bless you." }] });
    };
    const r = await handlePodcastScript(req({ church_id: CHURCH, church_name: "Grace Fellowship (sample)", prompt: "Rest for tired men" }), env, { fetchImpl });
    assert.equal(r.status, 200);
    const data = await r.json();
    assert.equal(sent.url, "https://api.anthropic.com/v1/messages");
    assert.equal(sent.body.model, "claude-sonnet-5-5");
    assert.equal(sent.body.system, PODCAST_SCRIPT_SYSTEM);
    assert.match(sent.body.messages[0].content, /Rest for tired men/);
    assert.equal(data.model, "claude-sonnet-5-5");
    assert.ok(!data.script.includes("\u2014"));
    assert.ok(!/#|\*\*|Narrator:/.test(data.script));
    assert.ok(!/praying for you|God bless/i.test(data.script));
  });

  test("the system prompt carries the rules", () => {
    for (const rule of [/ESV/, /em dashes/, /Sovereign Grace/, /never pray or bless in your own voice/, /bivocational/, /3,000 words/]) assert.match(PODCAST_SCRIPT_SYSTEM, rule);
  });

  test("a script over the cap is cut at a sentence end", () => {
    const long = Array.from({ length: 800 }, (_, i) => `Sentence ${i} has five words.`).join(" ");
    const cut = capWords(long, 3_000);
    assert.ok(cut.split(/\s+/).length <= 3_000);
    assert.ok(cut.endsWith("."));
    assert.equal(cleanScript("Sovereign Grace men, hello.").startsWith("your church"), true);
  });
});

describe("voicing helpers", () => {
  test("pieces stay under the size and keep every word in order", () => {
    const text = Array.from({ length: 40 }, (_, i) => `Paragraph ${i}. ${"Word ".repeat(120).trim()}.`).join("\n\n");
    const parts = pieces(text, 1_000);
    assert.ok(parts.length > 1);
    for (const p of parts) assert.ok(p.length <= 1_000);
    assert.equal(parts.join(" ").replace(/\s+/g, " "), text.replace(/\s+/g, " "));
  });

  test("dashes are smoothed for the voice", () => {
    assert.equal(voiceText("Rest \u2014 then work.\r\n\r\n\r\nGo."), "Rest, then work.\n\nGo.");
  });

  test("a voice failure log keeps the reason code and not the key", () => {
    const body = JSON.stringify({
      detail: { status: "api_key_id_used_as_api_key", message: "You sent sk_live_abcdefghij123456, which is a key id." },
    });
    assert.equal(voiceFailureReason(body), "api_key_id_used_as_api_key");
    assert.equal(voiceFailureReason(body)?.includes("sk_live"), false);
    assert.equal(voiceFailureReason("not json"), undefined);
  });

  test("a demo script is cut to the voicing cap at a sentence end", () => {
    const long = "Rest is a gift. ".repeat(20);
    const fit = fitVoiceChars(long, 80);
    assert.ok(fit.length <= 80);
    assert.ok(fit.endsWith("."));
    assert.equal(fitVoiceChars("Short line.", 40), "Short line.");
  });
});
