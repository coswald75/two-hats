// Church information for the phone and text agent. Public reads mirror ProvBot's chat
// function (faq_content, bot_recent_sermons, bot_topics, availability_slots) and never
// write ProvBot's tables. CRM dates (upcoming_dates) are always scoped to one church.
import type { Env } from "../env.ts";
import { spokenText } from "./speak.ts";

/** ProvBot's data belongs to Providence. Override with PROVBOT_CHURCH_ID. */
export const PROVIDENCE_CHURCH_ID = "62f1aae3-b639-4a6e-9ada-358dbdff774e";
export const ANNOUNCEMENT_MAX = 600;
const TZ = "America/Chicago";
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

export interface ScheduleItem {
  title: string;
  date: string; // YYYY-MM-DD
}

export interface UpcomingDate {
  kind: "birthday" | "anniversary" | "follow_up";
  name: string;
  date: string; // YYYY-MM-DD, this year's occurrence
}

/** Short facts loaded when the call starts, so calendar and service times can be answered at once. */
export interface CallFacts {
  calendar: string | null;
  serviceTimes: string | null;
}

const INFO_TOPICS: { keys: string[]; slugs: string[] }[] = [
  { keys: ["service", "sunday", "worship", "time", "times", "hour"], slugs: ["service-times"] },
  { keys: ["location", "address", "where", "park", "parking", "map", "building"], slugs: ["location"] },
  { keys: ["kid", "child", "nursery", "youth"], slugs: ["kids"] },
  { keys: ["belief", "doctrine", "faith", "we believe"], slugs: ["beliefs"] },
  { keys: ["giving", "give", "tithe", "offering"], slugs: ["giving"] },
  { keys: ["leader", "pastor", "elder", "staff"], slugs: ["leadership"] },
  { keys: ["contact", "email", "phone", "office"], slugs: ["contact"] },
  { keys: ["group", "community", "small group"], slugs: ["groups", "community"] },
  { keys: ["ministr", "serve"], slugs: ["ministries"] },
  { keys: ["expect", "visit", "first time", "new"], slugs: ["what-to-expect"] },
];

export function slugsForInfoTopic(topic: string): string[] {
  const t = topic.trim().toLowerCase();
  if (!t) return [];
  const slugs = new Set<string>();
  for (const row of INFO_TOPICS) {
    if (row.keys.some((key) => t.includes(key))) row.slugs.forEach((slug) => slugs.add(slug));
  }
  return [...slugs];
}

export function spokenFacts(facts: CallFacts | null | undefined): string {
  if (!facts) return "";
  const lines = [];
  if (facts.serviceTimes) lines.push(`Service times: ${facts.serviceTimes}`);
  if (facts.calendar) lines.push(`This week's calendar: ${facts.calendar}`);
  return lines.join(" ");
}

function origin(url: string | undefined): string {
  return (url ?? "").trim().replace(/\/+$/, "");
}

export function provbotChurchId(env: Pick<Env, "PROVBOT_CHURCH_ID">): string {
  return env.PROVBOT_CHURCH_ID?.trim() || PROVIDENCE_CHURCH_ID;
}

/** Calendar date in Chicago as YYYY-MM-DD. */
export function chicagoDate(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function speakDay(iso: string): string {
  const date = new Date(`${iso}T12:00:00Z`);
  return new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(date);
}

/** Markdown and links out, dashes to commas, network name out. Safe to speak. */
export function plainText(text: string): string {
  return spokenText(
    text
      .replace(/\*\*|__|`/g, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/^#+\s*/gm, "")
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/sovereign\s+grace\s+churches/gi, "our family of churches"),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Events from ProvBot's announcements FAQ: "- **Title** — Weekday, Month D." Past items are dropped. */
export function parseAnnouncementEvents(body: string, today: string): ScheduleItem[] {
  const items: ScheduleItem[] = [];
  const year = Number(today.slice(0, 4));
  const line = /\*\*(.+?)\*\*\s*[\u2014\u2013-]+\s*(?:[A-Za-z]+day,?\s+)?([A-Za-z]+)\s+(\d{1,2})/g;
  for (const match of body.matchAll(line)) {
    const month = MONTHS.indexOf(match[2]!.toLowerCase());
    const day = Number(match[3]);
    if (month < 0 || !day || day > 31) continue;
    let date = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    // Lists have no year. Far behind means next year (January items read in December);
    // far ahead means last year (December items read in January).
    if (date < addDays(today, -60)) date = `${year + 1}${date.slice(4)}`;
    else if (date > addDays(today, 300)) date = `${year - 1}${date.slice(4)}`;
    if (date < today) continue;
    items.push({ title: plainText(match[1]!).replace(/\s*\(([^)]+)\)/g, ", $1"), date });
  }
  return items.sort((a, b) => a.date.localeCompare(b.date));
}

export function serviceTimeLine(body: string | null | undefined): string | null {
  if (!body) return null;
  const match = /(\d{1,2}):(\d{2})\s*([AP])\.?M\.?/i.exec(body);
  if (!match) return null;
  const time = match[2] === "00" ? `${Number(match[1])}` : `${Number(match[1])}:${match[2]}`;
  return `Sunday worship is at ${time} ${match[3]!.toUpperCase()}M.`;
}

/** About twenty seconds spoken: up to three events and the service time. */
export function buildAnnouncement(events: ScheduleItem[], serviceLine: string | null, churchShort = "Providence"): string {
  const picked = events.slice(0, 3).map((item) => `${item.title} on ${speakDay(item.date)}`);
  const parts: string[] = [];
  if (picked.length === 1) parts.push(`Coming up at ${churchShort}: ${picked[0]}.`);
  else if (picked.length > 1) parts.push(`Coming up at ${churchShort}: ${picked.slice(0, -1).join("; ")}; and ${picked[picked.length - 1]}.`);
  if (serviceLine) parts.push(serviceLine);
  return spokenText(parts.join(" "));
}

export function cleanAnnouncement(body: unknown): string | null {
  if (typeof body !== "string") return null;
  const text = plainText(body).replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.slice(0, ANNOUNCEMENT_MAX);
}

export interface Announcement {
  /** What the caller hears. Empty when there is nothing to say. */
  spoken: string;
  /** "dashboard" when a leader wrote it, "provbot" when built from ProvBot. */
  source: "dashboard" | "provbot" | "none";
  body: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

export class ChurchInfo {
  env: Env;
  fetchImpl: typeof fetch;
  now: () => Date;

  constructor(env: Env, fetchImpl: typeof fetch = fetch, now: () => Date = () => new Date()) {
    this.env = env;
    // Called as a free function: a Workers fetch called as this.fetchImpl() throws Illegal invocation.
    this.fetchImpl = (input: RequestInfo | URL, init?: RequestInit) => fetchImpl(input, init);
    this.now = now;
  }

  configured(): boolean {
    return Boolean(origin(this.env.SUPABASE_URL) && this.env.SUPABASE_AGENT_KEY);
  }

  private async rest(profile: "twohats" | "public" | "scheduler", path: string, init: RequestInit = {}, timeoutMs = 6_000): Promise<unknown> {
    if (!this.configured()) throw new Error("not_configured");
    const key = this.env.SUPABASE_AGENT_KEY ?? "";
    const headers: Record<string, string> = { apikey: key, authorization: `Bearer ${key}`, accept: "application/json", "content-type": "application/json" };
    if (profile !== "public") {
      headers["accept-profile"] = profile;
      headers["content-profile"] = profile;
    }
    const response = await this.fetchImpl(`${origin(this.env.SUPABASE_URL)}${path}`, {
      ...init,
      headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`http_${response.status}`);
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }

  private isProvbot(churchId: string | null): boolean {
    return !churchId || churchId === provbotChurchId(this.env);
  }

  async faq(slugs?: string[]): Promise<{ slug: string; title: string; body: string }[]> {
    const filter = slugs?.length ? `&slug=in.(${slugs.map(encodeURIComponent).join(",")})` : "";
    const rows = (await this.rest("public", `/rest/v1/faq_content?select=slug,title,body${filter}&order=slug`)) as
      | { slug?: string; title?: string; body?: string }[]
      | null;
    return (rows ?? []).filter((row) => row.slug && row.body).map((row) => ({ slug: row.slug!, title: row.title ?? row.slug!, body: row.body! }));
  }

  async events(churchId: string | null): Promise<ScheduleItem[]> {
    if (!this.isProvbot(churchId)) return [];
    const rows = await this.faq(["announcements"]);
    return rows[0] ? parseAnnouncementEvents(rows[0].body, chicagoDate(this.now())) : [];
  }

  async autoAnnouncement(churchId: string | null): Promise<string> {
    if (!this.isProvbot(churchId)) return "";
    const rows = await this.faq(["announcements", "service-times"]);
    const today = chicagoDate(this.now());
    const announcements = rows.find((row) => row.slug === "announcements");
    const service = rows.find((row) => row.slug === "service-times");
    return buildAnnouncement(announcements ? parseAnnouncementEvents(announcements.body, today) : [], serviceTimeLine(service?.body));
  }

  async announcement(churchId: string | null): Promise<Announcement> {
    const id = churchId || provbotChurchId(this.env);
    const rows = (await this.rest("twohats", `/rest/v1/call_announcements?church_id=eq.${encodeURIComponent(id)}&select=body,updated_at,updated_by&limit=1`)) as
      | { body?: string | null; updated_at?: string | null; updated_by?: string | null }[]
      | null;
    const row = rows?.[0];
    const body = cleanAnnouncement(row?.body);
    const meta = { body, updatedAt: row?.updated_at ?? null, updatedBy: row?.updated_by ?? null };
    if (body) return { spoken: body, source: "dashboard", ...meta };
    const auto = await this.autoAnnouncement(id);
    return { spoken: auto, source: auto ? "provbot" : "none", ...meta };
  }

  /** Leader edit from the dashboard. An empty body goes back to the ProvBot schedule. */
  async setAnnouncement(churchId: string, body: string | null, updatedBy: string): Promise<void> {
    await this.rest("twohats", "/rest/v1/call_announcements?on_conflict=church_id", {
      method: "POST",
      headers: { prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ church_id: churchId, body: cleanAnnouncement(body), updated_at: new Date().toISOString(), updated_by: updatedBy.slice(0, 120) }),
    });
  }

  async churchInfo(topic?: string): Promise<string> {
    const slugs = slugsForInfoTopic(topic ?? "");
    if (!slugs.length) {
      return "Ask which fact he needs: service times, location, kids, beliefs, or giving. Do not list everything.";
    }
    const rows = await this.faq(slugs);
    if (!rows.length) return "That fact is not on file. You can offer service times, location, kids, beliefs, or giving.";
    return plainText(rows.map((row) => `${row.title}: ${row.body}`).join(" ")).slice(0, 1_200);
  }

  /** Calendar and service times for this church, fetched together at the start of a call. */
  async prefetch(churchId: string | null): Promise<CallFacts> {
    const [calendar, serviceTimes] = await Promise.all([
      this.calendarWeek(churchId, 2_500).catch(() => null),
      this.serviceTimes().catch(() => null),
    ]);
    return { calendar, serviceTimes };
  }

  /** The church's main calendar for this week, from the board's sealed calendar link. */
  async calendarWeek(churchId: string | null, timeoutMs = 8_000): Promise<string | null> {
    if (!churchId) return null;
    const token = this.env.ANNOUNCE_TOKEN?.trim();
    const binding = this.env.WEB_WORKER;
    const origin = (this.env.WEB_WORKER_URL?.trim() || "https://two-hats-web.internal").replace(/\/+$/, "");
    if (!token || (!binding && !this.env.WEB_WORKER_URL?.trim())) return null;
    const go = (url: string, init: RequestInit) => (binding ? binding.fetch(url, init) : this.fetchImpl(url, init));
    try {
      const response = await go(`${origin}/api/internal/calendar?church_id=${encodeURIComponent(churchId)}`, {
        headers: { authorization: `Bearer ${token}`, accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) return null;
      const data = (await response.json()) as { spoken?: string; event_count?: number };
      return data.spoken?.trim() || null;
    } catch {
      return null;
    }
  }

  /** What's coming up: the main calendar, the pastors' announcement, or the ProvBot schedule. */
  async schedule(churchId: string | null): Promise<string> {
    const current = await this.announcement(churchId);
    const calendar = await this.calendarWeek(churchId);
    if (calendar && calendar !== "No church calendar is connected." && calendar !== "The church calendar couldn't be read just now.") {
      const extra = current.spoken
        ? current.source === "dashboard"
          ? ` Also mention the pastors' announcement, in one sentence: ${current.spoken}`
          : ""
        : "";
      return `Read the church calendar to him, in one or two sentences, at most four items: ${calendar}${extra}`;
    }
    if (!current.spoken) return "No upcoming events are on file. Say so in one line.";
    const label = current.source === "dashboard" ? "The pastors' announcement" : "Coming up, from the church schedule";
    return `${label}. Say it in one or two sentences, at most three items: ${current.spoken}`;
  }

  private async serviceTimes(): Promise<string | null> {
    const rows = await this.faq(["service-times", "location"]);
    return rows.length ? plainText(rows.map((row) => row.body).join(" ")).replace(/\s+/g, " ") : null;
  }

  async recentSermons(limit: number): Promise<string> {
    const rows = (await this.rest("public", "/rest/v1/rpc/bot_recent_sermons", {
      method: "POST",
      body: JSON.stringify({ p_limit: Math.min(Math.max(Math.trunc(limit) || 5, 1), 8) }),
    })) as { title?: string; ref_date?: string | null; series_name?: string | null; author?: string | null; preacher?: string | null }[] | null;
    if (!rows?.length) return "No recent sermons were found. Say so.";
    return spokenText(
      "Most recent sermons, newest first: " +
        rows
          .filter((row) => row.title)
          .map((row) => {
            const by = row.preacher || row.author;
            return `${row.title}${row.ref_date ? `, ${row.ref_date}` : ""}${row.series_name ? `, series ${row.series_name}` : ""}${by ? `, ${by}` : ""}`;
          })
          .join("; ") +
        ".",
    );
  }

  async topic(slug: string): Promise<string> {
    const clean = slug.toLowerCase().replace(/[^a-z-]/g, "");
    if (!clean) return "Ask which topic he means.";
    const rows = (await this.rest("public", `/rest/v1/bot_topics?slug=eq.${encodeURIComponent(clean)}&select=title,body&limit=1`)) as
      | { title?: string; body?: string | null }[]
      | null;
    const row = rows?.[0];
    if (!row?.body) return "That teaching page is not available right now. Offer search_teaching instead.";
    return `The church's own teaching on ${row.title ?? clean}. Summarize briefly: ${plainText(row.body).slice(0, 3_000)}`;
  }

  async openSlots(days: number): Promise<string> {
    const from = this.now();
    const until = new Date(from.getTime() + Math.min(Math.max(days || 14, 1), 60) * 86_400_000);
    const rows = (await this.rest(
      "public",
      `/rest/v1/availability_slots?status=eq.open&starts_at=gte.${encodeURIComponent(from.toISOString())}&starts_at=lte.${encodeURIComponent(until.toISOString())}&select=starts_at,ends_at&order=starts_at&limit=12`,
    )) as { starts_at?: string; ends_at?: string }[] | null;
    if (!rows?.length) return "No open meeting windows are on the pastor's calendar right now. Say so.";
    const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, ...opts }).format(new Date(iso));
    return (
      "Open windows to meet with a pastor (Central time). You cannot book them; a pastor confirms. " +
      rows
        .filter((row) => row.starts_at && row.ends_at)
        .map((row) => `${fmt(row.starts_at!, { weekday: "long", month: "long", day: "numeric" })}, ${fmt(row.starts_at!, { hour: "numeric", minute: "2-digit" })} to ${fmt(row.ends_at!, { hour: "numeric", minute: "2-digit" })}`)
        .join("; ") +
      "."
    );
  }

  /** Birthdays, anniversaries, and follow-ups in the caller's church, next N days. */
  async upcomingDates(churchId: string, days: number): Promise<UpcomingDate[]> {
    const span = Math.min(Math.max(Math.trunc(days) || 14, 1), 90);
    const today = chicagoDate(this.now());
    const end = addDays(today, span);
    const church = encodeURIComponent(churchId);
    const [people, households] = await Promise.all([
      this.rest("twohats", `/rest/v1/people?church_id=eq.${church}&or=(birthday.not.is.null,next_follow_up.not.is.null)&select=first_name,last_name,birthday,next_follow_up&limit=2000`) as Promise<
        { first_name?: string | null; last_name?: string | null; birthday?: string | null; next_follow_up?: string | null }[] | null
      >,
      this.rest("twohats", `/rest/v1/households?church_id=eq.${church}&or=(anniversary.not.is.null,next_follow_up.not.is.null)&select=name,anniversary,next_follow_up&limit=2000`) as Promise<
        { name?: string | null; anniversary?: string | null; next_follow_up?: string | null }[] | null
      >,
    ]);
    const out: UpcomingDate[] = [];
    const next = (iso: string | null | undefined): string | null => {
      if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return null;
      const md = iso.slice(5, 10);
      for (const year of [Number(today.slice(0, 4)), Number(today.slice(0, 4)) + 1]) {
        const date = `${year}-${md}`;
        if (date >= today && date <= end) return date;
      }
      return null;
    };
    const within = (iso: string | null | undefined) => (iso && iso.slice(0, 10) >= today && iso.slice(0, 10) <= end ? iso.slice(0, 10) : null);
    for (const person of people ?? []) {
      const name = `${person.first_name ?? ""} ${person.last_name ?? ""}`.trim();
      if (!name) continue;
      const birthday = next(person.birthday);
      if (birthday) out.push({ kind: "birthday", name, date: birthday });
      const follow = within(person.next_follow_up);
      if (follow) out.push({ kind: "follow_up", name, date: follow });
    }
    for (const household of households ?? []) {
      const name = household.name?.trim();
      if (!name) continue;
      const anniversary = next(household.anniversary);
      if (anniversary) out.push({ kind: "anniversary", name, date: anniversary });
      const follow = within(household.next_follow_up);
      if (follow) out.push({ kind: "follow_up", name, date: follow });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  }
}

export function createChurchInfo(env: Env, fetchImpl: typeof fetch = fetch, now: () => Date = () => new Date()): ChurchInfo {
  return new ChurchInfo(env, fetchImpl, now);
}
