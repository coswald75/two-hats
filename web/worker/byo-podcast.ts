// "Build your own" on the leader's Podcast Planning page. The pastor types free-form instructions;
// the call worker (which holds the model key) has Sonnet write a spoken script; he edits it here; then
// Brian voices his words and the server joins them with selected recordings into one private draft.
// "Send to the team" is a separate, explicit step that puts that file on the private feed. Drafts
// expire after 30 days until they are sent. His prompt and script are never logged.
import { cleanOnce, episodeScript, publicAudioUrl, spokenFromScript, describeVoiceNote, type VoiceNoteInput } from "../src/builder-plan";
import { ownerTestFeedAllowed, type AudioItem } from "./audio";
import { chicagoDay } from "./home";
import { elevenLabsCreds } from "./elevenlabs";
import { joinMp3, loadSegment, stripId3, type PodcastEnv } from "./podcast";
import { memberChurches, TeamRefusal, type Viewer } from "./team";
import { DEMO_VOICE_CHARS_MAX } from "./demo-open";
import { isOpenDemo } from "@two-hats/shared/identity";
import { fitVoiceChars, pieces, voiceFailureNote, voiceText } from "./byo-text";

export const BYO_PROMPT_MAX = 2_000;
export const BYO_WORDS_MAX = 3_000;
export const BYO_CHARS_MAX = 22_000;
/** Per church, per Chicago day. */
export const BYO_SCRIPTS_PER_DAY = 20;
export const BYO_VOICINGS_PER_DAY = 6;
const KEEP_SECONDS = 30 * 24 * 3600;
const CHUNK = 1024 * 1024;
const BYTES_PER_SECOND = 16_000; // 128 kbps
const MODEL = "eleven_multilingual_v2";
const ID = /^byo-[0-9a-f]{12}$/;

export interface ByoEnv extends PodcastEnv {
  /** Preview only: send script requests to this call-worker URL instead of the service binding. */
  PODCAST_SCRIPT_URL?: string;
  /** Tests only: a token for that stand-in. Live, the shared ANNOUNCE_TOKEN is used. */
  PODCAST_SCRIPT_TOKEN?: string;
}

/** An open demo visitor's drafts: kept under his own key, shorter, and gone in a day. */
export interface ByoScope { visitor: string; maxChars: number; keepSeconds: number }

const draftsOf = (churchId: string, scope?: ByoScope) => (scope ? `${churchId}~${scope.visitor}` : churchId);

interface StoredPiece { title: string; audience: string; targets: string }
interface ByoMeta {
  id: string;
  v: string;
  title: string;
  seconds: number;
  size: number;
  chunks: number;
  words: number;
  made_at: string;
  for_label?: string | null;
  targets_label?: string | null;
  pieces?: StoredPiece[];
  feed_title?: string | null;
  sent_at?: string | null;
  test_sent_at?: string | null;
}

const metaKey = (churchId: string, id: string) => `byo:${churchId}:${id}`;
const countKey = (churchId: string, kind: "script" | "voice", day: string) => `byo-count:${churchId}:${kind}:${day}`;

function requireByoLeader(env: ByoEnv, viewer: Viewer) {
  if (viewer.kind !== "leader") throw new TeamRefusal(403, "Only the pastor can do that.");
  if (!memberChurches(env).includes(viewer.r.church_id)) throw new TeamRefusal(503, "Podcast Planning isn't set up for this church yet.");
  if (!env.AUDIO_KV) throw new TeamRefusal(503, "Audio storage isn't set up.");
  return viewer;
}

export const wordCount = (text: string) => (text.trim() ? text.trim().split(/\s+/).length : 0);

/** Counts one use against today's cap, or refuses once the cap is reached. */
async function spend(env: ByoEnv, churchId: string, kind: "script" | "voice") {
  const cap = kind === "script" ? BYO_SCRIPTS_PER_DAY : BYO_VOICINGS_PER_DAY;
  const key = countKey(churchId, kind, chicagoDay());
  const used = Number((await env.AUDIO_KV!.get(key)) ?? "0") || 0;
  if (used >= cap) throw new TeamRefusal(429, kind === "script" ? `That's today's limit of ${cap} scripts. Try again tomorrow.` : `That's today's limit of ${cap} voiced drafts. Try again tomorrow.`);
  await env.AUDIO_KV!.put(key, String(used + 1), { expirationTtl: 2 * 24 * 3600 });
}

async function usage(env: ByoEnv, churchId: string) {
  const day = chicagoDay();
  const [s, v] = await Promise.all([env.AUDIO_KV!.get(countKey(churchId, "script", day)), env.AUDIO_KV!.get(countKey(churchId, "voice", day))]);
  return { scripts_left: Math.max(0, BYO_SCRIPTS_PER_DAY - (Number(s ?? "0") || 0)), voicings_left: Math.max(0, BYO_VOICINGS_PER_DAY - (Number(v ?? "0") || 0)) };
}

/** What the screen needs: limits, whether voicing is connected, and his recent voiced drafts. */
export async function byoView(env: ByoEnv, viewer: Viewer, scope?: ByoScope) {
  const v = requireByoLeader(env, viewer);
  const church = v.r.church_id;
  const listed = await env.AUDIO_KV!.list({ prefix: `byo:${draftsOf(church, scope)}:`, limit: 50 });
  const metas = (await Promise.all(listed.keys.map((k) => env.AUDIO_KV!.get<ByoMeta>(k.name, "json")))).filter((m): m is ByoMeta => !!m);
  metas.sort((a, b) => b.made_at.localeCompare(a.made_at));
  return {
    voicing_ready: !!(await elevenLabsCreds(env, church)),
    limits: { prompt_chars: BYO_PROMPT_MAX, script_words: BYO_WORDS_MAX, scripts_per_day: BYO_SCRIPTS_PER_DAY, voicings_per_day: BYO_VOICINGS_PER_DAY },
    ...(await usage(env, church)),
    drafts: metas.slice(0, 10).map(({ id, title, seconds, words, made_at, for_label, targets_label, pieces, feed_title, sent_at, test_sent_at }) => ({
      id,
      title,
      seconds,
      words,
      made_at,
      ...(for_label ? { for_label } : {}),
      ...(targets_label ? { targets_label } : {}),
      ...(pieces?.length ? { pieces } : {}),
      ...(feed_title ? { feed_title } : {}),
      ...(sent_at ? { sent_at } : {}),
      ...(test_sent_at ? { test_sent_at } : {}),
    })),
  };
}

/** The same character cap the podcast page shows for a demo visit. Real churches have no cap here. */
export function demoVoiceCharCap(viewer: Viewer): number | undefined {
  return viewer.kind === "leader" && isOpenDemo(viewer.props) ? DEMO_VOICE_CHARS_MAX : undefined;
}

/** Asks the call worker (which holds the Anthropic key) for a script. */
export async function byoScript(env: ByoEnv, viewer: Viewer, rawPrompt: string) {
  const v = requireByoLeader(env, viewer);
  const prompt = rawPrompt.trim();
  if (!prompt) throw new TeamRefusal(400, "Tell it what the episode should be about.");
  if (prompt.length > BYO_PROMPT_MAX) throw new TeamRefusal(400, `Keep the instructions under ${BYO_PROMPT_MAX.toLocaleString("en-US")} characters.`);
  const maxChars = demoVoiceCharCap(v);
  const limitNote = maxChars ? `\n\nKeep the spoken script under ${maxChars} characters.` : "";
  const aimed = `${prompt.slice(0, BYO_PROMPT_MAX - limitNote.length)}${limitNote}`.trim();
  const token = (env.PODCAST_SCRIPT_TOKEN || env.ANNOUNCE_TOKEN)?.trim();
  const direct = env.PODCAST_SCRIPT_URL?.trim();
  if (!token || (!env.CALL_WORKER && !direct && !env.CALL_WORKER_URL?.trim())) throw new TeamRefusal(503, "Script writing isn't connected yet.");
  await spend(env, v.r.church_id, "script");
  const url = direct || `${(env.CALL_WORKER_URL?.trim() || "https://two-hats-call.internal").replace(/\/+$/, "")}/podcast-script`;
  const init: RequestInit = {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ church_id: v.r.church_id, church_name: v.r.church_name, prompt: aimed }),
    signal: AbortSignal.timeout(170_000),
  };
  let response: Response;
  try {
    response = await (env.CALL_WORKER && !direct ? env.CALL_WORKER.fetch(url, init) : fetch(url, init));
  } catch {
    throw new TeamRefusal(502, "Couldn't reach the script writer just now. Try again.");
  }
  const data = (await response.json().catch(() => null)) as { script?: string; model?: string; error?: string } | null;
  if (!response.ok || typeof data?.script !== "string") throw new TeamRefusal(502, "The script writer couldn't finish that one. Try again, or shorten the instructions.");
  const script = maxChars ? fitVoiceChars(data.script, maxChars) : data.script;
  return { script, words: wordCount(script), model: data.model ?? null };
}

const MAX_PIECE = 40 * 1024 * 1024;
const MAX_TOTAL = 80 * 1024 * 1024;

export interface VoiceRundownPiece {
  title?: string;
  source?: string;
  audio?: string | null;
  segment_id?: string | null;
  blurb?: string;
  detail?: string;
  key?: string;
}

export interface VoiceRundown {
  intro?: string;
  script?: string;
  another?: string;
  outro?: string;
  include_script?: boolean;
  pieces?: VoiceRundownPiece[];
}

async function voicePiece(creds: { apiKey: string; voiceId: string; base: string }, text: string, previous: string, next: string): Promise<Uint8Array> {
  const response = await fetch(`${creds.base}/v1/text-to-speech/${encodeURIComponent(creds.voiceId)}?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "xi-api-key": creds.apiKey, "content-type": "application/json", accept: "audio/mpeg" },
    body: JSON.stringify({ text, model_id: MODEL, ...(previous ? { previous_text: previous.slice(-500) } : {}), ...(next ? { next_text: next.slice(0, 500) } : {}) }),
  });
  // Status and the service's own reason. Not the pastor's words, and not the key.
  if (!response.ok) {
    const note = voiceFailureNote(response.status, await response.text().catch(() => ""));
    console.error("elevenlabs voice failed", note);
    throw new TeamRefusal(502, `The voice service said no (${note}). Nothing was saved.`);
  }
  return stripId3(new Uint8Array(await response.arrayBuffer()));
}

async function loadRemote(url: string): Promise<Uint8Array> {
  const safe = publicAudioUrl(url);
  if (!safe) throw new TeamRefusal(400, "That recording isn't from a source we can include.");
  const response = await fetch(safe);
  if (!response.ok) throw new TeamRefusal(502, "Couldn't fetch a recording. Nothing was saved.");
  const length = Number(response.headers.get("content-length") ?? "0");
  if (length > MAX_PIECE) throw new TeamRefusal(400, "One of the recordings is too long to join into this episode.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > MAX_PIECE) throw new TeamRefusal(400, "One of the recordings is too long to join into this episode.");
  return stripId3(bytes);
}

const stampTitle = (at: Date) => `Build your own, ${at.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" })}`;

async function voiceSpoken(creds: { apiKey: string; voiceId: string; base: string }, texts: string[]): Promise<Uint8Array[]> {
  const out: Uint8Array[] = [];
  for (let i = 0; i < texts.length; i++) {
    const parts = pieces(texts[i]!);
    const audio: Uint8Array[] = [];
    for (let p = 0; p < parts.length; p++) {
      const prev = (p > 0 ? parts[p - 1] : texts[i - 1]) ?? "";
      const next = (p + 1 < parts.length ? parts[p + 1] : texts[i + 1]) ?? "";
      audio.push(await voicePiece(creds, parts[p]!, prev, next));
    }
    out.push(joinMp3(audio));
  }
  return out;
}

/** Voices his words (and any text-only excerpts), joins selected recordings in show order, and saves a private draft. */
export async function byoVoice(env: ByoEnv, viewer: Viewer, rawScript: string, scope?: ByoScope, note?: VoiceNoteInput, rundown?: VoiceRundown) {
  const v = requireByoLeader(env, viewer);
  const roster = v.r.men.map((man) => ({ id: man.person_id, name: `${man.first_name} ${man.last_name}`.trim() }));
  const noted = describeVoiceNote(note, roster);
  if (noted && !noted.ok) throw new TeamRefusal(400, noted.error);
  const lines = rundown
    ? episodeScript({
        intro: rundown.intro,
        script: rundown.script,
        includeScript: rundown.include_script !== false,
        another: rundown.another,
        outro: rundown.outro,
        pieces: (rundown.pieces ?? []).map((piece) => ({ ...piece, title: piece.title || "A piece" })),
      })
    : [];
  const text = lines.length ? spokenFromScript(lines) : voiceText(rawScript);
  if (!text) throw new TeamRefusal(400, "There's no script to voice yet.");
  const words = wordCount(text);
  if (words > BYO_WORDS_MAX || text.length > BYO_CHARS_MAX) throw new TeamRefusal(400, `Keep the script under ${BYO_WORDS_MAX.toLocaleString("en-US")} words (it's ${words.toLocaleString("en-US")}).`);
  if (scope && text.length > scope.maxChars) throw new TeamRefusal(400, `In the demo, keep the script under ${scope.maxChars.toLocaleString("en-US")} characters (about ${Math.round(scope.maxChars / 6)} words). It's ${text.length.toLocaleString("en-US")}.`);
  const keep = scope?.keepSeconds ?? KEEP_SECONDS;
  const creds = await elevenLabsCreds(env, v.r.church_id);
  if (!creds) throw new TeamRefusal(503, scope ? "Voicing is resting right now in the demo; try again later or read the script." : "Voicing isn't connected yet: add an ElevenLabs key on Connectors.");
  // The open demo is counted per visitor and for the whole demo before it gets here (DEMO_CAPS).
  if (!scope) await spend(env, v.r.church_id, "voice");

  const parts: Uint8Array[] = [];
  if (lines.length) {
    const spokenQueue: { index: number; text: string }[] = [];
    for (const line of lines) {
      if (line.kind === "recording") parts.push(new Uint8Array()); // placeholder
      else {
        spokenQueue.push({ index: parts.length, text: line.text });
        parts.push(new Uint8Array());
      }
    }
    const voiced = await voiceSpoken(creds, spokenQueue.map((s) => s.text));
    let at = 0;
    for (const slot of spokenQueue) parts[slot.index] = voiced[at++]!;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      if (line.kind !== "recording") continue;
      parts[i] = line.segment_id ? await loadSegment(env, line.segment_id) : await loadRemote(line.audio ?? "");
    }
  } else {
    const chunks = pieces(text);
    for (let i = 0; i < chunks.length; i++) parts.push(await voicePiece(creds, chunks[i]!, chunks[i - 1] ?? "", chunks[i + 1] ?? ""));
  }
  const whole = joinMp3(parts);
  if (whole.length > MAX_TOTAL) throw new TeamRefusal(400, "That episode is too long to join into one file. Take out a long recording and try again.");

  const id = `byo-${[...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  const ver = crypto.randomUUID().slice(0, 8);
  const chunks = Math.ceil(whole.length / CHUNK);
  for (let i = 0; i < chunks; i++) await env.AUDIO_KV!.put(`a:${id}:${ver}:${i}`, whole.subarray(i * CHUNK, (i + 1) * CHUNK), { expirationTtl: keep });
  const now = new Date();
  const stamped = stampTitle(now);
  const once = cleanOnce(note?.targets?.once);
  const title = once || (noted?.ok ? `For ${noted.forLabel}: ${stamped}`.slice(0, 180) : stamped);
  const meta: ByoMeta = {
    id,
    v: ver,
    title,
    seconds: Math.max(1, Math.round(whole.length / BYTES_PER_SECOND)),
    size: whole.length,
    chunks,
    words,
    made_at: now.toISOString(),
    ...(noted?.ok ? { for_label: noted.forLabel, targets_label: noted.targetsLabel, pieces: noted.pieces } : {}),
    ...(once ? { feed_title: once } : { feed_title: title }),
  };
  await env.AUDIO_KV!.put(metaKey(draftsOf(v.r.church_id, scope), id), JSON.stringify(meta), { expirationTtl: keep });
  return { draft: { id, title: meta.title, seconds: meta.seconds, words, made_at: meta.made_at, for_label: meta.for_label ?? null, targets_label: meta.targets_label ?? null, pieces: meta.pieces ?? [], feed_title: meta.feed_title ?? null, sent_at: null, test_sent_at: null } };
}

export const pubKey = (churchId: string, id: string) => `pub:${churchId}:${id}`;
export const pubPrefix = (churchId: string) => `pub:${churchId}:`;
export const testPubKey = (churchId: string, id: string) => `testpub:${churchId}:${id}`;

/** Puts a finished private draft on the team's private feed. Open demo visits stay off the feed. */
export async function byoSend(env: ByoEnv, viewer: Viewer, id: string, scope?: ByoScope) {
  const v = requireByoLeader(env, viewer);
  if (scope) throw new TeamRefusal(403, "In the demo, episodes stay on this page and are not added to the feed.");
  if (!ID.test(id)) throw new TeamRefusal(404, "That draft wasn't found.");
  const church = v.r.church_id;
  const meta = await env.AUDIO_KV!.get<ByoMeta>(metaKey(church, id), "json");
  if (!meta) throw new TeamRefusal(404, "That draft wasn't found.");
  // Keep the file on the feed; clear the 30-day draft expiry.
  for (let i = 0; i < meta.chunks; i++) {
    const buf = await env.AUDIO_KV!.get(`a:${id}:${meta.v}:${i}`, "arrayBuffer");
    if (!buf) throw new TeamRefusal(409, "The audio for that draft is missing. Voice it again, then send.");
    await env.AUDIO_KV!.put(`a:${id}:${meta.v}:${i}`, buf);
  }
  const sentAt = meta.sent_at ?? new Date().toISOString();
  const published: ByoMeta = { ...meta, sent_at: sentAt };
  await env.AUDIO_KV!.put(pubKey(church, id), JSON.stringify(published));
  await env.AUDIO_KV!.put(metaKey(church, id), JSON.stringify(published));
  return { sent: { id, title: meta.feed_title || meta.title, seconds: meta.seconds, at: sentAt } };
}

/** Puts a finished private draft on the pastor's private test feed. Leaves the team feed alone. Owner only. */
export async function byoSendTest(env: ByoEnv, viewer: Viewer, id: string, scope?: ByoScope) {
  const v = requireByoLeader(env, viewer);
  if (scope) throw new TeamRefusal(403, "In the demo, episodes stay on this page and are not added to the feed.");
  if (!(await ownerTestFeedAllowed(env, v))) throw new TeamRefusal(403, "Only you can send to your test feed.");
  if (!ID.test(id)) throw new TeamRefusal(404, "That draft wasn't found.");
  const church = v.r.church_id;
  const meta = await env.AUDIO_KV!.get<ByoMeta>(metaKey(church, id), "json");
  if (!meta) throw new TeamRefusal(404, "That draft wasn't found.");
  for (let i = 0; i < meta.chunks; i++) {
    const buf = await env.AUDIO_KV!.get(`a:${id}:${meta.v}:${i}`, "arrayBuffer");
    if (!buf) throw new TeamRefusal(409, "The audio for that draft is missing. Voice it again, then send.");
    await env.AUDIO_KV!.put(`a:${id}:${meta.v}:${i}`, buf);
  }
  const testSentAt = meta.test_sent_at ?? new Date().toISOString();
  const published: ByoMeta = { ...meta, test_sent_at: testSentAt };
  await env.AUDIO_KV!.put(testPubKey(church, id), JSON.stringify(published));
  await env.AUDIO_KV!.put(metaKey(church, id), JSON.stringify(published));
  return { sent: { id, title: meta.feed_title || meta.title, seconds: meta.seconds, at: testSentAt } };
}

export async function byoAudio(env: ByoEnv, viewer: Viewer, id: string, scope?: ByoScope): Promise<AudioItem | null> {
  const v = requireByoLeader(env, viewer);
  if (!ID.test(id)) return null;
  const meta = await env.AUDIO_KV!.get<ByoMeta>(metaKey(draftsOf(v.r.church_id, scope), id), "json");
  return meta ? { id: meta.id, kind: "byo", title: meta.title, seconds: meta.seconds, size: meta.size, chunks: meta.chunks, v: meta.v } : null;
}
