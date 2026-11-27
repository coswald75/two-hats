// Calendar link (iCal): a pasted subscribe URL, sealed like the other connector tokens.
// The Worker fetches and parses the feed. The full URL never goes back to the browser.

import { DEMO_CHURCH_ID } from "@two-hats/shared/seed";
import { serviceClient, supabaseConfigured } from "@two-hats/shared/supabase";
import type { Props } from "@two-hats/shared/identity";
import {
  aadOf,
  addDays,
  bumpCalendar,
  chicagoMidnight,
  ConnectorError,
  DISPLAY_TZ,
  missingFor,
  open,
  rowOf,
  seal,
  type CalEvent,
  type ConnectorEnv,
  type ConnectorSettings,
  type IcalSealed,
} from "./connectors";

const FRESH_SECONDS = 15 * 60;
const LAST_GOOD_SECONDS = 7 * 24 * 60 * 60;
const MAX_URL = 2_000;
const MAX_ICS = 1_500_000;
const MAX_OCCURRENCES = 400;
const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;

const freshKey = (churchId: string) => `th:ical-fresh:${churchId}`;
const lastGoodKey = (churchId: string) => `th:ical-last:${churchId}`;

const isDemoChurch = (env: ConnectorEnv, churchId: string) => {
  const fromEnv = env.DEMO_CHURCH_ID?.trim() ?? "";
  return churchId === DEMO_CHURCH_ID || (!!fromEnv && churchId === fromEnv);
};

export interface IcalCache {
  events: CalEvent[];
  fetched_at: string;
  event_count: number;
}

export const icalTail = (value: string) => value.replace(/[^A-Za-z0-9]/g, "").slice(-4) || "feed";

export function hostAndTail(url: URL): { host: string; tail: string } {
  if (url.pathname === "/api/demo/sample-calendar.ics") return { host: url.hostname, tail: "demo" };
  const last = url.pathname.split("/").filter(Boolean).pop() || url.hostname;
  const stem = last.replace(/\.(ics|ical|ifb)$/i, "");
  return { host: url.hostname, tail: icalTail(stem) };
}

/** webcal becomes https. Only http(s) are accepted. The token in the path stays in the URL. */
export function normalizeFeedUrl(raw: string): URL {
  const trimmed = raw.trim().replace(/^webcal:\/\//i, "https://");
  if (trimmed.length < 10 || trimmed.length > MAX_URL) throw new ConnectorError(400, "That link didn't look right. Check it and try again.");
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new ConnectorError(400, "That link didn't look right. Check it and try again.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new ConnectorError(400, "Use an https or webcal calendar link.");
  }
  if (url.username || url.password) throw new ConnectorError(400, "That link didn't look right. Check it and try again.");
  return url;
}

function isLoopback(host: string) {
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

function isPrivateHost(host: string) {
  if (isLoopback(host)) return true;
  if (host === "0.0.0.0" || host.endsWith(".local") || host.endsWith(".internal")) return true;
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  if (!m) return false;
  const a = Number(m[1]), b = Number(m[2]);
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

/** Demo may only use the sample feed (or a local stand-in in tests). Real churches may not fetch private hosts. */
export function assertFeedAllowed(env: ConnectorEnv, churchId: string, url: URL, requestOrigin?: string) {
  const samplePath = url.pathname === "/api/demo/sample-calendar.ics";
  if (isLoopback(url.hostname)) {
    if (url.protocol !== "http:" && url.protocol !== "https:") throw new ConnectorError(400, "That link didn't look right. Check it and try again.");
    return;
  }
  if (isDemoChurch(env, churchId)) {
    const same = !!requestOrigin && url.origin === requestOrigin && samplePath;
    if (!same) throw new ConnectorError(400, "The demo board uses a sample calendar, not a live feed.");
    return;
  }
  if (url.protocol !== "https:") throw new ConnectorError(400, "Use an https or webcal calendar link.");
  if (isPrivateHost(url.hostname)) throw new ConnectorError(400, "That link didn't look right. Check it and try again.");
}

// ---------- Dates ----------

const pad = (n: number) => String(n).padStart(2, "0");

/** Turn a civil time in a named zone into a UTC instant, without a TZ library. */
export function zonedToUtc(year: number, month: number, day: number, hour: number, minute: number, second: number, timeZone: string): Date {
  let utc = Date.UTC(year, month - 1, day, hour, minute, second);
  for (let i = 0; i < 3; i++) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(utc));
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
    const got = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
    utc += Date.UTC(year, month - 1, day, hour, minute, second) - got;
  }
  return new Date(utc);
}

function parseIcsDate(raw: string, params: Record<string, string>, defaultTz: string): { start: string; allDay: boolean } {
  const value = raw.trim();
  const tz = params.TZID || defaultTz;
  if (/^\d{8}$/.test(value) || params.VALUE === "DATE") {
    const day = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
    return { start: day, allDay: true };
  }
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/.exec(value);
  if (!m) throw new Error("bad date");
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]), h = Number(m[4]), mi = Number(m[5]), s = Number(m[6]);
  if (m[7] === "Z") return { start: new Date(Date.UTC(y, mo - 1, d, h, mi, s)).toISOString(), allDay: false };
  return { start: zonedToUtc(y, mo, d, h, mi, s, tz).toISOString(), allDay: false };
}

function dayOf(isoOrDay: string, allDay: boolean) {
  return allDay ? isoOrDay.slice(0, 10) : new Intl.DateTimeFormat("en-CA", { timeZone: DISPLAY_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(isoOrDay));
}

function addUtcDays(day: string, n: number) {
  return addDays(day, n);
}

function weekdayOfDay(day: string) {
  return WEEKDAYS[new Date(`${day}T12:00:00Z`).getUTCDay()]!;
}

function nthWeekdayOfMonth(year: number, month: number, week: number, wd: (typeof WEEKDAYS)[number]): string | null {
  if (week < 0) {
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    for (let d = last; d >= 1; d--) {
      const day = `${year}-${pad(month)}-${pad(d)}`;
      if (weekdayOfDay(day) === wd) {
        week += 1;
        if (week === 0) return day;
      }
    }
    return null;
  }
  let seen = 0;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  for (let d = 1; d <= last; d++) {
    const day = `${year}-${pad(month)}-${pad(d)}`;
    if (weekdayOfDay(day) === wd) {
      seen += 1;
      if (seen === week) return day;
    }
  }
  return null;
}

// ---------- ICS parse ----------

interface RawEvent {
  title: string;
  start: string;
  allDay: boolean;
  end?: string;
  endAllDay?: boolean;
  rrule?: string;
  exdates: string[];
  recurrenceId?: string;
}

function unfold(text: string) {
  return text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "");
}

function parseLine(line: string): { name: string; params: Record<string, string>; value: string } | null {
  const split = line.indexOf(":");
  if (split < 1) return null;
  const left = line.slice(0, split);
  const value = line.slice(split + 1);
  const [name, ...rest] = left.split(";");
  const params: Record<string, string> = {};
  for (const part of rest) {
    const eq = part.indexOf("=");
    if (eq > 0) params[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name: (name ?? "").toUpperCase(), params, value };
}

function unescapeText(value: string) {
  return value.replace(/\\n/gi, "\n").replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\\\/g, "\\").trim();
}

function parseRrule(raw: string) {
  const out: Record<string, string> = {};
  for (const part of raw.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0) out[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1);
  }
  return out;
}

function exdateKey(start: string, allDay: boolean) {
  return allDay ? start.slice(0, 10) : start;
}

function shiftLike(start: string, allDay: boolean, newDay: string): string {
  if (allDay) return newDay;
  const originalDay = dayOf(start, false);
  const diff = Date.parse(`${newDay}T12:00:00Z`) - Date.parse(`${originalDay}T12:00:00Z`);
  return new Date(Date.parse(start) + diff).toISOString();
}

function untilLimit(until: string | undefined, allDay: boolean, defaultTz: string): string | null {
  if (!until) return null;
  try {
    const parsed = parseIcsDate(until, until.length === 8 ? { VALUE: "DATE" } : {}, defaultTz);
    return parsed.allDay || allDay ? parsed.start.slice(0, 10) : parsed.start;
  } catch {
    return until;
  }
}

function expandEvent(ev: RawEvent, windowStart: string, windowEnd: string, defaultTz: string): CalEvent[] {
  const out: CalEvent[] = [];
  const excluded = new Set(ev.exdates);
  const push = (start: string, allDay: boolean, title: string) => {
    if (excluded.has(exdateKey(start, allDay))) return;
    const day = dayOf(start, allDay);
    const endDay = ev.end && ev.endAllDay ? ev.end.slice(0, 10) : null;
    if (allDay && endDay && endDay > addUtcDays(day, 1)) {
      // All-day DTEND is exclusive. Emit one entry for each day in the window.
      for (let d = day; d < endDay && d < windowEnd; d = addUtcDays(d, 1)) {
        if (d >= windowStart) out.push({ start: d, all_day: true, title });
      }
      return;
    }
    if (day >= windowEnd || (allDay ? day < windowStart : day < addUtcDays(windowStart, -1))) return;
    if (day >= windowStart && day < windowEnd) out.push({ start, all_day: allDay, title });
  };

  if (!ev.rrule) {
    push(ev.start, ev.allDay, ev.title);
    return out;
  }

  const rule = parseRrule(ev.rrule);
  const freq = (rule.FREQ || "DAILY").toUpperCase();
  const interval = Math.max(1, Number(rule.INTERVAL || 1) || 1);
  const count = rule.COUNT ? Math.min(MAX_OCCURRENCES, Math.max(1, Number(rule.COUNT) || 1)) : MAX_OCCURRENCES;
  const until = untilLimit(rule.UNTIL, ev.allDay, defaultTz);
  const byday = (rule.BYDAY || "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
  const bymonthday = (rule.BYMONTHDAY || "").split(",").map((s) => Number(s)).filter((n) => Number.isFinite(n) && n !== 0);

  const startDay = dayOf(ev.start, ev.allDay);
  const pastUntil = (start: string, allDay: boolean) => {
    if (!until) return false;
    if (allDay || until.length <= 10) return dayOf(start, allDay) > until.slice(0, 10);
    return start > until;
  };

  let emitted = 0;
  const seed = startDay;

  const emitDay = (day: string) => {
    if (day < startDay) return;
    const start = shiftLike(ev.start, ev.allDay, day);
    if (pastUntil(start, ev.allDay)) return;
    if (emitted >= count) return;
    const before = out.length;
    push(start, ev.allDay, ev.title);
    if (out.length > before) emitted += 1;
  };

  if (freq === "DAILY") {
    for (let i = 0, day = seed; i < MAX_OCCURRENCES && emitted < count && day < windowEnd; i++, day = addUtcDays(day, interval)) {
      if (until && day > until.slice(0, 10)) break;
      emitDay(day);
    }
  } else if (freq === "WEEKLY") {
    const days = byday.length ? byday.map((d) => d.slice(-2)).filter((d) => WEEKDAYS.includes(d as (typeof WEEKDAYS)[number])) : [weekdayOfDay(seed)];
    // Walk weeks from the week of DTSTART (Monday-based if WKST=MO, else Sunday).
    const wkst = (rule.WKST || "MO").toUpperCase();
    const wkstIdx = WEEKDAYS.indexOf(wkst as (typeof WEEKDAYS)[number]);
    const seedDate = new Date(`${seed}T12:00:00Z`);
    const seedWd = seedDate.getUTCDay();
    const offset = wkstIdx >= 0 ? (seedWd - wkstIdx + 7) % 7 : seedWd;
    let weekStart = addUtcDays(seed, -offset);
    for (let w = 0; w < MAX_OCCURRENCES && emitted < count; w++) {
      if (w > 0 && w % interval !== 0) {
        weekStart = addUtcDays(weekStart, 7);
        continue;
      }
      if (weekStart >= windowEnd) break;
      for (const wd of days) {
        const idx = WEEKDAYS.indexOf(wd as (typeof WEEKDAYS)[number]);
        const fromWkst = wkstIdx >= 0 ? (idx - wkstIdx + 7) % 7 : idx;
        const day = addUtcDays(weekStart, fromWkst);
        if (day >= windowEnd) continue;
        if (until && day > until.slice(0, 10)) continue;
        emitDay(day);
      }
      weekStart = addUtcDays(weekStart, 7);
      if (until && weekStart > until.slice(0, 10)) break;
    }
  } else if (freq === "MONTHLY") {
    const startParts = seed.split("-").map(Number);
    let year = startParts[0]!, month = startParts[1]!;
    for (let i = 0; i < MAX_OCCURRENCES && emitted < count; i++) {
      if (i > 0 && i % interval !== 0) {
        month += 1;
        if (month > 12) {
          month = 1;
          year += 1;
        }
        continue;
      }
      const days: string[] = [];
      if (bymonthday.length) {
        const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
        for (const n of bymonthday) {
          const d = n > 0 ? n : last + n + 1;
          if (d >= 1 && d <= last) days.push(`${year}-${pad(month)}-${pad(d)}`);
        }
      } else if (byday.length) {
        for (const token of byday) {
          const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(token);
          if (!m) continue;
          const nth = m[1] ? Number(m[1]) : 1;
          const found = nthWeekdayOfMonth(year, month, nth, m[2] as (typeof WEEKDAYS)[number]);
          if (found) days.push(found);
        }
      } else {
        const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
        const d = Math.min(Number(seed.slice(8, 10)), last);
        days.push(`${year}-${pad(month)}-${pad(d)}`);
      }
      for (const day of days) {
        if (day >= windowEnd) continue;
        if (until && day > until.slice(0, 10)) continue;
        emitDay(day);
      }
      month += 1;
      if (month > 12) {
        month = 1;
        year += 1;
      }
      if (`${year}-${pad(month)}-01` >= windowEnd) break;
    }
  } else if (freq === "YEARLY") {
    const startParts = seed.split("-").map(Number);
    for (let i = 0, year = startParts[0]!; i < MAX_OCCURRENCES && emitted < count; i++, year += interval) {
      const last = new Date(Date.UTC(year, startParts[1]!, 0)).getUTCDate();
      const d = Math.min(startParts[2]!, last);
      const day = `${year}-${pad(startParts[1]!)}-${pad(d)}`;
      if (day >= windowEnd) break;
      if (until && day > until.slice(0, 10)) break;
      emitDay(day);
    }
  } else {
    push(ev.start, ev.allDay, ev.title);
  }
  return out;
}

/** Parse a calendar feed into events that fall in [windowStart, windowEnd). Times are stored as ISO instants, all-day as YYYY-MM-DD. */
export function parseIcs(text: string, windowStart: string, windowEnd: string, defaultTz = DISPLAY_TZ): CalEvent[] {
  const events: RawEvent[] = [];
  let cur: Partial<RawEvent> & { paramsStart?: Record<string, string>; paramsEnd?: Record<string, string>; paramsEx?: Record<string, string>[]; rawStart?: string; rawEnd?: string } | null = null;
  for (const line of unfold(text).split("\n")) {
    const parsed = parseLine(line.trimEnd());
    if (!parsed) continue;
    if (parsed.name === "BEGIN" && parsed.value.toUpperCase() === "VEVENT") {
      cur = { exdates: [] };
      continue;
    }
    if (!cur) continue;
    if (parsed.name === "END" && parsed.value.toUpperCase() === "VEVENT") {
      if (cur.rawStart && cur.title) {
        try {
          const start = parseIcsDate(cur.rawStart, cur.paramsStart ?? {}, defaultTz);
          const end = cur.rawEnd ? parseIcsDate(cur.rawEnd, cur.paramsEnd ?? {}, defaultTz) : null;
          const exdates = (cur.paramsEx ?? []).map((p, i) => {
            const raw = (cur!.exdates as string[])[i] ?? "";
            try {
              const d = parseIcsDate(raw, p, defaultTz);
              return exdateKey(d.start, d.allDay);
            } catch {
              return raw;
            }
          });
          events.push({
            title: cur.title.slice(0, 200),
            start: start.start,
            allDay: start.allDay,
            end: end?.start,
            endAllDay: end?.allDay,
            rrule: cur.rrule,
            exdates,
            recurrenceId: cur.recurrenceId,
          });
        } catch {
          // Skip a malformed event; the rest of the feed can still be used.
        }
      }
      cur = null;
      continue;
    }
    if (parsed.name === "SUMMARY") cur.title = unescapeText(parsed.value);
    else if (parsed.name === "DTSTART") {
      cur.rawStart = parsed.value;
      cur.paramsStart = parsed.params;
    } else if (parsed.name === "DTEND") {
      cur.rawEnd = parsed.value;
      cur.paramsEnd = parsed.params;
    } else if (parsed.name === "RRULE") cur.rrule = parsed.value;
    else if (parsed.name === "EXDATE") {
      for (const part of parsed.value.split(",")) {
        (cur.exdates as string[]).push(part.trim());
        (cur.paramsEx ??= []).push(parsed.params);
      }
    } else if (parsed.name === "RECURRENCE-ID") {
      try {
        cur.recurrenceId = exdateKey(parseIcsDate(parsed.value, parsed.params, defaultTz).start, parsed.params.VALUE === "DATE" || /^\d{8}$/.test(parsed.value));
      } catch {
        cur.recurrenceId = parsed.value;
      }
    }
  }

  // RECURRENCE-ID rows replace that occurrence of the series with the same UID... we only have titles.
  // Treat a RECURRENCE-ID event as an exception date on any series with the same title, plus a one-off.
  const replacements = events.filter((e) => e.recurrenceId);
  for (const series of events) {
    if (series.recurrenceId || !series.rrule) continue;
    for (const rep of replacements) {
      if (rep.title === series.title && rep.recurrenceId) series.exdates.push(rep.recurrenceId);
    }
  }

  const seen = new Set<string>();
  const out: CalEvent[] = [];
  for (const ev of events) {
    for (const item of expandEvent(ev, windowStart, windowEnd, defaultTz)) {
      const key = `${item.all_day ? item.start : item.start}|${item.title}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
  }
  out.sort((a, b) => (a.all_day === b.all_day ? a.start.localeCompare(b.start) || a.title.localeCompare(b.title) : a.all_day ? -1 : 1) || a.title.localeCompare(b.title));
  return out;
}

export function sampleCalendarIcs(now = new Date(), timeZone = DISPLAY_TZ): string {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
  const monday = addDays(day, dow === 0 ? -6 : 1 - dow);
  const wed = addDays(monday, 2);
  const thu = addDays(monday, 3);
  const sat = addDays(monday, 5);
  const sun = addDays(monday, 6);
  const stamp = (d: string, hm: string) => `${d.replace(/-/g, "")}T${hm}`;
  const date = (d: string) => d.replace(/-/g, "");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Two Hats//Sample Calendar//EN",
    "CALSCALE:GREGORIAN",
    "X-WR-CALNAME:Sample Church Calendar",
    "BEGIN:VEVENT",
    `DTSTART;TZID=America/Chicago:${stamp(wed, "060000")}`,
    `DTEND;TZID=America/Chicago:${stamp(wed, "070000")}`,
    "SUMMARY:Men's prayer breakfast",
    "END:VEVENT",
    "BEGIN:VEVENT",
    `DTSTART;TZID=America/Chicago:${stamp(wed, "190000")}`,
    `DTEND;TZID=America/Chicago:${stamp(wed, "203000")}`,
    "SUMMARY:Midweek gathering",
    "END:VEVENT",
    "BEGIN:VEVENT",
    `DTSTART;VALUE=DATE:${date(thu)}`,
    `DTEND;VALUE=DATE:${date(addDays(thu, 1))}`,
    "SUMMARY:Church office closed",
    "END:VEVENT",
    "BEGIN:VEVENT",
    `DTSTART;TZID=America/Chicago:${stamp(sat, "080000")}`,
    `DTEND;TZID=America/Chicago:${stamp(sat, "110000")}`,
    "SUMMARY:Work morning at the church",
    "END:VEVENT",
    "BEGIN:VEVENT",
    `DTSTART;TZID=America/Chicago:${stamp(sun, "091500")}`,
    `DTEND;TZID=America/Chicago:${stamp(sun, "094500")}`,
    "SUMMARY:Prayer before the service",
    "END:VEVENT",
    "BEGIN:VEVENT",
    `DTSTART;TZID=America/Chicago:${stamp(sun, "100000")}`,
    `DTEND;TZID=America/Chicago:${stamp(sun, "113000")}`,
    "RRULE:FREQ=WEEKLY;BYDAY=SU",
    "SUMMARY:Sunday worship",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

export function sampleCalendarResponse(now = new Date()): Response {
  return new Response(sampleCalendarIcs(now), {
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex",
    },
  });
}

// ---------- Fetch and store ----------

interface LastGood { ics: string; fetched_at: string }

async function putLastGood(env: ConnectorEnv, churchId: string, ics: string, fetched_at: string) {
  if (!env.OAUTH_KV) return;
  const body: LastGood = { ics, fetched_at };
  await env.OAUTH_KV.put(lastGoodKey(churchId), JSON.stringify(body), { expirationTtl: LAST_GOOD_SECONDS });
}

async function getLastGood(env: ConnectorEnv, churchId: string): Promise<LastGood | null> {
  if (!env.OAUTH_KV) return null;
  const raw = await env.OAUTH_KV.get(lastGoodKey(churchId));
  if (!raw) return null;
  try {
    return JSON.parse(raw) as LastGood;
  } catch {
    return null;
  }
}

async function forgetIcalCache(env: ConnectorEnv, churchId: string) {
  if (!env.OAUTH_KV) return;
  await Promise.all([env.OAUTH_KV.delete(freshKey(churchId)), env.OAUTH_KV.delete(lastGoodKey(churchId))]);
}

async function fetchIcs(url: URL): Promise<string> {
  let response: Response;
  try {
    response = await fetch(url.toString(), {
      redirect: "follow",
      headers: { accept: "text/calendar, text/plain, */*", "user-agent": "Two Hats (https://two-hats-web.chris-386.workers.dev)" },
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    throw new ConnectorError(502, "Couldn't reach that calendar. Check the link and try again.");
  }
  if (response.status === 401 || response.status === 403) throw new ConnectorError(409, "That calendar link was refused. Copy a new subscribe link and try again.");
  if (!response.ok) throw new ConnectorError(502, "Couldn't reach that calendar. Check the link and try again.");
  const text = await response.text();
  if (text.length > MAX_ICS) throw new ConnectorError(400, "That calendar file was too large to use.");
  if (!/BEGIN:VCALENDAR/i.test(text)) throw new ConnectorError(400, "That link didn't look like a calendar feed.");
  return text;
}

function windowFor(weekStart: string) {
  return { start: weekStart, end: addDays(weekStart, 7) };
}

function countThisWeek(events: CalEvent[], weekStart: string) {
  const end = addDays(weekStart, 7);
  return events.filter((e) => {
    const day = dayOf(e.start, e.all_day);
    return day >= weekStart && day < end;
  }).length;
}

export function currentWeekStart(now = new Date(), timeZone = DISPLAY_TZ) {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
  return addDays(day, dow === 0 ? -6 : 1 - dow);
}

async function loadAndParse(env: ConnectorEnv, churchId: string, url: URL, weekStart: string): Promise<{ events: CalEvent[]; fetched_at: string; stale: boolean }> {
  const win = windowFor(weekStart);
  // Parse a wider window so Podcast Planning and the call line can see nearby weeks from the same fetch.
  const wideStart = addDays(weekStart, -7);
  const wideEnd = addDays(weekStart, 21);
  try {
    // The sample feed is generated here. A Worker cannot fetch its own workers.dev URL.
    const ics = url.pathname === "/api/demo/sample-calendar.ics" ? sampleCalendarIcs() : await fetchIcs(url);
    const fetched_at = new Date().toISOString();
    await putLastGood(env, churchId, ics, fetched_at);
    return { events: parseIcs(ics, wideStart, wideEnd).filter((e) => dayOf(e.start, e.all_day) >= win.start && dayOf(e.start, e.all_day) < addDays(weekStart, 21)), fetched_at, stale: false };
  } catch (error) {
    const last = await getLastGood(env, churchId);
    if (last) {
      return { events: parseIcs(last.ics, wideStart, wideEnd), fetched_at: last.fetched_at, stale: true };
    }
    throw error;
  }
}

async function feedUrlOf(env: ConnectorEnv, churchId: string): Promise<URL | null> {
  const row = await rowOf(env, churchId, "ical");
  if (!row) return null;
  const sealed = await open<IcalSealed>(env, row.token_sealed, aadOf(churchId, "ical"));
  if (!sealed.feed_url) return null;
  return normalizeFeedUrl(sealed.feed_url);
}

export async function icalIsMain(env: ConnectorEnv, churchId: string): Promise<boolean> {
  const row = await rowOf(env, churchId, "ical");
  if (!row) return false;
  const settings = (row.settings ?? {}) as ConnectorSettings;
  return settings.main !== false;
}

export async function readIcalEvents(env: ConnectorEnv, churchId: string, weekStart: string): Promise<{ events: CalEvent[]; ok: boolean; fetched_at: string }> {
  if (missingFor(env, "ical").length) throw new ConnectorError(501, "Calendar link isn't set up on this board yet.");
  const url = await feedUrlOf(env, churchId);
  if (!url) throw new ConnectorError(409, "Calendar link isn't connected.");
  const cached = env.OAUTH_KV ? await env.OAUTH_KV.get(freshKey(churchId)) : null;
  if (cached) {
    try {
      const hit = JSON.parse(cached) as IcalCache;
      const winEnd = addDays(weekStart, 7);
      return { events: (hit.events ?? []).filter((e) => {
        const day = dayOf(e.start, e.all_day);
        return day >= weekStart && day < winEnd;
      }), ok: true, fetched_at: hit.fetched_at };
    } catch {
      // Fall through and fetch again.
    }
  }
  const loaded = await loadAndParse(env, churchId, url, weekStart);
  const weekEvents = loaded.events.filter((e) => {
    const day = dayOf(e.start, e.all_day);
    return day >= weekStart && day < addDays(weekStart, 7);
  });
  if (!loaded.stale && env.OAUTH_KV) {
    const body: IcalCache = { events: loaded.events, fetched_at: loaded.fetched_at, event_count: countThisWeek(loaded.events, weekStart) };
    await env.OAUTH_KV.put(freshKey(churchId), JSON.stringify(body), { expirationTtl: FRESH_SECONDS });
  }
  if (!loaded.stale) {
    const row = await rowOf(env, churchId, "ical");
    const settings: ConnectorSettings = {
      ...(row?.settings ?? {}),
      last_refresh: loaded.fetched_at,
      event_count: countThisWeek(loaded.events, currentWeekStart()),
      last_good_at: loaded.fetched_at,
      last_error: null,
    };
    await serviceClient(env).from("connectors").update({ settings }).eq("church_id", churchId).eq("provider", "ical");
  } else {
    const row = await rowOf(env, churchId, "ical");
    const settings: ConnectorSettings = { ...(row?.settings ?? {}), last_error: "Couldn't refresh." };
    await serviceClient(env).from("connectors").update({ settings }).eq("church_id", churchId).eq("provider", "ical");
  }
  return { events: weekEvents, ok: !loaded.stale, fetched_at: loaded.fetched_at };
}

async function needReady(env: ConnectorEnv) {
  const missing = missingFor(env, "ical");
  if (missing.length) throw new ConnectorError(501, "Calendar link isn't set up on this board yet.");
}

export async function saveIcalUrl(env: ConnectorEnv, props: Props, rawUrl: string, requestOrigin?: string) {
  await needReady(env);
  const url = normalizeFeedUrl(rawUrl);
  assertFeedAllowed(env, props.church_id, url, requestOrigin);
  const weekStart = currentWeekStart();
  let loaded: { events: CalEvent[]; fetched_at: string; stale: boolean };
  try {
    loaded = await loadAndParse(env, props.church_id, url, weekStart);
  } catch (error) {
    if (error instanceof ConnectorError) throw error;
    throw new ConnectorError(502, "Couldn't reach that calendar. Check the link and try again.");
  }
  if (loaded.stale) throw new ConnectorError(502, "Couldn't reach that calendar. Check the link and try again.");
  const { host, tail } = hostAndTail(url);
  const existing = await rowOf(env, props.church_id, "ical");
  const prior = (existing?.settings ?? {}) as ConnectorSettings;
  const settings: ConnectorSettings = {
    feed_host: host,
    feed_tail: tail,
    main: prior.main !== false,
    last_refresh: loaded.fetched_at,
    event_count: countThisWeek(loaded.events, weekStart),
    last_good_at: loaded.fetched_at,
    last_error: null,
  };
  const token_sealed = await seal(env, { feed_url: url.toString() } satisfies IcalSealed, aadOf(props.church_id, "ical"));
  const { error } = await serviceClient(env).from("connectors").upsert(
    {
      church_id: props.church_id,
      provider: "ical",
      account_label: host,
      token_sealed,
      settings,
      connected_at: new Date().toISOString(),
      connected_by: /^[0-9a-f-]{36}$/i.test(props.person_id ?? "") ? props.person_id : null,
    },
    { onConflict: "church_id,provider" },
  );
  if (error) throw new Error(`Connector save failed (${error.code}).`);
  if (env.OAUTH_KV) {
    const body: IcalCache = { events: loaded.events, fetched_at: loaded.fetched_at, event_count: settings.event_count ?? 0 };
    await env.OAUTH_KV.put(freshKey(props.church_id), JSON.stringify(body), { expirationTtl: FRESH_SECONDS });
  }
  await bumpCalendar(env, props.church_id);
  return {
    connected: true,
    provider: "ical" as const,
    feed_host: host,
    feed_tail: tail,
    main: settings.main !== false,
    last_refresh: settings.last_refresh,
    event_count: settings.event_count,
  };
}

export async function setIcalMain(env: ConnectorEnv, props: Props, main: boolean) {
  await needReady(env);
  const row = await rowOf(env, props.church_id, "ical");
  if (!row) throw new ConnectorError(409, "Calendar link isn't connected.");
  const settings: ConnectorSettings = { ...(row.settings ?? {}), main: !!main };
  const { error } = await serviceClient(env).from("connectors").update({ settings }).eq("church_id", props.church_id).eq("provider", "ical");
  if (error) throw new Error(`Connector update failed (${error.code}).`);
  await bumpCalendar(env, props.church_id);
  return { main: settings.main };
}

export async function refreshIcal(env: ConnectorEnv, props: Props) {
  await needReady(env);
  if (env.OAUTH_KV) await env.OAUTH_KV.delete(freshKey(props.church_id));
  const weekStart = currentWeekStart();
  const read = await readIcalEvents(env, props.church_id, weekStart);
  await bumpCalendar(env, props.church_id);
  const row = await rowOf(env, props.church_id, "ical");
  const settings = (row?.settings ?? {}) as ConnectorSettings;
  return {
    last_refresh: read.fetched_at,
    event_count: settings.event_count ?? read.events.length,
    ok: read.ok,
  };
}

export async function forgetIcal(env: ConnectorEnv, churchId: string) {
  await forgetIcalCache(env, churchId);
}

export async function decorateIcal(env: ConnectorEnv, props: Props, list: { connectors: Array<Record<string, unknown>> }) {
  const card = list.connectors.find((c) => c.provider === "ical") as
    | (Record<string, unknown> & { status?: string })
    | undefined;
  if (!card || card.status !== "connected") return list;
  const row = supabaseConfigured(env) ? await rowOf(env, props.church_id, "ical") : null;
  const settings = (row?.settings ?? {}) as ConnectorSettings;
  card.feed_host = settings.feed_host ?? row?.account_label ?? null;
  card.feed_tail = settings.feed_tail ?? null;
  card.main = settings.main !== false;
  card.last_refresh = settings.last_refresh ?? null;
  card.event_count = settings.event_count ?? null;
  card.last_error = settings.last_error ?? null;
  return list;
}

export function spokenCalendar(events: CalEvent[], weekStart: string): string {
  if (!events.length) return "Nothing is on the church calendar this week.";
  const lines = events.map((e) => {
    if (e.all_day) {
      const label = new Date(`${e.start.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" });
      return `${label}, all day, ${e.title}`;
    }
    const label = new Date(e.start).toLocaleString("en-US", { weekday: "long", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: DISPLAY_TZ });
    return `${label}, ${e.title}`;
  });
  // Read aloud and shown in the preview: "the week of November 23", not "2026-11-23".
  const week = new Date(`${weekStart}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
  return `On the church calendar for the week of ${week}: ${lines.join("; ")}.`;
}

export async function internalCalendar(env: ConnectorEnv, churchId: string, weekStart: string): Promise<{ spoken: string; event_count: number; ok: boolean; week_start: string }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) weekStart = currentWeekStart();
  if (missingFor(env, "ical").length) return { spoken: "No church calendar is connected.", event_count: 0, ok: true, week_start: weekStart };
  const row = await rowOf(env, churchId, "ical");
  if (!row) return { spoken: "No church calendar is connected.", event_count: 0, ok: true, week_start: weekStart };
  try {
    const read = await readIcalEvents(env, churchId, weekStart);
    return { spoken: spokenCalendar(read.events, weekStart), event_count: read.events.length, ok: read.ok, week_start: weekStart };
  } catch {
    return { spoken: "The church calendar couldn't be read just now.", event_count: 0, ok: false, week_start: weekStart };
  }
}
