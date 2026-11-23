// AA Bot (phone and text line) settings, stored per church in twohats.bot_settings (bot 'aa').
// Every field is optional in storage; a missing value means today's behavior.
export const GREETING_STYLES = ["name_and_offer", "name_only", "plain"] as const;
export type GreetingStyle = (typeof GREETING_STYLES)[number];
export const LIVE_TOPIC_IDS = ["schedule", "phone", "address", "email", "birthday", "facts"] as const;
export type LiveTopic = (typeof LIVE_TOPIC_IDS)[number];

export interface ElderLine {
  calls: boolean;
  texts: boolean;
}

export interface AaSettings {
  greeting: GreetingStyle;
  pressOne: boolean;
  live: Record<LiveTopic, boolean>;
  photos: boolean;
  elders: Record<string, ElderLine>;
}

export const aaDefaults = (): AaSettings => ({
  greeting: "name_and_offer",
  pressOne: true,
  live: { schedule: true, phone: true, address: true, email: true, birthday: true, facts: true },
  photos: true,
  elders: {},
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Anything unknown or malformed falls back to the default, so a bad row never changes the line. */
export function normalizeAa(raw: unknown): AaSettings {
  const base = aaDefaults();
  if (!raw || typeof raw !== "object") return base;
  const value = raw as Record<string, unknown>;
  if (typeof value.greeting === "string" && (GREETING_STYLES as readonly string[]).includes(value.greeting)) base.greeting = value.greeting as GreetingStyle;
  if (typeof value.pressOne === "boolean") base.pressOne = value.pressOne;
  if (typeof value.photos === "boolean") base.photos = value.photos;
  const live = value.live && typeof value.live === "object" ? (value.live as Record<string, unknown>) : {};
  for (const topic of LIVE_TOPIC_IDS) if (typeof live[topic] === "boolean") base.live[topic] = live[topic] as boolean;
  const elders = value.elders && typeof value.elders === "object" ? (value.elders as Record<string, unknown>) : {};
  for (const [id, line] of Object.entries(elders).slice(0, 500)) {
    if (!UUID.test(id) || !line || typeof line !== "object") continue;
    const l = line as Record<string, unknown>;
    base.elders[id] = { calls: l.calls !== false, texts: l.texts !== false };
  }
  return base;
}

/** What one caller's line does: the church settings plus his own call and text switches. */
export interface CallerLine {
  greeting: GreetingStyle;
  pressOne: boolean;
  live: Record<LiveTopic, boolean>;
  photos: boolean;
  calls: boolean;
  texts: boolean;
}

export function callerLine(settings: AaSettings, personId: string | null): CallerLine {
  const mine = personId ? settings.elders[personId] : undefined;
  return { greeting: settings.greeting, pressOne: settings.pressOne, live: settings.live, photos: settings.photos, calls: mine?.calls ?? true, texts: mine?.texts ?? true };
}

/** One man on the line, as the dashboard shows him. */
export interface ElderRow {
  person_id: string;
  name: string;
  phone: string;
  email: string;
  calls: boolean;
  texts: boolean;
}

export interface AaBotView {
  church_id: string;
  sample: boolean;
  settings: AaSettings;
  elders: ElderRow[];
  updated_at: string | null;
}

export interface WebBotView {
  church_id: string;
  resources: Record<string, { enabled: boolean; level: string }> | null;
  updated_at: string | null;
}
