/** Spoken text. Em dashes and the prohibited network name never reach the caller. */
const NETWORK = /sovereign\s+grace/gi;

export function spokenText(text: string): string {
  return text.replace(/[ \t]*\u2014[ \t]*/g, ", ").replace(/\u2013/g, "-").replace(NETWORK, "your church").replace(/\bbivocational\b/gi, "Bye-vocational");
}

/**
 * Holds back a short tail so a banned phrase split across tokens is cleaned before it is spoken.
 * Spaces inside tokens are kept. Twilio asks us not to trim the model's tokens.
 */
export class TokenBuffer {
  private hold = "";

  push(delta: string): string {
    this.hold = spokenText(this.hold + delta);
    if (this.hold.length <= 20) return "";
    const emit = this.hold.slice(0, -20);
    this.hold = this.hold.slice(-20);
    return emit;
  }

  finish(): string {
    const emit = spokenText(this.hold);
    this.hold = "";
    return emit;
  }
}

export function speakDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(date);
}
