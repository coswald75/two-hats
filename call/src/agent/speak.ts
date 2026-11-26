/** Spoken text. Em dashes, the prohibited network name, and first-person prayer never reach the caller. */
const NETWORK = /sovereign\s+grace/gi;

/**
 * The assistant is an AI and does not pray (Chris, Nov 23). Prompts forbid it; this is the backstop
 * for first-person prayer or blessing lines. Advice to the pastor ("pray with him") is left alone.
 */
export const NO_PRAYER_RULE =
  "You are an AI, and AIs do not pray. Never say that you pray, will pray, are praying, or will be praying, and never offer a prayer or a blessing in your own voice: no \"praying for you\", no \"praying for your meeting\", no \"I'll keep you in my prayers\", no \"God bless\", no \"blessings\". In a text or an email, end with a plain, friendly line such as \"Hope the meeting goes well.\" On a call, never sign off after an answer: no \"Talk soon\", \"Take care\", \"Goodbye\", or \"Have a good one\" in the middle of a call. Answer and stop, or ask if there is anything else. Say goodbye only when he says he is done or the call is ending. Prayer can still be a topic: you may share prayer needs on file, or note a prayer request for the pastor, but praying is his to do, not yours.";

export function withoutAiPrayer(text: string): string {
  return text
    .replace(/\b(?:I'm|I am|I'll be|I will be|we're|we are|we'll be|I'll|I will|we'll|we will)\s+(?:praying|pray)\s+for\b/gi, "hoping the best for")
    .replace(/\b(?:I'll|I will|we'll|we will)\s+keep\s+([^.!?\n]{1,40}?)\s+in\s+(?:my|our)\s+prayers\b/gi, "I hope all goes well for $1")
    .replace(/\b(?:you're|you are)\s+in\s+(?:my|our)\s+prayers\b/gi, "I hope all goes well")
    .replace(/(^|[.!?]\s+)Praying for (you|your|him|them)\b/g, "$1Hoping the best for $2")
    .replace(/\bGod bless(?:\s+you)?\b[.!]?/gi, "Take care.")
    .replace(/(^|[.!?]\s+)Blessings\s*[.!]?(?=\s|$)/g, "$1Take care.")
    .replace(/(^|[.!?]\s+)hoping the best/g, "$1Hoping the best");
}

export function spokenText(text: string): string {
  return withoutAiPrayer(text.replace(/[ \t]*\u2014[ \t]*/g, ", ").replace(/\u2013/g, "-").replace(NETWORK, "your church").replace(/\bbivocational\b/gi, "Bye-vocational"));
}

const HOLD = 48;

/**
 * Holds back a short tail so a banned phrase split across tokens is cleaned before it is spoken.
 * Spaces inside tokens are kept. Twilio asks us not to trim the model's tokens.
 */
export class TokenBuffer {
  private hold = "";

  push(delta: string): string {
    this.hold = spokenText(this.hold + delta);
    if (this.hold.length <= HOLD) return "";
    const emit = this.hold.slice(0, -HOLD);
    this.hold = this.hold.slice(-HOLD);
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
