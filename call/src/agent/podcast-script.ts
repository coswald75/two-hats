// "Build your own" podcast scripts for the leader's Podcast Planning page. The dashboard worker sends
// the pastor's free-form instructions here (it holds no model key of its own); Sonnet writes a spoken
// script he can edit before anything is voiced. Only the dashboard worker holds the token. The prompt
// and the script are never logged: event names and lengths only.
import type { Env } from "../env.ts";
import { DEFAULT_ANTHROPIC_MODEL } from "../driver.ts";
import { sanitizePlan } from "../mail.ts";
import { logEvent } from "./log.ts";
import { textOf } from "./sms.ts";

const ANTHROPIC_VERSION = "2026-10-21";
/** A long script takes a while; the phone line's 25-second cap would cut it off. */
const SCRIPT_TIMEOUT_MS = 150_000;

const MAX_BODY = 16 * 1024;
export const PROMPT_MAX = 2_000;
export const SCRIPT_WORDS_MAX = 3_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const PODCAST_SCRIPT_SYSTEM = [
  "You write podcast scripts for Two Hats, a private audio show for bivocational pastors and church leaders: men who hold a full-time job and also shepherd a church. They listen while driving, so everything you write is spoken audio for one narrator.",
  "Write only the words the narrator will say, as plain paragraphs. No headings, no markdown, no bullet lists, no stage directions, no sound cues, no speaker labels, no bracketed notes, no title line.",
  "Write for the ear: short sentences, plain words, natural transitions, and signposts the listener can follow without seeing a page. Say numbers and Scripture references the way a person would read them aloud.",
  "Quote Scripture only from the ESV, word for word, and name the reference. If you aren't sure of the exact ESV wording, give the reference and paraphrase it plainly, saying that you are paraphrasing.",
  "Hold to historic, confessional, Reformed evangelical theology. Be warm, direct, and pastoral, and respect the listener's time and his double load of work and ministry.",
  "Never use em dashes or en dashes. Use commas, periods, or parentheses instead.",
  "Never name a church network, denomination, or association, including Sovereign Grace.",
  "You are not the pastor and you never pray or bless in your own voice. Do not write a prayer, do not say you are praying, and do not end with a blessing. You may encourage the listener to pray, or quote a prayer from Scripture with its reference.",
  "Do not invent people, church members, events, or private details. Use only names and facts the pastor gives you.",
  `Aim for the length the pastor asks for. If he doesn't say, write about 5 minutes of audio (roughly 700 words). Never go past ${SCRIPT_WORDS_MAX.toLocaleString("en-US")} words.`,
  "If the instructions ask for something that isn't a podcast script, or for something harmful, write a short script that gently explains what this tool is for instead.",
].join("\n\n");

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}

async function sameSecret(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(a)), crypto.subtle.digest("SHA-256", enc.encode(b))]);
  const left = new Uint8Array(x);
  const right = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left[i]! ^ right[i]!;
  return diff === 0;
}

export const wordCount = (text: string) => (text.trim() ? text.trim().split(/\s+/).length : 0);

/** Cuts a script to the word cap at the last sentence end, so it never stops mid-thought. */
export function capWords(text: string, max = SCRIPT_WORDS_MAX): string {
  const words = text.trim().split(/\s+/);
  if (words.length <= max) return text.trim();
  const cut = words.slice(0, max).join(" ");
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "), cut.lastIndexOf("! "));
  return end > cut.length / 2 ? cut.slice(0, end + 1) : cut;
}

/** What the narrator reads: markdown and labels stripped, dashes, network names and AI prayers cleaned. */
export function cleanScript(text: string): string {
  const plain = text
    .replace(/\r\n/g, "\n")
    .replace(/^\s{0,3}#{1,6}\s*/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/(^|\s)\*([^*\n]+)\*(?=\s|$|[.,!?])/g, "$1$2")
    .replace(/^\s*[-*\u2022]\s+/gm, "")
    .replace(/^\s*\[[^\]\n]{1,80}\]\s*$/gm, "")
    .replace(/^\s*(?:narrator|host|speaker)\s*:\s*/gim, "")
    .replace(/\n{3,}/g, "\n\n");
  return capWords(sanitizePlan(plain));
}

export interface PodcastScriptDeps {
  fetchImpl?: typeof fetch;
}

export async function handlePodcastScript(request: Request, env: Env, deps: PodcastScriptDeps = {}): Promise<Response> {
  const token = env.ANNOUNCE_TOKEN?.trim();
  if (!token) return json({ error: "not_configured" }, 503);
  const auth = request.headers.get("authorization") ?? "";
  const given = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!given || !(await sameSecret(given, token))) {
    logEvent("podcast_script_rejected");
    return json({ error: "forbidden" }, 403);
  }
  if (request.method !== "POST") return json({ error: "method" }, 405);
  if (Number(request.headers.get("content-length") ?? "0") > MAX_BODY) return json({ error: "too_large" }, 413);
  let input: { church_id?: unknown; prompt?: unknown; church_name?: unknown };
  try {
    input = (await request.json()) as typeof input;
  } catch {
    return json({ error: "bad_json" }, 400);
  }
  const churchId = typeof input.church_id === "string" ? input.church_id : "";
  const prompt = typeof input.prompt === "string" ? input.prompt.trim() : "";
  if (!UUID.test(churchId)) return json({ error: "bad_church" }, 400);
  if (!prompt) return json({ error: "no_prompt" }, 400);
  if (prompt.length > PROMPT_MAX) return json({ error: "prompt_too_long" }, 400);
  const churchName = typeof input.church_name === "string" ? input.church_name.trim().slice(0, 120) : "";
  const fetchImpl = deps.fetchImpl ?? ((i: RequestInfo | URL, init?: RequestInit) => fetch(i, init));
  const ask = `${churchName ? `The pastor's church: ${churchName}.\n\n` : ""}The pastor's instructions for this episode:\n\n${prompt}`;
  try {
    const key = env.ANTHROPIC_API_KEY ?? "";
    if (!key) return json({ error: "not_configured" }, 503);
    const model = env.ANTHROPIC_MODEL?.trim() || DEFAULT_ANTHROPIC_MODEL;
    const response = await fetchImpl("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION, "content-type": "application/json" },
      // Sonnet 5.5 on medium effort: a careful long-form script. No sampling parameters (the model rejects them).
      body: JSON.stringify({ model, output_config: { effort: "medium" }, max_tokens: 6_000, system: PODCAST_SCRIPT_SYSTEM, messages: [{ role: "user", content: ask }] }),
      signal: AbortSignal.timeout(SCRIPT_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`anthropic_http_${response.status}`);
    const result = (await response.json()) as { content?: Array<Record<string, unknown>> };
    const script = cleanScript(textOf(result.content));
    if (!script) return json({ error: "empty" }, 502);
    logEvent("podcast_script_written", { words: wordCount(script) });
    return json({ script, model });
  } catch (error) {
    logEvent("podcast_script_failed", { reason: error instanceof Error ? error.message.slice(0, 40) : "unknown" });
    return json({ error: "failed" }, 502);
  }
}
