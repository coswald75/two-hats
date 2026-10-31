// Dates as a church reads them. A form's date-time field has no timezone, so these convert between
// it and an instant using the church's own, not the browser's.

const PARTS = { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" } as const;

function wallClock(instant: number, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, ...PARTS }).formatToParts(new Date(instant));
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}:${part("second")}`;
}

/** An instant in Central time, whatever the church's or browser's timezone: "Oct 31, 4:12 PM CT". */
export function centralTime(iso: string) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hourCycle: "h12" }).formatToParts(new Date(iso));
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${part("month")} ${part("day")}, ${part("hour")}:${part("minute")} ${part("dayPeriod")} CT`;
}

/** The value for a date-time field: "2026-11-02T08:00". */
export function isoToLocalInput(iso: string, timezone: string) {
  return wallClock(Date.parse(iso), timezone).slice(0, 16);
}

/** The instant a date-time field means in the church's timezone. */
export function localInputToIso(value: string, timezone: string) {
  const target = Date.parse(`${value}Z`);
  if (Number.isNaN(target)) throw new Error("That date and time isn't valid.");
  // Guess, see how far the guess reads from the target, and correct. The second pass settles it when
  // the first correction crosses a daylight-saving change.
  let instant = target;
  for (let pass = 0; pass < 2; pass++) {
    instant += target - Date.parse(`${wallClock(instant, timezone)}Z`);
  }
  return new Date(instant).toISOString();
}
