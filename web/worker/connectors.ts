// Connectors: the church's Google Calendar and Planning Center, connected once by a leader on the board.
// OAuth authorization code with PKCE. Tokens are encrypted (AES-GCM, CONNECTOR_KEY) and kept server
// side per church in twohats.connectors; they never go to the browser and are never logged. The only
// thing read is a week's events: for the Podcast Planning dates box and This Week's calendar.
import { serviceClient, supabaseConfigured } from "@two-hats/shared/supabase";
import type { Props } from "@two-hats/shared/identity";

export interface ConnectorEnv {
  OAUTH_KV: KVNamespace;
  /** The real leader; the demo board voices with his church's saved ElevenLabs key. */
  LEADER_EMAIL?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  /** base64 of 32 random bytes: encrypts the stored tokens. */
  CONNECTOR_KEY?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  PCO_CLIENT_ID?: string;
  /** Planning Center apps can be confidential; the secret is sent when it's set. */
  PCO_CLIENT_SECRET?: string;
  /** Tests point these at stand-ins. */
  GOOGLE_OAUTH_URL?: string;
  GOOGLE_TOKEN_URL?: string;
  GOOGLE_API_URL?: string;
  PCO_API_URL?: string;
  /** Tests point this at a stand-in. Live voicing uses api.elevenlabs.io. */
  ELEVENLABS_API_URL?: string;
  /** Fallback only, when a church has no connector. Never used for the demo board against the live API. */
  ELEVENLABS_API_KEY?: string;
  DEMO_CHURCH_ID?: string;
}

export class ConnectorError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export const CALENDAR_PROVIDERS = ["ical", "google-calendar", "planning-center"] as const;
export type CalendarProvider = (typeof CALENDAR_PROVIDERS)[number];
export const PROVIDERS = ["ical", "google-calendar", "planning-center", "elevenlabs"] as const;
export type Provider = (typeof PROVIDERS)[number];
export const isProvider = (p: string): p is Provider => (PROVIDERS as readonly string[]).includes(p);
export const isCalendarProvider = (p: string): p is CalendarProvider => (CALENDAR_PROVIDERS as readonly string[]).includes(p);

export const NAME: Record<Provider, string> = { ical: "Calendar link (iCal)", "google-calendar": "Google Calendar", "planning-center": "Planning Center", elevenlabs: "ElevenLabs" };
export const BRIAN_VOICE_ID = "nPczCjzI2devNBz1zQrb";
export const BRIAN_VOICE_NAME = "Brian";
export const callbackPath = (p: Provider) => `/connectors/callback/${p}`;

function urls(env: ConnectorEnv, p: Provider) {
  if (p === "google-calendar") {
    return {
      authorize: env.GOOGLE_OAUTH_URL || "https://accounts.google.com/o/oauth2/v2/auth",
      token: env.GOOGLE_TOKEN_URL || "https://oauth2.googleapis.com/token",
      api: env.GOOGLE_API_URL || "https://www.googleapis.com",
      scope: "https://www.googleapis.com/auth/calendar.readonly",
    };
  }
  const base = env.PCO_API_URL || "https://api.planningcenteronline.com";
  return { authorize: `${base}/oauth/authorize`, token: `${base}/oauth/token`, api: base, scope: "people calendar" };
}

/** The secret names a provider still needs, by name only. */
export function missingFor(env: ConnectorEnv, p: Provider): string[] {
  const missing: string[] = [];
  if (!supabaseConfigured(env)) missing.push("SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY");
  if (!keyBytes(env)) missing.push("CONNECTOR_KEY");
  if (p === "google-calendar") {
    if (!env.GOOGLE_CLIENT_ID?.trim()) missing.push("GOOGLE_CLIENT_ID");
    if (!env.GOOGLE_CLIENT_SECRET?.trim()) missing.push("GOOGLE_CLIENT_SECRET");
  } else if (p === "planning-center") {
    // Planning Center apps are confidential: without the secret its token step answers invalid_client.
    if (!env.PCO_CLIENT_ID?.trim()) missing.push("PCO_CLIENT_ID");
    if (!env.PCO_CLIENT_SECRET?.trim()) missing.push("PCO_CLIENT_SECRET");
  }
  // ElevenLabs and a calendar link: the leader pastes a secret. Nothing else is registered in advance.
  return missing;
}

// ---------- Encryption ----------

function keyBytes(env: ConnectorEnv): Uint8Array | null {
  try {
    const raw = Uint8Array.from(atob(env.CONNECTOR_KEY?.trim() ?? ""), (c) => c.charCodeAt(0));
    return raw.length === 32 ? raw : null;
  } catch {
    return null;
  }
}
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function aesKey(env: ConnectorEnv) {
  return crypto.subtle.importKey("raw", keyBytes(env)!.slice().buffer as ArrayBuffer, "AES-GCM", false, ["encrypt", "decrypt"]);
}
interface Tokens { access_token: string; refresh_token: string; expires_at: number }
export interface ElevenLabsSealed { api_key: string }
export interface IcalSealed { feed_url: string }
export interface ConnectorSettings {
  key_last4?: string;
  voice_id?: string;
  voice_name?: string;
  feed_host?: string;
  feed_tail?: string;
  main?: boolean;
  last_refresh?: string;
  event_count?: number;
  last_error?: string | null;
  last_good_at?: string;
}
export async function seal(env: ConnectorEnv, tokens: object, aad: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(aad) }, await aesKey(env), new TextEncoder().encode(JSON.stringify(tokens)));
  return `v1.${b64(iv)}.${b64(new Uint8Array(data))}`;
}
export async function open<T = Tokens>(env: ConnectorEnv, sealed: string, aad: string): Promise<T> {
  const [, iv, data] = sealed.split(".");
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv!), additionalData: new TextEncoder().encode(aad) }, await aesKey(env), unb64(data!));
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}
export const aadOf = (churchId: string, p: Provider) => `${churchId}:${p}`;

// ---------- Status ----------

export interface Row { provider: Provider; account_label: string | null; connected_at: string; token_sealed: string; settings?: ConnectorSettings | null }

export async function rowOf(env: ConnectorEnv, churchId: string, p: Provider): Promise<Row | null> {
  const { data, error } = await serviceClient(env).from("connectors").select("provider,account_label,connected_at,token_sealed,settings").eq("church_id", churchId).eq("provider", p).maybeSingle();
  if (error) throw new Error(`Connector read failed (${error.code}).`);
  return data as Row | null;
}

export async function connectorList(env: ConnectorEnv, props: Props) {
  const rows = supabaseConfigured(env)
    ? (((await serviceClient(env).from("connectors").select("provider,account_label,connected_at,settings").eq("church_id", props.church_id)).data ?? []) as Row[])
    : [];
  return {
    connectors: PROVIDERS.map((p) => {
      const missing = missingFor(env, p);
      const row = rows.find((r) => r.provider === p);
      const settings = (row?.settings ?? {}) as ConnectorSettings;
      return {
        provider: p,
        name: NAME[p],
        status: missing.length ? ("needs_setup" as const) : row ? ("connected" as const) : ("not_connected" as const),
        account: row?.account_label ?? null,
        connected_at: row?.connected_at ?? null,
        // Secret names only, never values, so the page can say what's missing.
        missing,
        ...(p === "elevenlabs" && row
          ? { key_last4: settings.key_last4 ?? null, voice_id: settings.voice_id ?? null, voice_name: settings.voice_name ?? null }
          : {}),
        ...(p === "ical" && row
          ? {
              feed_host: settings.feed_host ?? row.account_label,
              feed_tail: settings.feed_tail ?? null,
              main: settings.main !== false,
              last_refresh: settings.last_refresh ?? null,
              event_count: settings.event_count ?? null,
              last_error: settings.last_error ?? null,
            }
          : {}),
      };
    }),
  };
}

// ---------- Connect ----------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const stateKey = (state: string) => `th:connector-state:${state}`;
const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
async function challengeOf(verifier: string) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  return b64(digest).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function startConnect(env: ConnectorEnv, props: Props, p: Provider, origin: string) {
  if (p === "elevenlabs") throw new ConnectorError(400, "Paste an API key to connect ElevenLabs.");
  if (p === "ical") throw new ConnectorError(400, "Paste a calendar subscribe link to connect a calendar feed.");
  const missing = missingFor(env, p);
  if (missing.length) throw new ConnectorError(501, `${NAME[p]} isn't set up on this board yet.`);
  const state = hex(crypto.getRandomValues(new Uint8Array(24)));
  const verifier = hex(crypto.getRandomValues(new Uint8Array(32)));
  await env.OAUTH_KV.put(stateKey(state), JSON.stringify({ church_id: props.church_id, person_id: props.person_id ?? null, provider: p, verifier }), { expirationTtl: 600 });
  const u = urls(env, p);
  const url = new URL(u.authorize);
  url.searchParams.set("client_id", cleanCredential(p === "google-calendar" ? env.GOOGLE_CLIENT_ID : env.PCO_CLIENT_ID).value);
  url.searchParams.set("redirect_uri", `${origin}${callbackPath(p)}`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", u.scope);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", await challengeOf(verifier));
  url.searchParams.set("code_challenge_method", "S256");
  if (p === "google-calendar") {
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "consent");
    url.searchParams.set("include_granted_scopes", "true");
  }
  return { url: url.toString() };
}

// Planning Center asks every API call to name the app; without it a call may get 403.
const USER_AGENT = "Two Hats (https://two-hats-web.chris-386.workers.dev)";
const clip = (v: unknown) => (typeof v === "string" ? v.replace(/[^\x20-\x7e]/g, "").slice(0, 200) : undefined);

/** What went wrong at the token step, safe to log: no secrets, codes or tokens. */
export function tokenFailure(p: Provider, grant: string | null, response: Response, payload: { access_token?: unknown; error?: unknown; error_description?: unknown } | null) {
  return {
    provider: p,
    grant,
    status: response.status,
    content_type: clip(response.headers.get("content-type")),
    error: clip(payload?.error),
    error_description: clip(payload?.error_description),
    got_token: !!payload?.access_token,
  };
}

/** A pasted credential: whitespace anywhere (a newline from the paste) and one pair of wrapping quotes go. */
export function cleanCredential(raw: string | undefined) {
  const given = raw ?? "";
  let v = given.replace(/\s+/g, "");
  const quoted = /^(["'])(.*)\1$/.exec(v);
  if (quoted) v = quoted[2]!;
  return { value: v, changed: v !== given };
}

/** Safe facts about the credentials for the log: lengths and shapes only, never the values. */
export function credentialShape(id: string, secret: string, idChanged: boolean, secretChanged: boolean) {
  const hex64 = (v: string) => /^[0-9a-f]{64}$/i.test(v);
  return { id_len: id.length, secret_len: secret.length, id_hex64: hex64(id), secret_hex64: hex64(secret), same_value: !!id && id === secret, id_cleaned: idChanged, secret_cleaned: secretChanged };
}

type ClientAuth = "client_secret_post" | "client_secret_basic";

async function tokenCall(env: ConnectorEnv, p: Provider, form: URLSearchParams, previousRefresh = ""): Promise<Tokens> {
  const id = cleanCredential(p === "google-calendar" ? env.GOOGLE_CLIENT_ID : env.PCO_CLIENT_ID);
  const secret = cleanCredential(p === "google-calendar" ? env.GOOGLE_CLIENT_SECRET : env.PCO_CLIENT_SECRET);
  // Both providers document the id and secret in the form body (client_secret_post). If that comes
  // back invalid_client, try HTTP Basic once (client_secret_basic) before giving up.
  const attempt = async (method: ClientAuth) => {
    const body = new URLSearchParams(form);
    const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded", accept: "application/json", "user-agent": USER_AGENT };
    if (method === "client_secret_post") {
      body.set("client_id", id.value);
      body.set("client_secret", secret.value);
    } else {
      body.delete("client_id");
      body.delete("client_secret");
      headers.authorization = `Basic ${btoa(`${encodeURIComponent(id.value)}:${encodeURIComponent(secret.value)}`)}`;
    }
    const response = await fetch(urls(env, p).token, { method: "POST", headers, body });
    const payload = (await response.json().catch(() => null)) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: unknown; error_description?: unknown } | null;
    return { response, payload, method };
  };
  let result = await attempt("client_secret_post");
  if (!result.payload?.access_token && result.payload?.error === "invalid_client") {
    // Lengths and shapes only: never the form, the code, a token or a credential.
    console.error("connector token failed", JSON.stringify({ ...tokenFailure(p, form.get("grant_type"), result.response, result.payload), auth: result.method, ...credentialShape(id.value, secret.value, id.changed, secret.changed), retrying: "client_secret_basic" }));
    result = await attempt("client_secret_basic");
  }
  const { response, payload } = result;
  if (!response.ok || !payload?.access_token) {
    console.error("connector token failed", JSON.stringify({ ...tokenFailure(p, form.get("grant_type"), response, payload), auth: result.method, ...credentialShape(id.value, secret.value, id.changed, secret.changed) }));
    throw new ConnectorError(502, `${NAME[p]} didn't connect (${response.status}). Try again.`);
  }
  return { access_token: payload.access_token, refresh_token: payload.refresh_token || previousRefresh, expires_at: Date.now() + (payload.expires_in ?? 3600) * 1000 };
}

async function apiJson(url: string, token: string, p: Provider): Promise<unknown> {
  const response = await fetch(url, { headers: { authorization: `Bearer ${token}`, accept: "application/json", "user-agent": USER_AGENT } });
  if (response.status === 401) throw new ConnectorError(409, `${NAME[p]} asked to be connected again.`);
  if (!response.ok) throw new ConnectorError(502, `${NAME[p]} didn't answer (${response.status}). Try again.`);
  return response.json();
}

async function accountLabel(env: ConnectorEnv, p: Provider, token: string): Promise<string | null> {
  try {
    if (p === "google-calendar") {
      const cal = (await apiJson(`${urls(env, p).api}/calendar/v3/calendars/primary`, token, p)) as { summary?: string; id?: string };
      return (cal.summary || cal.id || "").slice(0, 200) || null;
    }
    const me = (await apiJson(`${urls(env, p).api}/people/v2/me`, token, p)) as { data?: { attributes?: { name?: string } } };
    return me.data?.attributes?.name?.slice(0, 200) ?? null;
  } catch {
    return null;
  }
}

/** The provider sends the leader back here. Answers with where to send the browser next. */
export async function finishConnect(env: ConnectorEnv, props: Props | null, p: Provider, url: URL): Promise<string> {
  const back = (q: string) => `/connectors?${q}`;
  const state = url.searchParams.get("state") ?? "";
  if (!/^[0-9a-f]{48}$/.test(state)) return back("error=state");
  const saved = await env.OAUTH_KV.get<{ church_id: string; person_id: string | null; provider: Provider; verifier: string }>(stateKey(state), "json");
  await env.OAUTH_KV.delete(stateKey(state));
  if (!saved || saved.provider !== p || !props || props.church_id !== saved.church_id) return back("error=state");
  const code = url.searchParams.get("code");
  if (!code || url.searchParams.get("error")) return back("error=denied");
  let stage = "token";
  try {
    const tokens = await tokenCall(env, p, new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: `${url.origin}${callbackPath(p)}`, code_verifier: saved.verifier }));
    stage = "label";
    const label = await accountLabel(env, p, tokens.access_token);
    stage = "seal";
    const token_sealed = await seal(env, tokens, aadOf(saved.church_id, p));
    stage = "save";
    const { error } = await serviceClient(env)
      .from("connectors")
      .upsert({ church_id: saved.church_id, provider: p, account_label: label, token_sealed, connected_at: new Date().toISOString(), connected_by: UUID.test(saved.person_id ?? "") ? saved.person_id : null }, { onConflict: "church_id,provider" });
    if (error) throw new Error(`Connector save failed (${error.code}: ${clip(error.message)}).`);
    await bumpCalendar(env, saved.church_id);
    return back(`connected=${p}`);
  } catch (error) {
    // Which step failed, and the error's own words (no tokens are in them).
    console.error("connector callback failed", JSON.stringify({ provider: p, stage, status: error instanceof ConnectorError ? error.status : null, message: clip(error instanceof Error ? error.message : String(error)) }));
    return back("error=token");
  }
}

export async function disconnect(env: ConnectorEnv, props: Props, p: Provider) {
  const { error } = await serviceClient(env).from("connectors").delete().eq("church_id", props.church_id).eq("provider", p);
  if (error) throw new Error(`Connector delete failed (${error.code}).`);
  await bumpCalendar(env, props.church_id);
  return { disconnected: true };
}

// ---------- A week's events ----------

async function accessToken(env: ConnectorEnv, churchId: string, p: Provider): Promise<string> {
  if (missingFor(env, p).length) throw new ConnectorError(501, `${NAME[p]} isn't set up on this board yet.`);
  const row = await rowOf(env, churchId, p);
  if (!row) throw new ConnectorError(409, `${NAME[p]} isn't connected.`);
  let tokens = await open(env, row.token_sealed, aadOf(churchId, p));
  if (tokens.expires_at < Date.now() + 60_000 && tokens.refresh_token) {
    tokens = await tokenCall(env, p, new URLSearchParams({ grant_type: "refresh_token", refresh_token: tokens.refresh_token }), tokens.refresh_token);
    await serviceClient(env).from("connectors").update({ token_sealed: await seal(env, tokens, aadOf(churchId, p)) }).eq("church_id", churchId).eq("provider", p);
  }
  return tokens.access_token;
}

export const DISPLAY_TZ = "America/Chicago";
const TZ = DISPLAY_TZ;
/** Midnight in Chicago on a given day, as a UTC instant. */
export function chicagoMidnight(day: string): Date {
  const guess = new Date(`${day}T06:00:00Z`);
  const local = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }).format(guess);
  return new Date(guess.getTime() - Number(local) * 3_600_000);
}
export const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const when = (iso: string, allDay: boolean) =>
  allDay
    ? new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })
    : new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: TZ });

/** One event as read from a calendar: a start (an instant, or a date for all-day) and a title. */
export interface CalEvent { start: string; all_day: boolean; title: string }

async function readEvents(env: ConnectorEnv, churchId: string, p: Provider, weekStart: string): Promise<CalEvent[]> {
  if (p === "ical") {
    const { readIcalEvents } = await import("./ical");
    const read = await readIcalEvents(env, churchId, weekStart);
    return read.events;
  }
  const token = await accessToken(env, churchId, p);
  const from = chicagoMidnight(weekStart).toISOString();
  const to = chicagoMidnight(addDays(weekStart, 7)).toISOString();
  const events: CalEvent[] = [];
  if (p === "google-calendar") {
    const q = new URLSearchParams({ timeMin: from, timeMax: to, singleEvents: "true", orderBy: "startTime", maxResults: "50" });
    const data = (await apiJson(`${urls(env, p).api}/calendar/v3/calendars/primary/events?${q}`, token, p)) as { items?: { summary?: string; start?: { dateTime?: string; date?: string }; status?: string }[] };
    for (const e of data.items ?? []) {
      if (e.status === "cancelled" || !e.summary?.trim()) continue;
      const start = e.start?.dateTime ?? e.start?.date;
      if (start) events.push({ start, all_day: !e.start?.dateTime, title: e.summary.trim().slice(0, 200) });
    }
  } else {
    const q = `where[starts_at][gte]=${encodeURIComponent(from)}&where[starts_at][lt]=${encodeURIComponent(to)}&include=event&order=starts_at&per_page=50`;
    const data = (await apiJson(`${urls(env, p).api}/calendar/v2/event_instances?${q}`, token, p)) as {
      data?: { attributes?: { starts_at?: string; all_day_event?: boolean }; relationships?: { event?: { data?: { id?: string } } } }[];
      included?: { type?: string; id?: string; attributes?: { name?: string } }[];
    };
    const names = new Map((data.included ?? []).filter((x) => x.type === "Event").map((x) => [x.id, x.attributes?.name ?? ""]));
    for (const e of data.data ?? []) {
      const name = names.get(e.relationships?.event?.data?.id)?.trim();
      const start = e.attributes?.starts_at;
      if (name && start) events.push({ start, all_day: !!e.attributes?.all_day_event, title: name.slice(0, 200) });
    }
  }
  return events;
}

export async function weekEvents(env: ConnectorEnv, props: Props, p: Provider, weekStart: string) {
  if (!isCalendarProvider(p)) throw new ConnectorError(404, "That connector has no calendar.");

  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) throw new ConnectorError(400, "Pick a week.");
  const events = await readEvents(env, props.church_id, p, weekStart);
  return {
    lines: events.map((e) => `${when(e.start, e.all_day)}: ${e.title}`),
    // Planning Center's API has no prayer list to read; prayer requests stay typed in.
    note: p === "planning-center" ? "Events only. Planning Center has no prayer list we can read, so add prayer requests yourself." : null,
  };
}

// ---------- This Week's calendar ----------

export interface WeekEvent { time: string | null; title: string; sources: Provider[] }
export interface WeekCalendar {
  week_start: string;
  today: string;
  days: { date: string; label: string; events: WeekEvent[] }[];
  /** Connected calendars only. "reconnect" when one couldn't be read. */
  sources: { provider: Provider; name: string; status: "ok" | "reconnect" }[];
  updated_at: string;
  sample: boolean;
}

const CACHE_SECONDS = 15 * 60;
const genKey = (churchId: string) => `th:cal-gen:${churchId}`;
const calKey = (churchId: string, gen: string, weekStart: string) => `th:cal:${churchId}:${gen}:${weekStart}`;
/** Connecting or disconnecting starts a new generation, so the cached week is dropped at once. */
export async function bumpCalendar(env: ConnectorEnv, churchId: string) {
  await env.OAUTH_KV.put(genKey(churchId), crypto.randomUUID());
}

const chicagoDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
const dayLabel = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
/** Two calendars often hold the same event: same start minute and the same words make one line. */
const sameKey = (e: CalEvent) => `${e.all_day ? e.start.slice(0, 10) : Math.floor(Date.parse(e.start) / 60_000)}|${e.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`;

export function arrangeWeek(weekStart: string, read: { provider: Provider; events: CalEvent[] }[]): WeekCalendar["days"] {
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const merged = new Map<string, { day: string; sort: number; time: string | null; title: string; sources: Provider[] }>();
  for (const { provider, events } of read) {
    for (const e of events) {
      const key = sameKey(e);
      const found = merged.get(key);
      if (found) {
        if (!found.sources.includes(provider)) found.sources.push(provider);
        continue;
      }
      // An all-day event that began before Monday shows on Monday.
      const raw = e.all_day ? e.start.slice(0, 10) : chicagoDay(e.start);
      const day = raw < weekStart ? weekStart : raw;
      if (day > days[6]!) continue;
      merged.set(key, { day, sort: e.all_day ? -1 : Date.parse(e.start), time: e.all_day ? null : timeLabel(e.start), title: e.title, sources: [provider] });
    }
  }
  const all = [...merged.values()].sort((a, b) => a.sort - b.sort || a.title.localeCompare(b.title));
  return days.map((date) => ({
    date,
    label: dayLabel(date),
    events: all.filter((e) => e.day === date).map(({ time, title, sources }) => ({ time, title, sources: CALENDAR_PROVIDERS.filter((p) => sources.includes(p)) })),
  }));
}

/** Made-up events for the demo church only, so the demo board shows the section with no real calendar. */
function sampleWeek(weekStart: string): { provider: Provider; events: CalEvent[] }[] {
  const at = (n: number, hm: string) => chicagoMidnight(addDays(weekStart, n)).getTime() + (Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3))) * 60_000;
  const iso = (n: number, hm: string) => new Date(at(n, hm)).toISOString();
  return [
    { provider: "google-calendar", events: [
      { start: iso(1, "19:00"), all_day: false, title: "Elders meeting" },
      { start: iso(2, "06:00"), all_day: false, title: "Men's prayer breakfast" },
      { start: addDays(weekStart, 3), all_day: true, title: "Church office closed" },
      { start: iso(6, "10:00"), all_day: false, title: "Sunday worship" },
    ] },
    { provider: "planning-center", events: [
      { start: iso(2, "06:00"), all_day: false, title: "Men's Prayer Breakfast" },
      { start: iso(2, "19:00"), all_day: false, title: "Midweek service" },
      { start: iso(5, "08:00"), all_day: false, title: "Men's work morning at the church" },
      { start: iso(6, "09:15"), all_day: false, title: "Prayer before the service" },
      { start: iso(6, "10:00"), all_day: false, title: "Sunday worship" },
    ] },
  ];
}

export async function thisWeekCalendar(env: ConnectorEnv, props: Props, weekStart: string, opts: { sampleChurchIds: (string | null)[]; now?: Date }): Promise<WeekCalendar> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) throw new ConnectorError(400, "Pick a week.");
  const now = opts.now ?? new Date();
  const today = chicagoDay(now.toISOString());
  const churchId = props.church_id;
  const gen = (await env.OAUTH_KV.get(genKey(churchId))) ?? "0";
  const cached = await env.OAUTH_KV.get<WeekCalendar>(calKey(churchId, gen, weekStart), "json");
  if (cached) return { ...cached, today };

  const rows = supabaseConfigured(env)
    ? (((await serviceClient(env).from("connectors").select("provider,settings").eq("church_id", churchId)).data ?? []) as { provider: Provider; settings?: ConnectorSettings | null }[])
    : [];
  const icalRow = rows.find((r) => r.provider === "ical");
  const main = !!icalRow && (icalRow.settings?.main !== false);
  const allConnected = CALENDAR_PROVIDERS.filter((p) => !missingFor(env, p).length && rows.some((r) => r.provider === p));
  const connected = main ? allConnected.filter((p) => p === "ical") : allConnected;
  if (!connected.length && opts.sampleChurchIds.includes(churchId)) {
    return { week_start: weekStart, today, days: arrangeWeek(weekStart, sampleWeek(weekStart)), sources: CALENDAR_PROVIDERS.filter((p) => p !== "ical").map((p) => ({ provider: p, name: NAME[p], status: "ok" as const })), updated_at: now.toISOString(), sample: true };
  }
  const read = await Promise.all(
    connected.map(async (p) => {
      try {
        if (p === "ical") {
          const { readIcalEvents } = await import("./ical");
          const result = await readIcalEvents(env, churchId, weekStart);
          return { provider: p, events: result.events, ok: result.ok };
        }
        return { provider: p, events: await readEvents(env, churchId, p, weekStart), ok: true };
      } catch (error) {
        // The provider and a short reason only: never a token, a URL, or an event.
        console.error("this-week calendar read failed", JSON.stringify({ provider: p, status: error instanceof ConnectorError ? error.status : null }));
        return { provider: p, events: [] as CalEvent[], ok: false };
      }
    }),
  );
  const result: WeekCalendar = {
    week_start: weekStart,
    today,
    days: arrangeWeek(weekStart, read),
    sources: read.map((r) => ({ provider: r.provider, name: NAME[r.provider], status: r.ok ? ("ok" as const) : ("reconnect" as const) })),
    updated_at: now.toISOString(),
    sample: false,
  };
  // Only a clean read is kept; a calendar that failed is tried again on the next visit.
  if (read.every((r) => r.ok)) await env.OAUTH_KV.put(calKey(churchId, gen, weekStart), JSON.stringify(result), { expirationTtl: CACHE_SECONDS });
  return result;
}
