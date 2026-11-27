// ElevenLabs is a per-church API key (no OAuth). The key is sealed with CONNECTOR_KEY and kept
// server side; the browser only ever sees the last four characters, the chosen voice, and credits.
import { demoVoiceBase } from "../src/builder-plan";
import { DEMO_CHURCH_ID } from "@two-hats/shared/seed";
import { serviceClient } from "@two-hats/shared/supabase";
import { leaderChurchId, type Props } from "@two-hats/shared/identity";
import {
  aadOf,
  BRIAN_VOICE_ID,
  BRIAN_VOICE_NAME,
  ConnectorError,
  missingFor,
  open,
  rowOf,
  seal,
  type ConnectorEnv,
  type ConnectorSettings,
  type ElevenLabsSealed,
  type Row,
} from "./connectors";

const TEST_LINE = "This is how your greeting will sound on the men's podcast.";
const MODEL = "eleven_multilingual_v2";
const META_SECONDS = 60;
const metaKey = (churchId: string) => `th:elevenlabs-meta:${churchId}`;

export interface ElevenLabsVoice { id: string; name: string }
export interface ElevenLabsCredits {
  used: number;
  limit: number;
  left: number;
  tier: string | null;
  resets_at: string | null;
}
export interface ElevenLabsView {
  key_last4: string | null;
  voice_id: string | null;
  voice_name: string | null;
  voices: ElevenLabsVoice[];
  credits: ElevenLabsCredits | null;
  credits_error: string | null;
}

function isDemoBoard(env: ConnectorEnv, churchId: string) {
  const fromEnv = env.DEMO_CHURCH_ID?.trim() ?? "";
  return churchId === DEMO_CHURCH_ID || (!!fromEnv && churchId === fromEnv);
}

/**
 * The API base this church may call. For the demo board, setup (saving a key, the test clip) stays
 * on a stand-in: null when the only URL would be the live API. Voicing is the exception, so a demo
 * visitor can hear a private draft. Connector writes are still refused before they reach here.
 */
export function elevenLabsBase(env: ConnectorEnv, churchId: string, use: "setup" | "voice" = "setup"): string | null {
  return demoVoiceBase(isDemoBoard(env, churchId), env.ELEVENLABS_API_URL, use);
}

function cleanKey(raw: string): string {
  return raw.replace(/[\u200b-\u200d\ufeff]/g, "").replace(/^["'\s]+|["'\s]+$/g, "").trim();
}

function last4(key: string): string {
  return key.slice(-4);
}

function needReady(env: ConnectorEnv) {
  const missing = missingFor(env, "elevenlabs");
  if (missing.length) throw new ConnectorError(501, "ElevenLabs isn't set up on this board yet.");
}

async function forgetMeta(env: ConnectorEnv, churchId: string) {
  if (env.OAUTH_KV) await env.OAUTH_KV.delete(metaKey(churchId)).catch(() => {});
}

async function elevenFetch(env: ConnectorEnv, churchId: string, apiKey: string, path: string, init?: RequestInit): Promise<Response> {
  const base = elevenLabsBase(env, churchId);
  if (!base) throw new ConnectorError(400, "The demo board uses a stand-in, not a live ElevenLabs key.");
  return fetch(`${base}${path}`, {
    ...init,
    headers: { "xi-api-key": apiKey, accept: (init?.headers as Record<string, string> | undefined)?.accept ?? "application/json", ...(init?.headers ?? {}) },
  });
}

interface VoiceRow { voice_id?: string; name?: string }
interface SubRow {
  character_count?: number;
  character_limit?: number;
  tier?: string;
  next_character_count_reset_unix?: number | null;
}

function creditsOf(sub: SubRow | null): ElevenLabsCredits | null {
  if (!sub || typeof sub.character_limit !== "number" || typeof sub.character_count !== "number") return null;
  const resets = sub.next_character_count_reset_unix;
  return {
    used: sub.character_count,
    limit: sub.character_limit,
    left: Math.max(0, sub.character_limit - sub.character_count),
    tier: sub.tier ?? null,
    resets_at: typeof resets === "number" && resets > 0 ? new Date(resets * 1000).toISOString() : null,
  };
}

async function accountMeta(env: ConnectorEnv, churchId: string, apiKey: string): Promise<{ voices: ElevenLabsVoice[]; credits: ElevenLabsCredits | null; ok: boolean }> {
  const cached = env.OAUTH_KV ? await env.OAUTH_KV.get<{ voices: ElevenLabsVoice[]; credits: ElevenLabsCredits | null }>(metaKey(churchId), { type: "json" }) : null;
  if (cached?.voices) return { ...cached, ok: true };
  const [userRes, voiceRes] = await Promise.all([
    elevenFetch(env, churchId, apiKey, "/v1/user"),
    elevenFetch(env, churchId, apiKey, "/v1/voices?show_legacy=true"),
  ]);
  if (userRes.status === 401 || voiceRes.status === 401) throw new ConnectorError(400, "That key didn't work. Check it and try again.");
  if (!userRes.ok || !voiceRes.ok) throw new ConnectorError(502, "ElevenLabs didn't answer. Try again.");
  const user = (await userRes.json()) as { subscription?: SubRow } & SubRow;
  const list = (await voiceRes.json()) as { voices?: VoiceRow[] };
  const voices = (list.voices ?? [])
    .filter((v) => v.voice_id && v.name)
    .map((v) => ({ id: v.voice_id!, name: v.name! }));
  const credits = creditsOf(user.subscription ?? user);
  const meta = { voices, credits };
  if (env.OAUTH_KV) await env.OAUTH_KV.put(metaKey(churchId), JSON.stringify(meta), { expirationTtl: META_SECONDS });
  return { ...meta, ok: true };
}

async function openKey(env: ConnectorEnv, churchId: string, row: Row): Promise<string> {
  const sealed = await open<ElevenLabsSealed>(env, row.token_sealed, aadOf(churchId, "elevenlabs"));
  if (!sealed?.api_key) throw new ConnectorError(409, "ElevenLabs isn't connected.");
  return sealed.api_key;
}

function pickVoice(voices: ElevenLabsVoice[], prefer?: string | null): ElevenLabsVoice {
  if (prefer) {
    const found = voices.find((v) => v.id === prefer);
    if (found) return found;
  }
  return voices.find((v) => v.id === BRIAN_VOICE_ID) ?? voices[0] ?? { id: BRIAN_VOICE_ID, name: BRIAN_VOICE_NAME };
}

export async function decorateElevenLabs(env: ConnectorEnv, props: Props, list: { connectors: Array<Record<string, unknown>> }) {
  const card = list.connectors.find((c) => c.provider === "elevenlabs");
  if (!card || card.status !== "connected") return list;
  const row = await rowOf(env, props.church_id, "elevenlabs");
  if (!row) return list;
  try {
    const apiKey = await openKey(env, props.church_id, row);
    const meta = await accountMeta(env, props.church_id, apiKey);
    const settings = (row.settings ?? {}) as ConnectorSettings;
    const voice = pickVoice(meta.voices, settings.voice_id);
    card.key_last4 = settings.key_last4 ?? last4(apiKey);
    card.voice_id = voice.id;
    card.voice_name = voice.name;
    card.voices = meta.voices;
    card.credits = meta.credits;
    card.credits_error = meta.credits ? null : "Couldn't load credits.";
  } catch (error) {
    // The page still shows the connection; a short reason only, never a key.
    card.voices = card.voices ?? [];
    card.credits = card.credits ?? null;
    card.credits_error = error instanceof ConnectorError ? error.message : "Couldn't load credits.";
  }
  return list;
}

export async function saveElevenLabsKey(env: ConnectorEnv, props: Props, rawKey: string) {
  needReady(env);
  const apiKey = cleanKey(rawKey);
  if (apiKey.length < 8 || apiKey.length > 512) throw new ConnectorError(400, "That key didn't look right. Check it and try again.");
  const base = elevenLabsBase(env, props.church_id);
  if (!base) throw new ConnectorError(400, "The demo board uses a stand-in, not a live ElevenLabs key.");
  const existing = await rowOf(env, props.church_id, "elevenlabs");
  const prior = (existing?.settings ?? {}) as ConnectorSettings;
  await forgetMeta(env, props.church_id);
  let meta;
  try {
    meta = await accountMeta(env, props.church_id, apiKey);
  } catch (error) {
    if (error instanceof ConnectorError) throw error;
    throw new ConnectorError(502, "ElevenLabs didn't answer. Try again.");
  }
  if (!meta.voices.length) throw new ConnectorError(409, "That account has no voices to use.");
  const voice = pickVoice(meta.voices, prior.voice_id);
  const settings: ConnectorSettings = { key_last4: last4(apiKey), voice_id: voice.id, voice_name: voice.name };
  const token_sealed = await seal(env, { api_key: apiKey } satisfies ElevenLabsSealed, aadOf(props.church_id, "elevenlabs"));
  const { error } = await serviceClient(env).from("connectors").upsert(
    {
      church_id: props.church_id,
      provider: "elevenlabs",
      account_label: `Key ending in ${settings.key_last4}`,
      token_sealed,
      settings,
      connected_at: new Date().toISOString(),
      connected_by: /^[0-9a-f-]{36}$/i.test(props.person_id ?? "") ? props.person_id : null,
    },
    { onConflict: "church_id,provider" },
  );
  if (error) throw new Error(`Connector save failed (${error.code}).`);
  return { connected: true, provider: "elevenlabs" as const, key_last4: settings.key_last4, voice_id: voice.id, voice_name: voice.name };
}

export async function setElevenLabsVoice(env: ConnectorEnv, props: Props, voiceId: string) {
  needReady(env);
  const row = await rowOf(env, props.church_id, "elevenlabs");
  if (!row) throw new ConnectorError(409, "ElevenLabs isn't connected.");
  const apiKey = await openKey(env, props.church_id, row);
  const meta = await accountMeta(env, props.church_id, apiKey);
  const voice = meta.voices.find((v) => v.id === voiceId);
  if (!voice) throw new ConnectorError(400, "That voice isn't on this account.");
  const settings: ConnectorSettings = { ...(row.settings ?? {}), voice_id: voice.id, voice_name: voice.name, key_last4: (row.settings as ConnectorSettings | undefined)?.key_last4 ?? last4(apiKey) };
  const { error } = await serviceClient(env).from("connectors").update({ settings, account_label: `Key ending in ${settings.key_last4}` }).eq("church_id", props.church_id).eq("provider", "elevenlabs");
  if (error) throw new Error(`Connector save failed (${error.code}).`);
  return { voice_id: voice.id, voice_name: voice.name };
}

export async function testElevenLabsVoice(env: ConnectorEnv, props: Props, voiceId?: string): Promise<Response> {
  needReady(env);
  const row = await rowOf(env, props.church_id, "elevenlabs");
  if (!row) throw new ConnectorError(409, "ElevenLabs isn't connected.");
  const apiKey = await openKey(env, props.church_id, row);
  const chosen = voiceId || (row.settings as ConnectorSettings | undefined)?.voice_id || BRIAN_VOICE_ID;
  const response = await elevenFetch(env, props.church_id, apiKey, `/v1/text-to-speech/${encodeURIComponent(chosen)}?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "audio/mpeg" },
    body: JSON.stringify({ text: TEST_LINE, model_id: MODEL }),
  });
  if (response.status === 401) throw new ConnectorError(400, "That key didn't work. Check it and try again.");
  if (!response.ok) throw new ConnectorError(502, `The voice service said no (${response.status}).`);
  return new Response(response.body, {
    status: 200,
    headers: { "content-type": "audio/mpeg", "cache-control": "no-store", "content-disposition": "inline; filename=elevenlabs-test.mp3" },
  });
}

export async function forgetElevenLabs(env: ConnectorEnv, churchId: string) {
  await forgetMeta(env, churchId);
}

/** The key and voice Ship it, and Build your own, should use. Null means voicing isn't connected. */
/**
 * The demo board voices with the real leader's (Providence's) saved ElevenLabs connector, opened here
 * with CONNECTOR_KEY. Only the key is read: never that church's voice choice or anything else. The key
 * stays on the server; callers only get audio back. Null when that church has no saved key.
 */
async function demoVoiceKey(env: ConnectorEnv): Promise<string | null> {
  if (missingFor(env, "elevenlabs").length) return null;
  try {
    const source = await leaderChurchId(env);
    if (!source || isDemoBoard(env, source)) return null;
    const row = await rowOf(env, source, "elevenlabs");
    return row ? await openKey(env, source, row) : null;
  } catch {
    return null;
  }
}

export async function elevenLabsCreds(env: ConnectorEnv, churchId: string): Promise<{ apiKey: string; voiceId: string; base: string } | null> {
  const base = elevenLabsBase(env, churchId, "voice");
  // Demo board: Providence's sealed connector first (Chris, Nov 27), ahead of the Worker secret.
  if (base && isDemoBoard(env, churchId)) {
    const apiKey = await demoVoiceKey(env);
    if (apiKey) return { apiKey, voiceId: BRIAN_VOICE_ID, base };
  }
  if (missingFor(env, "elevenlabs").length) {
    // Fall through to the Worker secret when the table isn't available in tests? No: missing means no CONNECTOR_KEY/supabase.
  }
  const row = missingFor(env, "elevenlabs").length ? null : await rowOf(env, churchId, "elevenlabs").catch(() => null);
  if (row) {
    if (!base) return null;
    try {
      const apiKey = await openKey(env, churchId, row);
      const voiceId = (row.settings as ConnectorSettings | undefined)?.voice_id || BRIAN_VOICE_ID;
      return { apiKey, voiceId, base };
    } catch {
      return null;
    }
  }
  // Fallback Worker secret. A real church uses it when no key is saved. The demo board uses it for
  // voicing only (a private draft). Saving a key on the demo stays blocked.
  if (env.ELEVENLABS_API_KEY && base) {
    return { apiKey: env.ELEVENLABS_API_KEY, voiceId: BRIAN_VOICE_ID, base };
  }
  return null;
}
