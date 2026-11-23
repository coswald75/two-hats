/** Event names only. A string is kept only when it is a short code, never a transcript, phone, pin, or key. */
export function logEvent(event: string, fields: Record<string, number | boolean | string> = {}): void {
  const safe: Record<string, number | boolean | string> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === "string") safe[key] = /^[a-z0-9_]{1,80}$/.test(value) ? value : "unknown";
    else safe[key] = value;
  }
  const line = JSON.stringify({ event, ...safe });
  if (event.endsWith("_failed") || event === "signature_rejected") console.error(line);
  else console.log(line);
}
