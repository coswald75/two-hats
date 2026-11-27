// "Build your own" on the leader's Podcast Planning page. The pastor types free-form instructions;
// the call worker (which holds the model key) has Sonnet write a spoken script; he edits it here; then
// Brian voices it through the same ElevenLabs connection as Ship it. The audio is saved privately in
// AUDIO_KV (1 MiB chunks) for him to play back. It is NOT added to the team's feed or podcast_ships:
// nothing here publishes. Drafts expire after 30 days. His prompt and script are never logged or stored
// beyond the voiced audio itself.
import { describeVoiceNote, type VoiceNoteInput } from "../src/builder-plan";
import type { AudioItem } from "./audio";
import { chicagoDay } from "./home";
import { elevenLabsCreds } from "./elevenlabs";
import { stripId3, type PodcastEnv } from "./podcast";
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
    drafts: metas.slice(0, 10).map(({ id, title, seconds, words, made_at, for_label, targets_label, pieces }) => ({
      id,
      title,
      seconds,
      words,
      made_at,
      ...(for_label ? { for_label } : {}),
      ...(targets_label ? { targets_label } : {}),
      ...(pieces?.length ? { pieces } : {}),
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

const stampTitle = (at: Date) => `Build your own, ${at.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago" })}`;

/** Voices his edited script with Brian and saves it as a private draft. Never touches the feed. */
export async function byoVoice(env: ByoEnv, viewer: Viewer, rawScript: string, scope?: ByoScope, note?: VoiceNoteInput) {
  const v = requireByoLeader(env, viewer);
  const roster = v.r.men.map((man) => ({ id: man.person_id, name: `${man.first_name} ${man.last_name}`.trim() }));
  const noted = describeVoiceNote(note, roster);
  if (noted && !noted.ok) throw new TeamRefusal(400, noted.error);
  const text = voiceText(rawScript);
  if (!text) throw new TeamRefusal(400, "There's no script to voice yet.");
  const words = wordCount(text);
  if (words > BYO_WORDS_MAX || text.length > BYO_CHARS_MAX) throw new TeamRefusal(400, `Keep the script under ${BYO_WORDS_MAX.toLocaleString("en-US")} words (it's ${words.toLocaleString("en-US")}).`);
  if (scope && text.length > scope.maxChars) throw new TeamRefusal(400, `In the demo, keep the script under ${scope.maxChars.toLocaleString("en-US")} characters (about ${Math.round(scope.maxChars / 6)} words). It's ${text.length.toLocaleString("en-US")}.`);
  const keep = scope?.keepSeconds ?? KEEP_SECONDS;
  const creds = await elevenLabsCreds(env, v.r.church_id);
  if (!creds) throw new TeamRefusal(503, scope ? "Voicing is resting right now in the demo; try again later or read the script." : "Voicing isn't connected yet: add an ElevenLabs key on Connectors.");
  // The open demo is counted per visitor and for the whole demo before it gets here (DEMO_CAPS).
  if (!scope) await spend(env, v.r.church_id, "voice");
  const parts = pieces(text);
  const audio: Uint8Array[] = [];
  // In order, one at a time, so each piece hears the words around it and the voice stays even.
  for (let i = 0; i < parts.length; i++) audio.push(await voicePiece(creds, parts[i]!, parts[i - 1] ?? "", parts[i + 1] ?? ""));
  const size = audio.reduce((n, p) => n + p.length, 0);
  const whole = new Uint8Array(size);
  let at = 0;
  for (const p of audio) {
    whole.set(p, at);
    at += p.length;
  }
  const id = `byo-${[...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  const ver = crypto.randomUUID().slice(0, 8);
  const chunks = Math.ceil(size / CHUNK);
  for (let i = 0; i < chunks; i++) await env.AUDIO_KV!.put(`a:${id}:${ver}:${i}`, whole.subarray(i * CHUNK, (i + 1) * CHUNK), { expirationTtl: keep });
  const now = new Date();
  const stamped = stampTitle(now);
  const title = noted?.ok ? `For ${noted.forLabel}: ${stamped}`.slice(0, 180) : stamped;
  const meta: ByoMeta = {
    id,
    v: ver,
    title,
    seconds: Math.max(1, Math.round(size / BYTES_PER_SECOND)),
    size,
    chunks,
    words,
    made_at: now.toISOString(),
    ...(noted?.ok ? { for_label: noted.forLabel, targets_label: noted.targetsLabel, pieces: noted.pieces } : {}),
  };
  await env.AUDIO_KV!.put(metaKey(draftsOf(v.r.church_id, scope), id), JSON.stringify(meta), { expirationTtl: keep });
  return { draft: { id, title: meta.title, seconds: meta.seconds, words, made_at: meta.made_at, for_label: meta.for_label ?? null, targets_label: meta.targets_label ?? null, pieces: meta.pieces ?? [] } };
}

/** One of his church's voiced drafts, for the leader-only player. */
export async function byoAudio(env: ByoEnv, viewer: Viewer, id: string, scope?: ByoScope): Promise<AudioItem | null> {
  const v = requireByoLeader(env, viewer);
  if (!ID.test(id)) return null;
  const meta = await env.AUDIO_KV!.get<ByoMeta>(metaKey(draftsOf(v.r.church_id, scope), id), "json");
  return meta ? { id: meta.id, kind: "byo", title: meta.title, seconds: meta.seconds, size: meta.size, chunks: meta.chunks, v: meta.v } : null;
}
