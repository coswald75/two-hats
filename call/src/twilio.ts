// Twilio voice signature: HMAC-SHA1 of the exact URL plus the sorted POST params,
// compared in constant time. https://www.twilio.com/docs/usage/security#validating-requests

const encoder = new TextEncoder();

/** URL + each param name and value, names sorted, with no separators. */
export function signaturePayload(url: string, params: URLSearchParams): string {
  const names = [...new Set(params.keys())].sort();
  let data = url;
  for (const name of names) {
    for (const value of params.getAll(name)) data += name + value;
  }
  return data;
}

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary);
}

export async function computeTwilioSignature(authToken: string, url: string, params: URLSearchParams): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(authToken), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(signaturePayload(url, params)));
  return base64(new Uint8Array(mac));
}

/** Hash both strings first so a length mismatch cannot cut the comparison short. */
async function signaturesMatch(provided: string, expected: string): Promise<boolean> {
  const [left, right] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(provided)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const a = new Uint8Array(left);
  const b = new Uint8Array(right);
  const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (x: BufferSource, y: BufferSource) => boolean };
  if (typeof subtle.timingSafeEqual === "function") return subtle.timingSafeEqual(a, b);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

export async function twilioSignatureValid(authToken: string, url: string, params: URLSearchParams, provided: string | null): Promise<boolean> {
  if (!authToken || !provided) return false;
  const expected = await computeTwilioSignature(authToken, url, params);
  return signaturesMatch(provided, expected);
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

const VOICE = "Polly.Joanna";

export function say(text: string): string {
  return `<Say voice="${VOICE}">${escapeXml(text)}</Say>`;
}

export function twimlDocument(inner: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`;
}

export function twimlResponse(xml: string, status = 200): Response {
  return new Response(xml, { status, headers: { "content-type": "text/xml; charset=utf-8" } });
}

/** The Gather callback. The query is part of the URL Twilio will sign on the way back. */
export function gatherAction(requestUrl: string): string {
  const url = new URL(requestUrl);
  return `${url.origin}/voice?step=heard`;
}
