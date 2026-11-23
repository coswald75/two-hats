// Optional 4-digit PIN. The stored form is pbkdf2-sha256$iterations$salt$hash.
// The digits are never logged and never given to the model.

const encoder = new TextEncoder();
const ITERATIONS = 100_000;

function b64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary);
}

function fromB64(value: string): Uint8Array | null {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left[i]! ^ right[i]!;
  return diff === 0;
}

export function isPin(value: string): boolean {
  return /^\d{4}$/.test(value);
}

export async function hashPin(pin: string, salt = crypto.getRandomValues(new Uint8Array(16))): Promise<string> {
  if (!isPin(pin)) throw new Error("pin_format");
  const bits = await derive(pin, salt, ITERATIONS);
  return `pbkdf2-sha256$${ITERATIONS}$${b64(salt)}$${b64(bits)}`;
}

async function derive(pin: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, key, 256);
  return new Uint8Array(bits);
}

/** False for a missing hash, a bad pin, or a hash this worker did not write. */
export async function pinMatches(pin: string, hash: string | null | undefined): Promise<boolean> {
  if (!hash || !isPin(pin)) return false;
  const parts = hash.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2-sha256") return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > 1_000_000) return false;
  const salt = fromB64(parts[2] ?? "");
  const expected = fromB64(parts[3] ?? "");
  if (!salt || !expected) return false;
  const actual = await derive(pin, salt, iterations);
  return equalBytes(actual, expected);
}
