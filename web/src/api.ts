// The browser's calls to the Worker. A 401 means the session is gone, and App goes back to sign-in.
import type { PlannerAction, PlannerView } from "@two-hats/shared/planner";
import type { CallAnnouncement } from "@two-hats/shared/call-announcement";
import type { AaBotView, WebBotView } from "@two-hats/shared/bot-settings";
import type { Inventory } from "./bots/permissions";
import type { Audience, BoardData, DraftEdits } from "@two-hats/shared/types";
import type { ManActivity } from "@two-hats/shared/activity";

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export interface Session {
  signed_in: boolean;
  email: string | null;
  /** The open demo: a visitor signed in as the made-up demo church's leader, with no password. */
  demo?: boolean;
  sign_in: { email_code: boolean; passcode: boolean; team?: boolean };
}

export async function call<T>(path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "Couldn't reach Two Hats. Check your connection and try again.");
  }
  const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok) throw new ApiError(response.status, data?.error ?? "Something went wrong. Please try again.");
  return data as T;
}

/** message is set by the open demo, which simulates draft actions without saving or sending. */
type Changed = { board: BoardData; message?: string; demo?: boolean };
type Planned = { planner: PlannerView | null };

export interface TeamMe {
  kind: "member" | "leader";
  first_name: string | null;
  church_name: string;
  path: string | null;
}

export interface TeamPage {
  first_name: string;
  church_name: string;
  path: string;
  own: boolean;
  viewer: "member" | "leader";
  requester: { name: string; email: string };
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export const api = {
  session: () => call<Session>("/api/session"),
  signInWithPasscode: (email: string, passcode: string) => call("/api/sign-in/passcode", { email, passcode }),
  requestCode: (email: string) => call("/api/sign-in/code/request", { email }),
  verifyCode: (email: string, code: string) => call("/api/sign-in/code/verify", { email, code }),
  signOut: () => call("/api/sign-out", {}),
  board: () => call<BoardData>("/api/board"),
  approve: (id: string) => call<Changed>(`/api/drafts/${encodeURIComponent(id)}/approve`, {}),
  discard: (id: string) => call<Changed>(`/api/drafts/${encodeURIComponent(id)}/discard`, {}),
  edit: (id: string, edits: DraftEdits) => call<Changed>(`/api/drafts/${encodeURIComponent(id)}/edit`, edits),
  setAudience: (id: string, audience: Audience) => call<Changed>(`/api/drafts/${encodeURIComponent(id)}/audience`, audience),
  planner: () => call<Planned>("/api/planner"),
  callAnnouncement: () => call<CallAnnouncement | { configured: false }>("/api/call-announcement"),
  setCallAnnouncement: (body: string | null) => call<CallAnnouncement>("/api/call-announcement", { body }),
  aaBot: () => call<AaBotView>("/api/bots/aa"),
  saveAaBot: (change: { settings?: unknown; elder?: { person_id: string; phone?: string; email?: string } }) => call<AaBotView>("/api/bots/aa", change),
  webBot: () => call<WebBotView>("/api/bots/web"),
  webBotInventory: () => call<Inventory>("/api/bots/web/inventory"),
  saveWebBot: (resources: Record<string, { enabled: boolean; level: string }>) => call<WebBotView>("/api/bots/web", { resources }),
  teamSignIn: (email: string, password: string) => call<{ signed_in: true; path: string }>("/api/team/sign-in", { email, password }),
  teamSignOut: () => call("/api/team/sign-out", {}),
  teamMe: () => call<TeamMe>("/api/team/me"),
  teamPaths: () => call<{ paths: Record<string, string>; roles?: Record<string, string>; photos?: Record<string, string> }>("/api/team/paths"),
  activity: (path: string) => call<ManActivity>(`/api/team/activity?path=${encodeURIComponent(path)}`),
  teamPage: (path: string) => call<TeamPage>(`/api/team/page?path=${encodeURIComponent(path)}`),
  prepKing: (ask: { passage: string; sunday?: string; notes?: string; email?: string }) => call<{ sent: true }>("/api/team/prep-king", ask),
  teamChat: (messages: ChatTurn[]) => call<{ reply: string }>("/api/team/chat", { messages }),
  changePlanner: (action: PlannerAction) => call<Planned>("/api/planner", action),
};

// ---------- Podcast Planning (the leader's weekly greeting, notes, farewell, and Ship it) ----------

export type PodcastDayKey = "mon" | "wed" | "fri";
export interface AristoiDayView {
  week: number;
  episode: string;
  week_theme: string;
  seasonal_note: string;
  summary: string;
  sources: string[];
  segments: { slot: string; segment_id: string; length: string; recorded: boolean }[];
  placed_length: string;
  gap_to_30: string;
  needs_new: string[];
  pieces: number;
  pieces_on_site: number;
}
export interface PodcastDay {
  day: PodcastDayKey;
  date: string;
  aristoi: AristoiDayView | null;
  shipped: { at: string; seconds: number; title: string } | null;
  can_ship: boolean;
  blocked: string | null;
  warning: string | null;
}
export interface PodcastWeek {
  week_start: string;
  greeting: string;
  notes: string;
  farewell: string;
  updated_at: string | null;
  days: PodcastDay[];
}
export interface PodcastPlan {
  available: true;
  from: string;
  prev: string;
  next: string;
  first: string;
  last: string;
  voicing_ready: boolean;
  imports: { planning_center: boolean; google_calendar: boolean };
  weeks: PodcastWeek[];
}

export interface TeamFeed {
  url: string | null;
  items: { id: string; title: string; seconds: number; at: string }[];
  can_manage: boolean;
}
export const feedApi = {
  get: () => call<TeamFeed>("/api/team/feed"),
  make: () => call<TeamFeed>("/api/team/feed", {}),
};
export interface OwnerTestFeed {
  available: boolean;
  url: string | null;
  items: { id: string; title: string; seconds: number; at: string }[];
}
export const testFeedApi = {
  get: () => call<OwnerTestFeed>("/api/team/test-feed"),
};
/** One-tap adds: Apple Podcasts follows a podcasts:// link; Overcast takes the feed in its add URL. */
export const appleLink = (url: string) => url.replace(/^https:\/\//, "podcasts://");
export const overcastLink = (url: string) => `overcast://x-callback-url/add?url=${encodeURIComponent(url)}`;

export const podcastApi = {
  plan: (from?: string) => call<PodcastPlan | { available: false }>(`/api/team/podcast${from ? `?from=${encodeURIComponent(from)}` : ""}`),
  save: (week_start: string, field: "greeting" | "notes" | "farewell", value: string) => call<{ saved: boolean }>("/api/team/podcast/week", { week_start, [field]: value }),
  ship: (week_start: string, day: PodcastDayKey) => call<{ shipped: { at: string; seconds: number; title: string } }>("/api/team/podcast/ship", { week_start, day }),
};

export interface BrowseMan { id: string; name: string }
export interface BrowseSermon {
  id: string;
  title: string;
  preacher: string;
  date: string | null;
  series: string;
  passage: string;
  blurb: string;
  audio: string | null;
  seconds: number | null;
}
export interface BrowseText { id: string; kind: "sermon" | "library"; title: string; author: string; blurb: string }
export interface BrowseCatalog {
  men: BrowseMan[];
  sermons: BrowseSermon[];
  texts: BrowseText[];
  term: string;
  sermons_ready: boolean;
  texts_ready: boolean;
}
export const browseApi = {
  catalog: (q?: string) => call<BrowseCatalog>(`/api/team/podcast/browse${q ? `?q=${encodeURIComponent(q)}` : ""}`),
};

/** Build your own: the pastor's instructions become a script he edits, then a private voiced draft. */
export interface ByoPieceNote { title: string; audience: string; targets: string }
export interface ByoDraft {
  id: string;
  title: string;
  seconds: number;
  words: number;
  made_at: string;
  for_label?: string | null;
  targets_label?: string | null;
  pieces?: ByoPieceNote[];
  feed_title?: string | null;
  sent_at?: string | null;
  test_sent_at?: string | null;
}
export interface ByoDemoCaps {
  voice_chars: number;
  voicings_per_visitor: number;
  voicings_per_day: number;
  scripts_per_visitor: number;
  /** This visitor's voicings left today, and the whole demo's. */
  voicings_left_mine: number;
  voicings_left_all: number;
}
export interface VoiceNoteBody {
  for?: { kind: "team" | "men"; person_ids?: string[] };
  targets?: { weeks?: string[]; once?: string };
  pieces?: { title: string; kind?: "team" | "men"; person_ids?: string[]; weeks?: string[]; once?: string }[];
}
export interface VoiceRundownBody {
  intro?: string;
  script?: string;
  another?: string;
  outro?: string;
  include_script?: boolean;
  pieces?: { key?: string; title: string; source?: "library" | "sermon" | "text" | "series"; audio?: string | null; segment_id?: string | null; blurb?: string; detail?: string }[];
}
export interface ByoView {
  voicing_ready: boolean;
  limits: { prompt_chars: number; script_words: number; scripts_per_day: number; voicings_per_day: number };
  scripts_left: number;
  voicings_left: number;
  drafts: ByoDraft[];
  demo?: ByoDemoCaps;
}
export const byoApi = {
  view: () => call<ByoView>("/api/team/podcast/byo"),
  script: (prompt: string) => call<{ script: string; words: number; model: string | null }>("/api/team/podcast/byo/script", { prompt }),
  voice: (script: string, note?: VoiceNoteBody, rundown?: VoiceRundownBody) => call<{ draft: ByoDraft }>("/api/team/podcast/byo/voice", { script, ...note, ...(rundown ? { rundown } : {}) }),
  send: (id: string) => call<{ sent: { id: string; title: string; seconds: number; at: string } }>("/api/team/podcast/byo/send", { id }),
  sendTest: (id: string) => call<{ sent: { id: string; title: string; seconds: number; at: string } }>("/api/team/podcast/byo/send-test", { id }),
  audioUrl: (id: string) => `/api/team/podcast/byo/audio/${encodeURIComponent(id)}`,
};

// ---------- Connectors. Tokens and pasted secrets stay on the server. ----------

export type ConnectorProvider = "ical" | "google-calendar" | "planning-center" | "elevenlabs";
export interface ElevenLabsVoice { id: string; name: string }
export interface ElevenLabsCredits {
  used: number;
  limit: number;
  left: number;
  tier: string | null;
  resets_at: string | null;
}
export interface ConnectorView {
  provider: ConnectorProvider;
  name: string;
  status: "needs_setup" | "not_connected" | "connected";
  account: string | null;
  connected_at: string | null;
  missing: string[];
  key_last4?: string | null;
  voice_id?: string | null;
  voice_name?: string | null;
  voices?: ElevenLabsVoice[];
  credits?: ElevenLabsCredits | null;
  credits_error?: string | null;
  feed_host?: string | null;
  feed_tail?: string | null;
  main?: boolean;
  last_refresh?: string | null;
  event_count?: number | null;
  last_error?: string | null;
}
export interface WeekCalendar {
  week_start: string;
  today: string;
  days: { date: string; label: string; events: { time: string | null; title: string; sources: ConnectorProvider[] }[] }[];
  sources: { provider: ConnectorProvider; name: string; status: "ok" | "reconnect" }[];
  updated_at: string;
  sample: boolean;
}
export const weekCalendar = (week_start: string) => call<WeekCalendar>(`/api/this-week/calendar?week_start=${encodeURIComponent(week_start)}`);

export const connectorApi = {
  list: () => call<{ connectors: ConnectorView[] }>("/api/connectors"),
  connect: (p: ConnectorProvider) => call<{ url: string }>(`/api/connectors/${p}/connect`, {}),
  connectElevenLabs: (api_key: string) => call<{ connected: boolean; key_last4: string; voice_id: string; voice_name: string }>("/api/connectors/elevenlabs/connect", { api_key }),
  connectIcal: (feed_url: string) => call<{ connected: boolean; feed_host: string; feed_tail: string; main: boolean; last_refresh?: string; event_count?: number }>("/api/connectors/ical/connect", { feed_url }),
  setIcalMain: (main: boolean) => call<{ main: boolean }>("/api/connectors/ical/main", { main }),
  refreshIcal: () => call<{ last_refresh: string; event_count: number; ok: boolean }>("/api/connectors/ical/refresh", {}),
  setElevenLabsVoice: (voice_id: string) => call<{ voice_id: string; voice_name: string }>("/api/connectors/elevenlabs/voice", { voice_id }),
  disconnect: (p: ConnectorProvider) => call<{ disconnected: boolean }>(`/api/connectors/${p}/disconnect`, {}),
  events: (p: ConnectorProvider, week_start: string) => call<{ lines: string[]; note: string | null }>(`/api/connectors/${p}/events?week_start=${encodeURIComponent(week_start)}`),
  testElevenLabsVoice: async (voice_id?: string): Promise<Blob> => {
    let response: Response;
    try {
      response = await fetch("/api/connectors/elevenlabs/test", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(voice_id ? { voice_id } : {}) });
    } catch {
      throw new ApiError(0, "Couldn't reach Two Hats. Check your connection and try again.");
    }
    if (!response.ok) {
      const data = (await response.json().catch(() => null)) as { error?: string } | null;
      throw new ApiError(response.status, data?.error ?? "Something went wrong. Please try again.");
    }
    return response.blob();
  },
};
